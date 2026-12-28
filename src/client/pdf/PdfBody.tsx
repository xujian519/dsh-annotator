/**
 * The PDF body: the whole document, one page on screen at a time.
 *
 * This module is the lazy chunk, so PDF.js, the PDF writer and their data are paid
 * for only when a PDF is opened. It owns what is PDF-specific — opening the
 * document, deciding the raster resolution for the pane, keeping unsaved edits per
 * page, writing the marks into a copy of the document — and it is the document's
 * one writer: every page's marks are saved as one annotation and delivered as one
 * message. Each page on screen is handed to the annotator body, which owns the
 * drawing surface and the marks of that page.
 * @module dsh-annotator/client/pdf/PdfBody
 */
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import type { AnnotationMark, RenderedFigureFacts } from '../../shared/annotation'
import type { AnnotatorBodyProps, BodyContent, SurfaceDraft, Translate } from '../annotator-contract'
import type { DocumentSeat, PageImage, PagedAnnotationInput } from '../document-seat'
import { annotatePdf, type PageAnnotateInput } from './annotate'
import { openPdf, type PdfDocument } from './runtime'
import { textAnchorForMark, type PdfTextSpan } from './text-layer'

/**
 * What the chunk needs from the main bundle.
 *
 * Both seats cross as props because a package-local chunk cannot import its own
 * package's entry bundle: the import would either duplicate the whole client half
 * or resolve through a module table that carries only the shell's modules.
 */
export interface PdfBodyInjected {
  /** The annotator body, mounted once per page. */
  readonly AnnotatorBody: ComponentType<AnnotatorBodyProps>
  /** The entry half's document work: read, save and deliver the whole sidecar. */
  readonly seat: DocumentSeat
}

/** Everything the PDF body renders with. */
export type PdfBodyProps = PdfBodyInjected & {
  /** Document content: complete bytes for a `bytes-complete` renderer. */
  readonly content?: BodyContent | undefined
  /** The tab's `dsh-resource://file/…` address. */
  readonly resourceAddress?: string | undefined
  /** Owner callback that registers the body's scrollport. */
  readonly scrollportRef?: ((element: HTMLElement | null) => void) | undefined
  /** Converter facts of an Office source rendered to PDF, when this body shows one. */
  readonly rendered?: RenderedFigureFacts | undefined
  /** Fonts the Office converter could not load; shown as a warning when non-empty. */
  readonly missingFonts?: readonly string[] | undefined
  /** Copy, already resolved against the shell's locale or the fallback dictionary. */
  readonly t: Translate
}

/** Gap kept around a page inside the pane, matching the annotator's own inset. */
const PANE_INSET = 24

/** Highest device-pixel ratio one page bitmap is rendered at. */
const MAX_DENSITY = 2

/**
 * Narrowest width a page is rendered for; below it the pane is still settling.
 * Compared against the stepped width, so the guard itself is a whole step wide.
 */
const MIN_PANE_WIDTH = 120

/**
 * Pane-width step one raster serves.
 *
 * A dragged pane changes its width on every pixel, and rasterizing a page costs
 * tens of milliseconds: one raster per pixel is a pane that repaints for as long
 * as the drag lasts. One raster serves a whole step instead, and the page is
 * scaled to the pane it ends up in, so a step's worth of growth costs a little
 * softness rather than another round of work.
 */
const RENDER_WIDTH_STEP = 64

/** The document's own facts, as the Host reported them. */
interface FigureFacts {
  readonly path: string
  readonly mediaType: string
  readonly sha256: string
}

/** One page's marks, keyed by 1-based page number. */
type MarksByPage = ReadonlyMap<number, readonly AnnotationMark[]>

/** A mark's number when it is a positive integer, else undefined. */
function validMarkNo(value: number | undefined): number | undefined {
  return value !== undefined && Number.isInteger(value) && value > 0 ? value : undefined
}

/**
 * Give a loaded document one document-wide numbering, intent and status.
 *
 * Older sidecars may leave any of the three unset, and a page body sees only its
 * own page, so the defaults are filled in here where every page is in view.
 * @param marks - every mark of the document, in page then draw order.
 * @returns the normalized marks and the next free number.
 */
