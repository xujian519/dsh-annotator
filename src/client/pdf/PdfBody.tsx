/**
 * The PDF body: the whole document, with its pages stacked for continuous
 * scrolling.
 *
 * This module is the lazy chunk, so PDF.js, the PDF writer and their data are paid
 * for only when a PDF is opened. It owns what is PDF-specific — opening the
 * document, measuring every page, rasterizing the pages the reader can see,
 * keeping unsaved edits for the whole document, writing the marks into a copy of
 * the document — and it is the document's one writer: every page's marks are
 * saved as one annotation and delivered as one message. The annotator body owns
 * the stacked surfaces, scrolling and the marks of every page.
 * @module dsh-annotator/client/pdf/PdfBody
 */
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import type { AnnotationMark, RenderedFigureFacts } from '../../shared/annotation'
import type { AnnotatorBodyProps, BytesContent, PageSurface, SurfaceDraft, Translate } from '../annotator-contract'
import type { DocumentSeat, PageImage, PagedAnnotationInput } from '../document-seat'
import { annotatePdf, type PageAnnotateInput } from './annotate'
import { MAX_DENSITY, rasterScaleFor } from './raster-scale'
import { openPdf, type PdfDocument, type PdfPageSize } from './runtime'
import { textAnchorForMark, type PdfTextSpan } from './text-layer'

/**
 * What the chunk needs from the main bundle.
 *
 * Both seats cross as props because a package-local chunk cannot import its own
 * package's entry bundle: the import would either duplicate the whole client half
 * or resolve through a module table that carries only the shell's modules.
 */
export interface PdfBodyInjected {
  /** The annotator body, mounted once for the whole document. */
  readonly AnnotatorBody: ComponentType<AnnotatorBodyProps>
  /** The entry half's document work: read, save and deliver the whole sidecar. */
  readonly seat: DocumentSeat
}