function normalizeDocumentMarks(marks: readonly AnnotationMark[]): { readonly marks: AnnotationMark[]; readonly nextNo: number } {
  let highest = 0
  for (const mark of marks) {
    const no = validMarkNo(mark.no)
    if (no !== undefined && no > highest) highest = no
  }
  const normalized = marks.map((mark) => {
    const no = validMarkNo(mark.no) ?? (highest += 1)
    return { ...mark, no, intent: mark.intent ?? 'fix', status: mark.status ?? 'open' }
  })
  return { marks: normalized, nextNo: highest + 1 }
}

/** One rendered page, as the pane and the annotator body use it. */
interface PageBitmap {
  /** PNG data URL of the page. */
  readonly dataUrl: string
  /** Page width in page units. */
  readonly width: number
  /** Page height in page units. */
  readonly height: number
}

/**
 * The page whose raster is on screen.
 *
 * The page number travels with the raster because the pane shows a page, not a
 * picture: the annotator body is keyed by it, so the pixels, the marks drawn on
 * them and the page those marks are filed under are always one page. A reader
 * who has already asked for the next page still sees this one until that page's
 * raster exists, which is what keeps a page turn from emptying the pane.
 */
interface ShownPage {
  /** 1-based page number the raster was rendered for. */
  readonly page: number
  /** The raster itself. */
  readonly bitmap: PageBitmap
  /** Text-layer spans of this page, for anchoring marks to quoted text. */
  readonly text: readonly PdfTextSpan[]
}

/**
 * Group one document's marks by the page they belong to.
 * @param marks - every mark of the document.
 * @returns the marks of each page; a mark without a page is on page 1.
 */
function groupByPage(marks: readonly AnnotationMark[]): MarksByPage {
  const grouped = new Map<number, readonly AnnotationMark[]>()
  for (const mark of marks) {
    const page = mark.page ?? 1
    grouped.set(page, [...(grouped.get(page) ?? []), mark])
  }
  return grouped
}

/** One marked page, with the marks it carries. */
interface MarkedPage {
  /** 1-based page number. */
  readonly page: number
  /** The marks drawn on it. */
  readonly marks: readonly AnnotationMark[]
}

/**
 * The pages that carry at least one mark.
 * @param marks - every page's marks.
 * @returns the marked pages, ascending, each with its own marks.
 */
function markedPages(marks: MarksByPage): MarkedPage[] {
  return [...marks.entries()]
    .filter(([, pageMarks]) => pageMarks.length > 0)
    .sort(([left], [right]) => left - right)
    .map(([page, pageMarks]) => ({ page, marks: pageMarks }))
}

/**
 * The pages that carry at least one unresolved mark.
 * @param marks - every page's marks.
 * @returns the marked pages, ascending, each with only its unresolved marks.
 */
function activePages(marks: MarksByPage): MarkedPage[] {
  return markedPages(marks)
    .map(entry => ({ page: entry.page, marks: entry.marks.filter(mark => mark.status !== 'resolved') }))
    .filter(entry => entry.marks.length > 0)
}

/** Every mark, in page then draw order, each stamped with the page it is on. */
function allMarks(marks: MarksByPage): AnnotationMark[] {
  // The page is the document's own knowledge: a surface knows the marks it holds,
  // not which page it is mounted for, so the stamp is added here — once, where the
  // whole document is in view.
  return markedPages(marks).flatMap(entry => entry.marks.map(mark => ({ ...mark, page: entry.page })))
}

/** Signature of the document's marks and note, for telling unsaved edits from the saved state. */
function draftSnapshot(marks: readonly AnnotationMark[], summary: string): string {
  return JSON.stringify([summary, marks])
}

/**
 * Render one PDF, one page at a time, annotating it as a whole document.
 * @param props - document content, addressed resource, copy, and the injected seats.
 * @returns the document's toolbar and the page on screen, or why it is not there yet.
 */
export function PdfBody(props: PdfBodyProps): ReactNode {
  const { AnnotatorBody, seat, t } = props
  const address = props.resourceAddress ?? ''
  const bytes = props.content?.kind === 'bytes' ? props.content.data : undefined
  const observerRef = useRef<ResizeObserver | null>(null)
  const [pdf, setPdf] = useState<PdfDocument | null>(null)
  /** The page the reader asked for: the number in the toolbar follows this one. */
  const [requested, setRequested] = useState(1)
  const [shown, setShown] = useState<ShownPage | null>(null)
  const [paneWidth, setPaneWidth] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [figure, setFigure] = useState<FigureFacts | null>(null)
  const [marks, setMarks] = useState<MarksByPage>(new Map())
  /** Signature of the last saved state; edits differing from it are an unsaved draft. */
  const [savedSnapshot, setSavedSnapshot] = useState(() => draftSnapshot([], ''))
  const draftWarnedRef = useRef(false)
  const [revision, setRevision] = useState(0)
  const nextNoRef = useRef(1)
  const nextMarkNo = useCallback((): number => {
    const value = nextNoRef.current
    nextNoRef.current = value + 1
    return value
  }, [])
  const [summary, setSummary] = useState('')
  /** Viewing or annotating, kept here so paging does not reset it. */
  const [mode, setMode] = useState<'view' | 'annotate'>('view')
  const [createdAt, setCreatedAt] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [renderStale, setRenderStale] = useState(false)
  const [busy, setBusy] = useState<'saving' | 'sending' | null>(null)
  const [status, setStatus] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null)
  const pageCount = pdf === null ? 0 : pdf.pageCount
  /** The page actually shown: a restored draft's page is clamped once the document opens. */
  const currentPage = pdf === null ? requested : Math.min(Math.max(requested, 1), Math.max(pageCount, 1))
  /** The pane width a raster is asked for: one step, whatever the drag did inside it. */
  const renderWidth = Math.ceil(paneWidth / RENDER_WIDTH_STEP) * RENDER_WIDTH_STEP

  /**
   * The seats this document acts through.
   *
   * Both come from the shell, and the shell rebuilds them on its own terms — a
   * re-registered slot, a new tab binding — without the document having changed.
   * They are read at call time rather than closed over, so a rebuilt seat cannot
   * re-read the sidecar and reset the mode, the note and the marks this reader
   * has not saved yet.
   */
  const seatRef = useRef(seat)
  seatRef.current = seat
  const translateRef = useRef(t)
  translateRef.current = t
  const renderedRef = useRef(props.rendered)
  renderedRef.current = props.rendered

  // --- the document ---------------------------------------------------------

  useEffect(() => {
    if (bytes === undefined) return
    let live = true
    let opened: PdfDocument | undefined
    void openPdf(bytes).then(
      (document_) => {
        // Opening can outlive the tab; the document it produced owns a worker
        // and a Blob URL, so an abandoned one is released rather than dropped.
        if (!live) {
          void document_.destroy()
          return
        }
        opened = document_
        setPdf(document_)
      },
      (cause: unknown) => {
        if (live) setError(cause instanceof Error ? cause.message : String(cause))
      },
    )
    return () => {
      live = false
      if (opened !== undefined) void opened.destroy()
    }
  }, [bytes])

  // --- the saved annotation -------------------------------------------------

  // The address is the whole input: a document is read once, and the seats it is
  // read through are collaborators, not reasons to read it again.
  useEffect(() => {
    if (address === '') return
    const controller = new AbortController()
    void (async () => {
      try {
        const loaded = await seatRef.current.load(address, controller.signal)
        if (controller.signal.aborted) return
        setFigure({ path: loaded.path, mediaType: loaded.mediaType, sha256: loaded.sha256 })
        const saved = loaded.annotation
        const drafts = seatRef.current.drafts
        const outcome = drafts.read(loaded.path, loaded.sha256)
        if (saved === null) {
          setSavedSnapshot(draftSnapshot([], ''))
        } else {
          const normalized = normalizeDocumentMarks(saved.marks)
          nextNoRef.current = normalized.nextNo
          const grouped = groupByPage(normalized.marks)
          const savedSummary = saved.summary ?? ''
          setMarks(grouped)
          setSummary(savedSummary)
          setSavedSnapshot(draftSnapshot(allMarks(grouped), savedSummary))
          // A document that already carries marks opens ready to edit them.
          if (saved.marks.length > 0) setMode('annotate')
          setCreatedAt(saved.createdAt)
          setStale(saved.figure.sha256 !== loaded.sha256)
          const previous = saved.figure.rendered
          const current = renderedRef.current
          if (previous !== undefined && current !== undefined
            && (previous.generation !== current.generation || previous.sha256 !== current.sha256)) {
            setRenderStale(true)
          }
        }
        if (outcome.state === 'match') {
          // The draft is the full document state; restore it over the saved
          // baseline so unsaved work survives a reload even with a sidecar.
          const draft = outcome.draft
          const restored = normalizeDocumentMarks(draft.marks)
          nextNoRef.current = restored.nextNo
          setMarks(groupByPage(restored.marks))
          setSummary(draft.summary)
          if (draft.marks.length > 0 || draft.summary !== '') setMode('annotate')
          if (draft.page !== undefined) setRequested(draft.page)
          setStatus({ tone: 'ok', text: translateRef.current('draftRestored', { count: draft.marks.length }) })
          return
        }
        if (outcome.state === 'stale') {
          setStatus({ tone: 'info', text: translateRef.current('draftStale') })
        }
      } catch (cause) {
        if (controller.signal.aborted) return
        setStatus({ tone: 'error', text: `${translateRef.current('readError')}${cause instanceof Error ? cause.message : String(cause)}` })
      }
    })()
    return () => { controller.abort() }
  }, [address])

  // --- pane width -----------------------------------------------------------

  /**
   * Measure the pane when it appears and whenever it changes. The ref callback
   * owns the observer for exactly the element's lifetime: a null element is the
   * unmount, which is where the observer goes.
   */
  const attachHost = useCallback((element: HTMLDivElement | null): void => {
    observerRef.current?.disconnect()
    observerRef.current = null
    if (element === null) return
    setPaneWidth(element.clientWidth)
    const observer = new ResizeObserver(() => { setPaneWidth(element.clientWidth) })
    observer.observe(element)
    observerRef.current = observer
  }, [])

  // --- the page on screen ---------------------------------------------------

  useEffect(() => {
    if (pdf === null || renderWidth < MIN_PANE_WIDTH) return
    let live = true
    void (async () => {
      try {
        const [rendered, text] = await Promise.all([
          renderPage(pdf, currentPage, renderWidth),
          pdf.text(currentPage).catch(() => [] as readonly PdfTextSpan[]),
        ])
        if (!live) return
        // The new raster replaces the one on screen once it exists, whether what
        // changed was the width step or the page: emptying the pane first is the
        // flash a drag and a page turn used to be.
        setShown({ page: currentPage, bitmap: rendered, text })
      } catch (cause) {
        if (live) setError(cause instanceof Error ? cause.message : String(cause))
      }
    })()
    return () => { live = false }
  }, [currentPage, pdf, renderWidth])

  /** The only place a page number is decided: requests are clamped, not trusted. */
  const goTo = useCallback((next: number): void => {
    // A document that reports no pages still shows page one, so the clamp carries
    // its own floor. Asking for the page already on screen returns the same number,
    // which React treats as no change at all.
    setRequested(() => Math.min(Math.max(next, 1), Math.max(pageCount, 1)))
  }, [pageCount])

  /** Keep one page's unsaved edits while another page is on screen. */
  const remember = useCallback((edited: number, draft: SurfaceDraft): void => {
    // The same array is the same edits: storing it again would rebuild the map,
    // re-render the document, and let a talkative page report its way into a loop.
    setMarks((current) => (current.get(edited) === draft.marks ? current : new Map(current).set(edited, draft.marks)))
  }, [])

  /**
   * The page on screen, as the draft reporter reads it.
   *
   * The annotator body reports the edits of the pixels it was given, and while a
   * page turn is being drawn those pixels are still the previous page's: the
   * report belongs to the page it was drawn on, not to the page being fetched.
   * The page is read at call time rather than closed over, so the reporter's
   * identity never changes — the body reports from an effect keyed on it, and a
   * report that stored state under a new identity every render would be a render
   * loop rather than a slow path. Zero stands for no page, which no mounted body
   * can report from.
   */
  const shownPageRef = useRef(0)
  if (shown !== null) shownPageRef.current = shown.page

  /** Report the edits of the page on screen, so the document keeps them. */
  const reportDraft = useCallback((draft: SurfaceDraft): void => {
    remember(shownPageRef.current, draft)
  }, [remember])

  // Persist the whole document's unsaved edits as one draft, settling before
  // writing; remove it when the edits match the saved state or storage refuses.
  useEffect(() => {
    if (address === '' || figure === null) return
    const drafts = seatRef.current.drafts
    const draftMarks = allMarks(marks)
    if (draftSnapshot(draftMarks, summary) === savedSnapshot) {
      drafts.clear(figure.path)
      return
    }
    const timer = setTimeout(() => {
      const written = seatRef.current.drafts.write(figure.path, figure.sha256, draftMarks, summary, currentPage)
      if (!written && !draftWarnedRef.current) {
        draftWarnedRef.current = true
        setStatus({ tone: 'error', text: translateRef.current('draftUnavailable') })
      }
    }, 120)
    return () => { clearTimeout(timer) }
  }, [address, currentPage, figure, marks, savedSnapshot, summary])

  // --- save and delivery ----------------------------------------------------

  /** Everything one save persists, or null while the document is still unknown. */
  const collect = useCallback((): PagedAnnotationInput | null => {
    if (figure === null || pageCount < 1) return null
    return {
      figure: {
        address,
        ...figure,
        pageCount,
        ...(props.rendered === undefined ? {} : { rendered: props.rendered }),
      },
      marks: allMarks(marks),
      summary,
      createdAt,
    }
  }, [address, createdAt, figure, marks, pageCount, props.rendered, summary])

  const run = useCallback(async (deliver: boolean): Promise<void> => {
    const seats = seatRef.current
    const copy = translateRef.current
    // The only enforcement point: the toolbar buttons stay clickable so this
    // guard is what decides, not a disabled attribute that hides the reason.
    const input = collect()
    if (input === null) {
      setStatus({ tone: 'error', text: copy('notReady') })
      return
    }
    if (input.marks.length === 0 || pdf === null || bytes === undefined) return
    const pages = activePages(marks)
    if (deliver && pages.length === 0) return
    setBusy(deliver ? 'sending' : 'saving')
    setStatus({ tone: 'info', text: copy(deliver ? 'sending' : 'saving') })
    try {
      const annotatedPdf = await annotatePdf(bytes, await annotateInputs(pdf, pages))
      const sentAt = new Date().toISOString()
      const outgoing = deliver
        ? {
            ...input,
            marks: input.marks.map(mark => (mark.status === 'resolved'
              ? mark
              : { ...mark, status: 'sent' as const, sentAt })),
          }
        : input
      const saved = await seats.save(address, outgoing, annotatedPdf)
      setCreatedAt(outgoing.createdAt ?? new Date().toISOString())
      setStale(false)
      if (!deliver) {
        // The annotated document is the artifact the user asked for; the marks file
        // is named by the message when the annotation is sent.
        setSavedSnapshot(draftSnapshot(input.marks, summary))
        seats.drafts.clear(input.figure.path)
        setStatus({ tone: 'ok', text: `${copy('saved')}${saved.reviewPath ?? saved.annotationPath}` })
        return
      }
      const warnings = await seats.send(outgoing, saved, await reviewPages(pdf, pages), annotatedPdf)
      setMarks(groupByPage(outgoing.marks))
      setSavedSnapshot(draftSnapshot(outgoing.marks, summary))
      seats.drafts.clear(outgoing.figure.path)
      setRevision(current => current + 1)
      const text = `${copy('sent')}${saved.annotationPath}${warnings.length === 0 ? '' : ` ${warnings.join(' ')}`}`
      setStatus({ tone: warnings.length === 0 ? 'ok' : 'info', text })
    } catch (cause) {
      setStatus({ tone: 'error', text: `${copy('saveError')}${cause instanceof Error ? cause.message : String(cause)}` })
    } finally {
      setBusy(null)
    }
  }, [address, bytes, collect, marks, pdf])

  // --- render ---------------------------------------------------------------

  const total = allMarks(marks).filter(mark => mark.status !== 'resolved').length
  const missingFonts = props.missingFonts ?? []
  return (
    <div className="da-pdf" ref={attachHost}>
      <div className="da-toolbar">
        {/* Navigation belongs to the document: one page at a time, and the page
            number is what every surface's marks are keyed by. The number follows
            the reader's request while the page itself waits for its raster, and
            the document's own count appears only once it has been opened — an
            unopened document has no count to state. */}
        <button type="button" className="da-btn" disabled={currentPage <= 1}
          onClick={() => { goTo(currentPage - 1) }}>{t('previousPage')}</button>
        <span className="da-page">{pdf === null ? `${currentPage}` : `${currentPage} / ${pageCount}`}</span>
        <button type="button" className="da-btn" disabled={currentPage >= pageCount}
          onClick={() => { goTo(currentPage + 1) }}>{t('nextPage')}</button>
        <span className="da-spacer" />
        {pdf === null ? null : <span className="da-page">{t('documentScope', { pages: pageCount, marks: total })}</span>}
        <button type="button" className="da-btn" disabled={busy !== null}
          onClick={() => { void run(false) }}>{t('save')}</button>
        <button type="button" className="da-btn" disabled={busy !== null}
          onClick={() => { void run(true) }}>{t('saveAndSend')}</button>
      </div>
      {stale ? <div className="da-status" data-tone="error">{t('stale')}</div> : null}
      {renderStale ? <div className="da-status" data-tone="error">{t('officeRenderedStale')}</div> : null}
      {missingFonts.length === 0
        ? null
        : <div className="da-status">{t('officeMissingFonts', { fonts: missingFonts.join('、') })}</div>}
      {status === null ? null : <div className="da-status" data-tone={status.tone === 'info' ? undefined : status.tone}>{status.text}</div>}
      {error !== null ? (
        <p className="da-hint" role="alert">{`${t('pdfOpenFailed')}${error}`}</p>
      ) : shown === null ? (
        // The wait for the first raster fills the pane body, so the frame around
        // it — the toolbar, the page number, the save buttons — is already there
        // and does not move when the page arrives.
        <div className="da-placeholder"><p className="da-hint">{t('pdfRendering')}</p></div>
      ) : (
        <AnnotatorBody
          // Each page is its own surface with its own undo history, so switching
          // pages mounts a fresh body seeded from that page's marks.
          key={`${shown.page}-${revision}`}
          resourceAddress={props.resourceAddress}
          scrollportRef={props.scrollportRef}
          t={t}
          content={undefined}
          page={shown.bitmap}
          reviewDocument={figure === null ? undefined : {
            path: figure.path,
            sha256: figure.sha256,
            mediaType: figure.mediaType,
            page: shown.page,
            pageCount,
            marks: allMarks(marks),
          }}
          draft={{ marks: marks.get(shown.page) ?? [] }}
          onDraftChange={reportDraft}
          nextMarkNo={nextMarkNo}
          pageAnchor={(mark) => textAnchorForMark(mark, shown.text)}
          summary={summary}
          onSummaryChange={setSummary}
          mode={mode}
          onModeChange={setMode}
        />
      )}
    </div>
  )
}