/** Everything the PDF body renders with. */
export type PdfBodyProps = PdfBodyInjected & {
  /** Document content: complete native bytes for a `bytes-complete` renderer, already resolved from whatever the host delivered. */
  readonly content?: BytesContent | undefined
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

/** Most page rasters kept in memory for pages outside the visible window. */
const MAX_BITMAPS = 6

/** The document's own facts, as the Host reported them. */
interface FigureFacts {
  readonly path: string
  readonly mediaType: string
  readonly sha256: string
}

/** A mark's number when it is a positive integer, else undefined. */
function validMarkNo(value: number | undefined): number | undefined {
  return value !== undefined && Number.isInteger(value) && value > 0 ? value : undefined
}

/**
 * Give a loaded document one document-wide numbering, intent, status and page.
 *
 * Older sidecars may leave any of them unset; marks of a document without a page
 * belong to its first page. The defaults are filled in here where every page is
 * in view.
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
    return { ...mark, page: mark.page ?? 1, no, intent: mark.intent ?? 'fix', status: mark.status ?? 'open' }
  })
  return { marks: normalized, nextNo: highest + 1 }
}

/** A cached raster of one page, with the scale it was rendered at. */
interface CachedBitmap {
  /** PNG data URL of the page. */
  readonly dataUrl: string
  /** Page width in page units. */
  readonly width: number
  /** Page height in page units. */
  readonly height: number
  /** Device pixels per page unit this raster was rendered at. */
  readonly scale: number
}

/** The window the annotator body reports: which pages are visible and at what scale. */
interface Viewport {
  /** 1-based page numbers visible (with overscan), ascending. */
  readonly pages: readonly number[]
  /** Shared display scale the pages are shown at. */
  readonly scale: number
}

/** Signature of a viewport, for telling an unchanged report from a new one. */
function viewportKey(pages: readonly number[], scale: number): string {
  return `${pages.join(',')}@${scale}`
}

/**
 * Group one document's marks by the page they belong to.
 * @param marks - every mark of the document.
 * @returns the marks of each page; a mark without a page is on page 1.
 */
function groupByPage(marks: readonly AnnotationMark[]): ReadonlyMap<number, readonly AnnotationMark[]> {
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
 * @param marks - every mark of the document.
 * @returns the marked pages, ascending, each with its own marks.
 */
function markedPages(marks: readonly AnnotationMark[]): MarkedPage[] {
  return [...groupByPage(marks).entries()]
    .sort(([left], [right]) => left - right)
    .map(([page, pageMarks]) => ({ page, marks: pageMarks }))
}

/**
 * The pages that carry at least one unresolved mark.
 * @param marks - every mark of the document.
 * @returns the marked pages, ascending, each with only its unresolved marks.
 */
function activePages(marks: readonly AnnotationMark[]): MarkedPage[] {
  return markedPages(marks)
    .map(entry => ({ page: entry.page, marks: entry.marks.filter(mark => mark.status !== 'resolved') }))
    .filter(entry => entry.marks.length > 0)
}

/** Signature of the document's marks and note, for telling unsaved edits from the saved state. */
function draftSnapshot(marks: readonly AnnotationMark[], summary: string): string {
  return JSON.stringify([summary, marks])
}

/**
 * Render one PDF as a continuously scrolling document, annotating it as a whole.
 * @param props - document content, addressed resource, copy, and the injected seats.
 * @returns the document's toolbar and the stacked pages, or why they are not there yet.
 */
export function PdfBody(props: PdfBodyProps): ReactNode {
  const { AnnotatorBody, seat, t } = props
  const address = props.resourceAddress ?? ''
  const bytes = props.content?.kind === 'bytes' ? props.content.data : undefined
  const [pdf, setPdf] = useState<PdfDocument | null>(null)
  /** The page the reader asked for: the number in the toolbar follows this one. */
  const [requested, setRequested] = useState(1)
  const [sizes, setSizes] = useState<readonly PdfPageSize[] | null>(null)
  const [bitmaps, setBitmaps] = useState<ReadonlyMap<number, CachedBitmap>>(new Map())
  const [viewport, setViewport] = useState<Viewport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [figure, setFigure] = useState<FigureFacts | null>(null)
  const [marks, setMarks] = useState<readonly AnnotationMark[]>([])
  /** Signature of the last saved state; edits differing from it are an unsaved draft. */
  const [savedSnapshot, setSavedSnapshot] = useState(() => draftSnapshot([], ''))
  const draftWarnedRef = useRef(false)
  const nextNoRef = useRef(1)
  const nextMarkNo = useCallback((): number => {
    const value = nextNoRef.current
    nextNoRef.current = value + 1
    return value
  }, [])
  const [summary, setSummary] = useState('')
  /** Viewing or annotating, kept here so scrolling does not reset it. */
  const [mode, setMode] = useState<'view' | 'annotate'>('view')
  const [createdAt, setCreatedAt] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [renderStale, setRenderStale] = useState(false)
  const [busy, setBusy] = useState<'saving' | 'sending' | null>(null)
  // Synchronous twin of `busy`, read by `run` so re-entry is decided before React re-renders.
  const busyRef = useRef(false)
  const [status, setStatus] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null)
  const pageCount = pdf === null ? 0 : pdf.pageCount
  /** The page actually shown: a restored draft's page is clamped once the document opens. */
  const currentPage = pdf === null ? requested : Math.min(Math.max(requested, 1), Math.max(pageCount, 1))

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
  const bitmapsRef = useRef<ReadonlyMap<number, CachedBitmap>>(new Map())
  const textsRef = useRef<Map<number, readonly PdfTextSpan[]>>(new Map())
  const orderRef = useRef<number[]>([])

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

  // --- page measurements ----------------------------------------------------

  useEffect(() => {
    if (pdf === null) return
    let live = true
    void (async () => {
      try {
        const measured = await Promise.all(
          Array.from({ length: pdf.pageCount }, (_, index) => pdf.size(index + 1)),
        )
        if (!live) return
        setSizes(measured)
      } catch (cause) {
        if (live) setError(cause instanceof Error ? cause.message : String(cause))
      }
    })()
    return () => { live = false }
  }, [pdf])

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
          const savedSummary = saved.summary ?? ''
          setMarks(normalized.marks)
          setSummary(savedSummary)
          setSavedSnapshot(draftSnapshot(normalized.marks, savedSummary))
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
          setMarks(restored.marks)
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

  // --- viewport and rasters -------------------------------------------------

  /** Keep the last viewport the annotator reported, ignoring repeats. */
  const reportVisible = useCallback((pages: readonly number[], nextScale: number): void => {
    const key = viewportKey(pages, nextScale)
    setViewport(previous => (
      previous !== null && viewportKey(previous.pages, previous.scale) === key
        ? previous
        : { pages: [...pages], scale: nextScale }
    ))
  }, [])

  /** Follow the page the reader scrolled to. */
  const reportPage = useCallback((next: number): void => {
    setRequested(next)
  }, [])

  /** Report the whole document's edits, so the document keeps them. */
  const reportDraft = useCallback((draft: SurfaceDraft): void => {
    // The same array is the same edits: storing it again would re-render the
    // document, and let a talkative body report its way into a loop.
    setMarks(current => (current === draft.marks ? current : draft.marks))
  }, [])

  /**
   * Rasterize the pages in view, at most two at a time.
   *
   * A page whose cached raster already serves the requested scale is left alone:
   * scrolling one page at a time reuses the overscan rasters, and a zoom inside
   * one width step reuses the rasters already there. Rasters outside the visible
   * window are dropped oldest-first once fewer than the visible ones plus the
   * cache limit would remain.
   */
  useEffect(() => {
    if (pdf === null || sizes === null || viewport === null) return
    let live = true
    const wanted = viewport.pages.map(page => ({ page, size: sizes[page - 1] as PdfPageSize }))
    const dpr = globalThis.devicePixelRatio || 1
    const jobs = wanted
      .map(entry => ({
        page: entry.page,
        scale: rasterScaleFor(entry.size.width, entry.size.width * viewport.scale, dpr),
      }))
      .filter((job) => {
        const cached = bitmapsRef.current.get(job.page)
        return cached === undefined || Math.abs(cached.scale - job.scale) > 1e-6
      })
    if (jobs.length === 0) return
    let cursor = 0
    const runNext = async (): Promise<void> => {
      for (;;) {
        const job = jobs[cursor]
        cursor += 1
        if (job === undefined) return
        try {
          const [rendered, text] = await Promise.all([
            pdf.render(job.page, job.scale),
            pdf.text(job.page).catch(() => [] as readonly PdfTextSpan[]),
          ])
          if (!live) return
          textsRef.current.set(job.page, text)
          const next = new Map(bitmapsRef.current)
          next.set(job.page, {
            dataUrl: rendered.dataUrl,
            width: rendered.width,
            height: rendered.height,
            scale: job.scale,
          })
          const order = orderRef.current.filter(entry => entry !== job.page)
          order.push(job.page)
          while (next.size > MAX_BITMAPS) {
            const victim = order.find(entry => !wanted.some(item => item.page === entry))
            if (victim === undefined) break
            order.splice(order.indexOf(victim), 1)
            next.delete(victim)
          }
          orderRef.current = order
          bitmapsRef.current = next
          setBitmaps(next)
        } catch (cause) {
          if (live) setError(cause instanceof Error ? cause.message : String(cause))
          return
        }
      }
    }
    const workers = Array.from({ length: Math.min(2, jobs.length) }, () => runNext())
    void Promise.all(workers)
    return () => { live = false }
  }, [pdf, sizes, viewport])

  /** Anchor a mark drawn on one page to that page's text layer. */
  const pageAnchor = useCallback((page: number, mark: AnnotationMark) => (
    textAnchorForMark(mark, textsRef.current.get(page) ?? [])
  ), [])

  /** The only place a page number is decided: requests are clamped, not trusted. */
  const goTo = useCallback((next: number): void => {
    // A document that reports no pages still shows page one, so the clamp carries
    // its own floor. Asking for the page already on screen returns the same number,
    // which React treats as no change at all.
    setRequested(() => Math.min(Math.max(next, 1), Math.max(pageCount, 1)))
  }, [pageCount])

  // Persist the whole document's unsaved edits as one draft, settling before
  // writing; remove it when the edits match the saved state or storage refuses.
  useEffect(() => {
    if (address === '' || figure === null) return
    const drafts = seatRef.current.drafts
    if (draftSnapshot(marks, summary) === savedSnapshot) {
      drafts.clear(figure.path)
      return
    }
    const timer = setTimeout(() => {
      const written = seatRef.current.drafts.write(figure.path, figure.sha256, marks, summary, currentPage)
      if (!written && !draftWarnedRef.current) {
        draftWarnedRef.current = true
        setStatus({ tone: 'error', text: translateRef.current('draftUnavailable') })
      }
    }, 120)
    return () => { clearTimeout(timer) }
  }, [address, currentPage, figure, marks, savedSnapshot, summary])

  // --- save and delivery ----------------------------------------------------

  /** Everything one save persists, or null while the document is still unknown. */
  const collect = useCallback((): {
    readonly input: PagedAnnotationInput
    readonly sizes: readonly PdfPageSize[]
    readonly pdf: PdfDocument
  } | null => {
    if (pdf === null || figure === null || pageCount < 1 || sizes === null) return null
    return {
      input: {
        figure: {
          address,
          ...figure,
          pageCount,
          ...(props.rendered === undefined ? {} : { rendered: props.rendered }),
        },
        marks,
        summary,
        createdAt,
      },
      sizes,
      pdf,
    }
  }, [address, createdAt, figure, marks, pageCount, pdf, props.rendered, sizes, summary])

  const run = useCallback(async (deliver: boolean): Promise<void> => {
    const seats = seatRef.current
    const copy = translateRef.current
    // The only enforcement point: the toolbar buttons stay clickable so this
    // guard is what decides, not a disabled attribute that hides the reason.
    const prepared = collect()
    if (prepared === null) {
      setStatus({ tone: 'error', text: copy('notReady') })
      return
    }
    const { input, sizes: measuredSizes, pdf: document_ } = prepared
    if (input.marks.length === 0 || bytes === undefined) return
    const pages = activePages(marks)
    if (deliver && pages.length === 0) return
    // A second submission can arrive before React has rendered the disabled
    // toolbar, so the ref, not the state, decides re-entry.
    if (busyRef.current) return
    busyRef.current = true
    setBusy(deliver ? 'sending' : 'saving')
    setStatus({ tone: 'info', text: copy(deliver ? 'sending' : 'saving') })
    try {
      const annotatedPdf = await annotatePdf(bytes, annotateInputs(measuredSizes, pages))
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
      const warnings = await seats.send(outgoing, saved, await reviewPages(document_, pages), annotatedPdf)
      setMarks(outgoing.marks)
      setSavedSnapshot(draftSnapshot(outgoing.marks, summary))
      seats.drafts.clear(outgoing.figure.path)
      const text = `${copy('sent')}${saved.annotationPath}${warnings.length === 0 ? '' : ` ${warnings.join(' ')}`}`
      setStatus({ tone: warnings.length === 0 ? 'ok' : 'info', text })
    } catch (cause) {
      setStatus({ tone: 'error', text: `${copy('saveError')}${cause instanceof Error ? cause.message : String(cause)}` })
    } finally {
      busyRef.current = false
      setBusy(null)
    }
  }, [address, bytes, collect, marks, summary])

  // --- render ---------------------------------------------------------------

  const pageSurfaces: readonly PageSurface[] = sizes === null
    ? []
    : sizes.map((size, index) => {
        const page = index + 1
        const bitmap = bitmaps.get(page)
        return bitmap === undefined
          ? { page, width: size.width, height: size.height }
          : { page, width: size.width, height: size.height, dataUrl: bitmap.dataUrl }
      })
  const total = marks.filter(mark => mark.status !== 'resolved').length
  const missingFonts = props.missingFonts ?? []
  return (
    <div className="da-pdf">
      <div className="da-toolbar">
        {/* Navigation belongs to the document: the page number follows the
            reader's request and scroll position, and the document's own count
            appears only once it has been opened — an unopened document has no
            count to state. */}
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
      ) : sizes === null ? (
        // The wait for page measurements fills the pane body, so the frame around
        // it — the toolbar, the page number, the save buttons — is already there
        // and does not move when the pages arrive.
        <div className="da-placeholder"><p className="da-hint">{t('pdfRendering')}</p></div>
      ) : (
        <AnnotatorBody
          resourceAddress={props.resourceAddress}
          scrollportRef={props.scrollportRef}
          t={t}
          content={undefined}
          pages={pageSurfaces}
          requestedPage={currentPage}
          onPageChange={reportPage}
          onVisiblePages={reportVisible}
          reviewDocument={figure === null ? undefined : {
            path: figure.path,
            sha256: figure.sha256,
            mediaType: figure.mediaType,
            page: currentPage,
            pageCount,
            marks,
          }}
          draft={{ marks }}
          onDraftChange={reportDraft}
          nextMarkNo={nextMarkNo}
          pageAnchor={pageAnchor}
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
async function renderReviewPage(pdf: PdfDocument, page: number): Promise<CachedBitmap> {
  const rendered = await pdf.render(page, MAX_DENSITY)
  return { dataUrl: rendered.dataUrl, width: rendered.width, height: rendered.height, scale: MAX_DENSITY }
}

/**
 * Build the writer's input for every marked page.
 * @param sizes - every page's measured size, in page order.
 * @param pages - the marked pages.
 * @returns one input per page, each with its marks and its user-space transform.
 */
function annotateInputs(sizes: readonly PdfPageSize[], pages: readonly MarkedPage[]): PageAnnotateInput[] {
  return pages.map(entry => ({
    page: entry.page,
    transform: (sizes[entry.page - 1] as PdfPageSize).transform,
    marks: entry.marks,
  }))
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