/**
 * Render one page for the pane.
 * @param pdf - the open document.
 * @param page - 1-based page number.
 * @param paneWidth - pane width in CSS pixels.
 * @returns the page bitmap.
 */
async function renderPage(pdf: PdfDocument, page: number, paneWidth: number): Promise<PageBitmap> {
  const size = await pdf.size(page)
  // Render at the scale the pane will show, times the display density, so
  // fit width is crisp without asking the parser for pixels CSS discards.
  const fit = Math.max(0.1, (paneWidth - PANE_INSET) / size.width)
  const density = Math.min(MAX_DENSITY, globalThis.devicePixelRatio || 1)
  const rendered = await pdf.render(page, fit * density)
  return { dataUrl: rendered.dataUrl, width: rendered.width, height: rendered.height }
}

/**
 * Render one annotated page for the session.
 *
 * The picture the agent reads is not the pane's: the pane may be narrow, while the
 * export draws the marks onto the page at up to twice the page's own size. A raster
 * at that same factor is the smallest one that keeps the delivered picture sharp.
 *
 * @param pdf - the open document.
 * @param page - 1-based page number.
 * @returns the page bitmap.
 */
async function renderReviewPage(pdf: PdfDocument, page: number): Promise<PageBitmap> {
  const rendered = await pdf.render(page, MAX_DENSITY)
  return { dataUrl: rendered.dataUrl, width: rendered.width, height: rendered.height }
}

/**
 * Build the writer's input for every marked page.
 * @param pdf - the open document.
 * @param pages - the marked pages.
 * @returns one input per page, each with its marks and its user-space transform.
 */
async function annotateInputs(pdf: PdfDocument, pages: readonly MarkedPage[]): Promise<PageAnnotateInput[]> {
  const inputs: PageAnnotateInput[] = []
  for (const entry of pages) {
    const size = await pdf.size(entry.page)
    inputs.push({ page: entry.page, transform: size.transform, marks: entry.marks })
  }
  return inputs
}

/**
 * Render the annotated pages for the session.
 * @param pdf - the open document.
 * @param pages - the marked pages.
 * @returns one raster per page, in page order.
 */
async function reviewPages(pdf: PdfDocument, pages: readonly MarkedPage[]): Promise<PageImage[]> {
  const images: PageImage[] = []
  for (const entry of pages) {
    const rendered = await renderReviewPage(pdf, entry.page)
    images.push({ page: entry.page, dataUrl: rendered.dataUrl, width: rendered.width, height: rendered.height })
  }
  return images
}
