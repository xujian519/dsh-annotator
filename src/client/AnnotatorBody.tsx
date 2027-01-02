/**
 * The document body: one figure or document with its annotation layer.
 *
 * It reads the figure's bytes from the document preview owner (so the plugin
 * never reads files itself), renders them, lets the reader draw numbered marks
 * with notes edited next to the mark, and hands finished marks to the Host half
 * for storage before delivering them to the agent as a user message.
 * @module dsh-annotator/client/AnnotatorBody
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { resolveTranslate, type AnnotatorBodyProps, type PageSurface, type TranslateVars } from './annotator-contract'
import { parseFileAddress } from '../shared/address'
import type { AnnotationDocument, AnnotationMark, FigureBox, MarkAnchor, MarkIntent, MarkWidth, SummaryLocale } from '../shared/annotation'
import {
  ANNOTATION_VERSION,
  MARK_INTENTS,
  anchorDetail,
  anchorHeadline,
  describeMarkList,
  markIntent,
  markMarker,
  markNumber,
  markStatus,
  nextMarkNumber,
  normalizeMarks,
} from '../shared/annotation'
import { figureMediaType } from '../shared/figure-kind'
import { Canvas, nextMarkId, type EditAction, type Tool } from './Canvas'
import { useDocumentBytes } from './document-bytes'
import { composeReviewSvg, rasterizePng, bytesToDataUrl, reviewScale, type FigureLayer } from './export'
import { figureSvgMarkup, parseFigureSvg, svgIntrinsicSize, svgViewBox } from './figure-dom'
import { RENDER_WIDTH, anchorInDocument, buildRenderedDocument, loadFrameDocument, quoteAnchorInDocument } from './html-dom'
import { AnnotatorHostError, loadAnnotation, saveAnnotation, type LoadedAnnotation } from './host-api'
import { Icon, type IconName } from './icons'
import { paneTier, type PaneTier } from './layout-tier'
import { NAMESPACE } from './locales'
import { boxPoints, composerPlacementFor } from './mark-geometry'
import { fitScale, layoutPages, pageAtViewport, visiblePages, type PageBox } from './page-layout'
import { svgAnchorAt } from './element-pick'
import { deliverAnnotation } from './session'
import { ensureStyles } from './styles'
import { clearDraft, createDraft, draftSignature, localDraftStorage, readDraft, writeDraft } from './draft-storage'
import { ReviewSheet, type ReviewSheetData } from './review-sheet'

export type { AnnotatorBodyProps, AnnotatorInjected, BodyContent, PageSurface, ReviewDocument, SurfaceDraft, Translate, TranslateVars } from './annotator-contract'

/** Palette offered by the colour popover. */
const COLORS = ['#e5484d', '#d97706', '#16a34a', '#2563eb', '#7c3aed', '#eab308', '#64748b'] as const

/** Automatic color per intent. */
const INTENT_COLOR: Readonly<Record<MarkIntent, string>> = {
  fix: '#e5484d',
  suggest: '#2563eb',
  question: '#d97706',
}

/** Width tiers in cycle order. */
const WIDTH_KEYS: readonly MarkWidth[] = ['fine', 'mid', 'bold']

/** Copy keys naming each width tier. */
const WIDTH_LABELS: Readonly<Record<MarkWidth, string>> = {
  fine: 'widthFine',
  mid: 'widthMid',
  bold: 'widthBold',
}

/** Where a tool is offered: everywhere, on element surfaces, or on rendered HTML only. */
type ToolScope = 'any' | 'element' | 'html'

/** One toolbar tool's icon, copy key and keyboard hint. */
interface ToolEntry {
  readonly tool: Tool
  readonly icon: IconName
  readonly label: string
  readonly key: string
  readonly scope: ToolScope
}

/** Tools in toolbar order. */
const TOOLS: readonly ToolEntry[] = [
  { tool: 'select', icon: 'select', label: 'toolSelect', key: 'V', scope: 'any' },
  { tool: 'pick', icon: 'pick', label: 'toolPick', key: 'G', scope: 'element' },
  { tool: 'quote', icon: 'quote', label: 'toolQuote', key: 'Q', scope: 'html' },
  { tool: 'arrow', icon: 'arrow', label: 'toolArrow', key: 'A', scope: 'any' },
  { tool: 'rect', icon: 'rect', label: 'toolRect', key: 'R', scope: 'any' },
  { tool: 'ellipse', icon: 'ellipse', label: 'toolEllipse', key: 'E', scope: 'any' },
  { tool: 'highlight', icon: 'highlight', label: 'toolHighlight', key: 'H', scope: 'any' },
  { tool: 'mask', icon: 'mask', label: 'toolMask', key: 'X', scope: 'any' },
  { tool: 'pen', icon: 'pen', label: 'toolPen', key: 'P', scope: 'any' },
  { tool: 'text', icon: 'text', label: 'toolText', key: 'T', scope: 'any' },
]

/**
 * The tools one media type offers.
 * @param mediaType - resolved figure media type.
 * @returns tools available for that surface.
 */
function toolsFor(mediaType: string | undefined): readonly ToolEntry[] {
  const element = mediaType === 'image/svg+xml' || mediaType === 'text/html'
  const html = mediaType === 'text/html'
  return TOOLS.filter(entry =>
    entry.scope === 'any'
    || (entry.scope === 'element' && element)
    || (entry.scope === 'html' && html))
}

/**
 * Tools that stay on the toolbar in the narrowest pane tier.
 * @param mediaType - resolved figure media type.
 * @returns core tools for the tiny tier.
 */
function tinyCoreTools(mediaType: string | undefined): readonly Tool[] {
  if (mediaType === 'text/html') return ['select', 'pick', 'quote', 'arrow', 'rect', 'highlight']
  if (mediaType === 'image/svg+xml') return ['select', 'pick', 'arrow', 'rect', 'highlight']
  return ['select', 'arrow', 'rect', 'highlight']
}

/** Tool keys for the window-level shortcuts. */
const KEY_TO_TOOL: Readonly<Record<string, Tool>> = {
  v: 'select',
  g: 'pick',
  q: 'quote',
  a: 'arrow',
  r: 'rect',
  e: 'ellipse',
  h: 'highlight',
  x: 'mask',
  p: 'pen',
  t: 'text',
}

/** Copy keys naming each intent. */
const INTENT_LABELS: Readonly<Record<MarkIntent, string>> = {
  fix: 'intentFix',
  suggest: 'intentSuggest',
  question: 'intentQuestion',
}

/** Number keys selecting a stroke colour while annotating. */
const KEY_TO_COLOR: Readonly<Record<string, string>> = {
  '1': COLORS[0],
  '2': COLORS[1],
  '3': COLORS[2],
  '4': COLORS[3],
  '5': COLORS[4],
  '6': COLORS[5],
  '7': COLORS[6],
}

/** Copy keys naming each mark kind. */
const KIND_LABELS: Readonly<Record<AnnotationMark['kind'], string>> = {
  arrow: 'kindArrow',
  rect: 'kindRect',
  ellipse: 'kindEllipse',
  pen: 'kindPen',
  text: 'kindText',
  highlight: 'kindHighlight',
  mask: 'kindMask',
}

/** Toast tone. */
type Tone = 'ok' | 'error' | 'info'

/** One transient message shown over the canvas. */
interface Toast {
  readonly tone: Tone
  readonly text: string
}

/** What the picker's hover preview shows: the box a click would anchor to, and what it is. */
type PickHover = { readonly bbox: FigureBox; readonly label: string }

/**
 * Whether a keyboard event came from a field the user is typing into.
 * @param target - the event target.
 * @returns true for inputs, textareas and contenteditable hosts.
 */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable
}

/**
 * The surface once its content is readable.
 *
 * One value rather than four pieces of state: a raster's own size only arrives
 * when the browser decodes it, and spread across separate `useState` calls that
 * produced combinations (a size with no layer, a URL with no bytes) the rest of
 * the component would have to defend against.
 */
type LoadedFigure =
  | {
    readonly kind: 'svg'
    readonly width: number
    readonly height: number
    /** Sanitized markup, already sized and classed for panel and export. */
    readonly markup: string
    /** The `viewBox` the export renders under. */
    readonly viewBox: string
  }
  | {
    readonly kind: 'raster'
    /** Object URL the `<img>` reads, owned until the effect is torn down. */
    readonly objectUrl: string
    /** `data:` URL the export embeds, which an object URL could not be. */
    readonly dataUrl: string
  }
  | {
    readonly kind: 'html'
    /** Width the document is rendered at, in figure pixels; marks are measured in it. */
    readonly width: number
    /** Complete document for the frame, drawing policy included. */
    readonly document: string
  }

type NormalizedPage = PageSurface & { readonly page: number }

function clampPageNumber(pages: readonly NormalizedPage[], wanted: number): number {
  if (pages.length === 0) return 1
  const first = pages[0] as NormalizedPage
  const last = pages[pages.length - 1] as NormalizedPage
  return Math.min(last.page, Math.max(first.page, wanted))
}

/**
 * Render one figure with its annotation layer.
 * @param props - document content, addressed resource, locale seat, and session delivery face.
 * @returns the annotator body.
 */
export function AnnotatorBody(props: AnnotatorBodyProps): ReactNode {
  const address = props.resourceAddress ?? ''
  // One parser for both halves: a malformed escape rejects the address instead
  // of throwing here.
  const parsedAddress = parseFileAddress(address)
  const mediaType = figureMediaType(parsedAddress?.path ?? '')
  const isVector = mediaType === 'image/svg+xml'
  const t = useCallback(
    (key: string, vars?: TranslateVars): string => resolveTranslate(props, key, vars),
    [props.t, props.localeId],
  )
  const sessionId = props.sessionId ?? (parsedAddress?.scope === 'session' ? parsedAddress.sessionId : undefined)
  const messageLocale: SummaryLocale = (props.localeId ?? 'zh').startsWith('en') ? 'en' : 'zh'

  const rootRef = useRef<HTMLDivElement | null>(null)
  const composerTextRef = useRef<HTMLTextAreaElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasWrapRef = useRef<HTMLDivElement | null>(null)
  const figureHostRef = useRef<HTMLDivElement | null>(null)
  const frameRef = useRef<HTMLIFrameElement | null>(null)

  /**
   * Hand the stage to the owner as its scrollport, and keep it here too.
   *
   * Stable on purpose. The owner writes the reader's saved scroll position onto
   * whatever element it is handed, so a callback that changed identity on every
   * render would hand it the stage again on every render — and put that position
   * back over wherever the reader has scrolled to since. That is a page jumping
   * under the pointer while it is being annotated.
   */
  const [stageElement, setStageElement] = useState<HTMLDivElement | null>(null)
  const attachStage = useCallback((element: HTMLDivElement | null): void => {
    stageRef.current = element
    if (element !== null) setStageElement(element)
    props.scrollportRef?.(element)
  }, [props.scrollportRef])

  const [fileFigure, setFileFigure] = useState<LoadedFigure | null>(null)
  const [fileRasterSize, setFileRasterSize] = useState<{ readonly width: number; readonly height: number } | null>(null)
  /** Height a rendered document reports, in figure pixels; 0 until the frame has laid out. */
  const [htmlHeight, setHtmlHeight] = useState(0)
  const [figureError, setFigureError] = useState<string | null>(null)

  /**
   * The surface being annotated: the page a paged renderer supplied, else the
   * file's own figure. One value either way, so everything below reads one shape.
   */
  const multiPage = props.pages !== undefined
  const pageSurfaces = useMemo<readonly NormalizedPage[] | undefined>(() => {
    if (props.pages !== undefined) {
      return props.pages.map((page, index) => ({ ...page, page: page.page ?? index + 1 }))
    }
    if (props.page !== undefined) return [{ ...props.page, page: props.page.page ?? 1 }]
    return undefined
  }, [props.page, props.pages])
  const pageList = pageSurfaces ?? []
  const surface = pageSurfaces?.[0]
  /** Whether this body annotates one page of a document its owner persists. */
  const isPage = pageSurfaces !== undefined
  const figure: LoadedFigure | null = multiPage
    ? null
    : surface === undefined
      ? fileFigure
      : { kind: 'raster', objectUrl: surface.dataUrl as string, dataUrl: surface.dataUrl as string }
  const rasterSize = surface === undefined
    ? fileRasterSize
    : { width: surface.width, height: surface.height }

  const [loaded, setLoaded] = useState<LoadedAnnotation | null>(null)
  const [hostError, setHostError] = useState<string | null>(null)
  /**
   * Whether the surface is being drawn on. An owner that unmounts surfaces keeps
   * the choice (and takes every change back), so paging through a document does
   * not put the reader back into viewing mode on every page.
   */
  const [ownMode, setOwnMode] = useState<'view' | 'annotate'>('view')
  const mode = props.mode ?? ownMode
  const chooseMode = props.onModeChange ?? setOwnMode
  const [tool, setTool] = useState<Tool>('arrow')
  const [color, setColor] = useState<string>(INTENT_COLOR.fix)
  const [widthKey, setWidthKey] = useState<MarkWidth>('mid')
  const [autoColor, setAutoColor] = useState(true)
  const [marks, setMarks] = useState<AnnotationMark[]>(() => normalizeMarks(props.draft?.marks ?? []))
  const marksRef = useRef<AnnotationMark[]>(marks)
  marksRef.current = marks
  const draftSyncedRef = useRef(false)
  const [visiblePage, setVisiblePage] = useState<number>(() => {
    if (!multiPage) return 1
    const first = pageList[0]
    if (first === undefined) return 1
    return clampPageNumber(pageList, props.requestedPage ?? first.page)
  })
  const currentSurface = multiPage
    ? pageList.find(page => page.page === visiblePage) ?? pageList[0]
    : surface
  /** Signature of the last saved state; edits differing from it are an unsaved draft. */
  const [savedSnapshot, setSavedSnapshot] = useState(() => draftSignature([], ''))
  const draftWarnedRef = useRef(false)
  const [past, setPast] = useState<AnnotationMark[][]>([])
  const [future, setFuture] = useState<AnnotationMark[][]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  /**
   * The overall note. An owner that keeps one for a whole document supplies it
   * (and takes every change back); on its own the body owns it, as it does for a
   * single-surface figure.
   */
  const [ownSummary, setOwnSummary] = useState('')
  const summary = props.summary ?? ownSummary
  const writeSummary = props.onSummaryChange ?? setOwnSummary
  const [createdAt, setCreatedAt] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [fitWidth, setFitWidth] = useState(0)
  const [paneWidth, setPaneWidth] = useState(0)
  const [busy, setBusy] = useState<'saving' | 'sending' | null>(null)
  // Synchronous twin of `busy`, read by `run` so re-entry is decided before React re-renders.
  const busyRef = useRef(false)
  const [toast, setToast] = useState<Toast | null>(null)
  const [colorOpen, setColorOpen] = useState(false)
  const [widthOpen, setWidthOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [review, setReview] = useState<ReviewSheetData | null>(null)
  const [trayOpen, setTrayOpen] = useState(true)
  const [resolvedOpen, setResolvedOpen] = useState(false)
  const [pickHover, setPickHover] = useState<PickHover | null>(null)
  // Picking walks every element under the pointer to find the smallest one around it, so the
  // hover preview is looked up at most once per animation frame however many pointer events the
  // frame brings, and always for the latest position; a frame that is already pending covers it.
  const pickFrameRef = useRef<number | null>(null)
  const pickLookupRef = useRef<() => PickHover | null>(() => null)
  const cancelPickFrame = useCallback((): void => {
    if (pickFrameRef.current === null) return
    cancelAnimationFrame(pickFrameRef.current)
    pickFrameRef.current = null
  }, [])
  const schedulePickLookup = useCallback((lookup: () => PickHover | null): void => {
    pickLookupRef.current = lookup
    if (pickFrameRef.current !== null) return
    pickFrameRef.current = requestAnimationFrame(() => {
      pickFrameRef.current = null
      setPickHover(pickLookupRef.current())
    })
  }, [])
  /** Drop the hover now, together with any lookup still waiting for its frame. */
  const clearPickHover = useCallback((): void => {
    cancelPickFrame()
    setPickHover(null)
  }, [cancelPickFrame])
  useEffect(() => cancelPickFrame, [cancelPickFrame])
  /** The hover preview for an anchor the picker found; none when the pointer is over empty space. */
  const hoverOf = useCallback((anchor: MarkAnchor | undefined): PickHover | null =>
    anchor === undefined ? null : { bbox: anchor.bbox, label: anchorHeadline(anchor, messageLocale) }, [messageLocale])
  /** Whether copied/sent messages include the optional element diagnostics. */
  const [includeDiagnostics, setIncludeDiagnostics] = useState(false)
  const [, setPlacementVersion] = useState(0)

  const notify = useCallback((text: string, tone: Tone): void => {
    setToast({ tone, text })
  }, [])

  useEffect(() => { ensureStyles(document) }, [])

  // Native bytes whatever the host delivered: the Blob a newer DSH hands over is
  // read by the hook, so nothing below branches on the host generation.
  const content = useDocumentBytes(props.content)
  const data = content?.kind === 'bytes' ? content.data : undefined

  const layer = useMemo((): FigureLayer | null => {
    if (isPage) {
      if (currentSurface === undefined || currentSurface.dataUrl === undefined) return null
      return { kind: 'raster', dataUrl: currentSurface.dataUrl, width: currentSurface.width, height: currentSurface.height }
    }
    if (figure === null) return null
    if (figure.kind === 'svg') {
      return {
        kind: 'svg',
        markup: figure.markup,
        width: figure.width,
        height: figure.height,
        viewBox: figure.viewBox,
      }
    }
    // A rendered document has no layer: the browser cannot turn a live document
    // into a picture, so this surface's marks travel as the marks file alone.
    if (figure.kind === 'html') return null
    // A raster has no size until the browser has decoded it.
    if (rasterSize === null) return null
    return { kind: 'raster', dataUrl: figure.dataUrl, width: rasterSize.width, height: rasterSize.height }
  }, [currentSurface, figure, isPage, rasterSize])

  /**
   * The surface's measurable size; null until its content and dimensions are both
   * known. A rendered document is measurable as soon as its width is — the frame
   * reports how tall its content is, and until it does the surface has no height.
   */
  const size = useMemo((): { readonly width: number; readonly height: number } | null => {
    if (isPage) return currentSurface === undefined ? null : { width: currentSurface.width, height: currentSurface.height }
    if (figure === null) return null
    if (figure.kind === 'svg') return { width: figure.width, height: figure.height }
    if (figure.kind === 'html') return { width: figure.width, height: htmlHeight }
    return rasterSize
  }, [currentSurface, figure, htmlHeight, isPage, rasterSize])

  /** Document facts for the read-only outward preview; a page body gets them from its owner. */
  const reviewDocument = props.reviewDocument ?? (loaded === null ? null : {
    path: loaded.path,
    sha256: loaded.sha256,
    mediaType: loaded.mediaType,
    marks,
  })
  const closeReview = useCallback((): void => { setReview(null) }, [])

  // --- figure loading -------------------------------------------------------

  useEffect(() => {
    // A page surface arrives rendered, so the file's bytes are not this body's
    // to decode: decoding them here would fight the renderer that owns them.
    if (surface !== undefined) return
    if (data === undefined || mediaType === undefined) return
    if (mediaType === 'image/svg+xml') {
      const root = parseFigureSvg(new TextDecoder().decode(data))
      if (root === undefined) {
        setFigureError(t('loadFailed'))
        return
      }
      const intrinsic = svgIntrinsicSize(root)
      // The size and the panel class are baked into the markup, so the string
      // the panel inlines and the string the export embeds are the same one.
      root.setAttribute('width', String(intrinsic.width))
      root.setAttribute('height', String(intrinsic.height))
      root.classList.add('da-figure')
      setFileFigure({
        kind: 'svg',
        width: intrinsic.width,
        height: intrinsic.height,
        markup: figureSvgMarkup(root),
        viewBox: svgViewBox(root, intrinsic),
      })
      return
    }
    if (mediaType === 'text/html') {
      // The frame is sized to its content, so the height it reports is the whole
      // document's; until it reports one the marks file has no surface to describe.
      setHtmlHeight(0)
      setFigureError(null)
      setFileFigure({
        kind: 'html',
        width: RENDER_WIDTH,
        document: buildRenderedDocument(new TextDecoder().decode(data)),
      })
      return
    }
    const objectUrl = URL.createObjectURL(new Blob([data], { type: mediaType }))
    setFileRasterSize(null)
    setFileFigure({ kind: 'raster', objectUrl, dataUrl: bytesToDataUrl(data, mediaType) })
    return () => { URL.revokeObjectURL(objectUrl) }
  }, [data, mediaType, surface, t])

  // --- rendered document ----------------------------------------------------

  /** The document to load into the frame, or null when this body holds no document. */
  const htmlSource = figure?.kind === 'html' ? figure.document : null

  /**
   * Put the prepared document into the frame and take the height it reports.
   *
   * The frame is a same-origin sandbox with scripts off, so what it holds is
   * markup the body may read and nothing that runs. Sizing the frame to its own
   * content is what keeps it from scrolling internally — and that, in turn, is
   * what makes an element's own box and a mark's figure coordinates one space.
   */
  useEffect(() => {
    if (htmlSource === null) return
    const root = loadFrameDocument(frameRef.current, htmlSource)
    if (root === undefined) return
    const measure = (): void => {
      // A frame that has laid out nothing yet reports no height; keeping the last
      // measurement leaves the surface where it was rather than collapsing it.
      if (root.scrollHeight > 0) setHtmlHeight(root.scrollHeight)
    }
    measure()
    // Content that arrives later — a font, an image, a reflow — changes the height.
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => { observer.disconnect() }
  }, [htmlSource])

  // --- host annotation ------------------------------------------------------

  useEffect(() => {
    // A page body is one page of a document its owner persists, and the owner has
    // already read the whole sidecar: reading it here would put every page's marks
    // on the page on screen.
    if (isPage) return
    if (address === '' || mediaType === undefined) return
    const controller = new AbortController()
    void (async () => {
      try {
        const result = await loadAnnotation(address, controller.signal)
        if (controller.signal.aborted) return
        setLoaded(result)
        setHostError(null)
        const storage = localDraftStorage()
        const outcome = readDraft(result.path, result.sha256, storage)
        if (result.annotation !== null) {
          const savedMarks = normalizeMarks(result.annotation.marks)
          const savedSummary = result.annotation.summary ?? ''
          setSavedSnapshot(draftSignature(savedMarks, savedSummary))
          setCreatedAt(result.annotation.createdAt)
          setStale(result.annotation.figure.sha256 !== result.sha256)
          if (savedMarks.length > 0) chooseMode('annotate')
          if (outcome.state === 'match') {
            // The draft is the full document state; restore it over the saved
            // baseline so unsaved work survives a reload even with a sidecar.
            const draft = outcome.draft
            setMarks([...draft.marks])
            writeSummary(draft.summary)
            if (draft.marks.length > 0 || draft.summary !== '') chooseMode('annotate')
            notify(t('draftRestored', { count: draft.marks.length }), 'ok')
          } else {
            setMarks(savedMarks)
            writeSummary(savedSummary)
            if (outcome.state === 'stale') notify(t('draftStale'), 'info')
          }
        } else {
          setSavedSnapshot(draftSignature([], ''))
          if (outcome.state === 'match') {
            const draft = outcome.draft
            setMarks([...draft.marks])
            writeSummary(draft.summary)
            if (draft.marks.length > 0 || draft.summary !== '') chooseMode('annotate')
            notify(t('draftRestored', { count: draft.marks.length }), 'ok')
          } else if (outcome.state === 'stale') {
            notify(t('draftStale'), 'info')
          }
        }
      } catch (error) {
        if (controller.signal.aborted) return
        setHostError(error instanceof AnnotatorHostError ? error.message : String(error))
      }
    })()
    return () => { controller.abort() }
  }, [address, chooseMode, isPage, mediaType, notify, t, writeSummary])

  // --- fit width & pane tier ------------------------------------------------

  useEffect(() => {
    // Tier comes from the body's own width, not the stage's: in rail mode the
    // stage narrows to make room for the tray, and measuring it would send the
    // tier back to compact and flip the layout forever.
    const root = rootRef.current
    if (root === null) return
    const measure = (): void => { setPaneWidth(root.clientWidth) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => { observer.disconnect() }
  }, [])

  useEffect(() => {
    const stage = stageRef.current
    if (stage === null) return
    const measure = (): void => { setFitWidth(stage.clientWidth - 24) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    return () => { observer.disconnect() }
  }, [])

  const pageBoxes = useMemo<readonly PageBox[]>(
    () => pageSurfaces === undefined ? [] : pageSurfaces.map(page => ({ page: page.page, width: page.width, height: page.height })),
    [pageSurfaces],
  )
  const fitBoxes = useMemo<readonly PageBox[]>(
    () => isPage ? pageBoxes : size === null ? [] : [{ page: 1, width: size.width, height: size.height }],
    [isPage, pageBoxes, size],
  )
  const scale = useMemo(() => fitScale(zoom, fitWidth, fitBoxes), [fitBoxes, fitWidth, zoom])
  const layout = useMemo(() => layoutPages(pageBoxes, scale), [pageBoxes, scale])

  const visiblePageRef = useRef(visiblePage)
  visiblePageRef.current = visiblePage
  const reportedPageRef = useRef<number | null>(null)
  const lastVisibleKeyRef = useRef('')
  const rafRef = useRef<number | null>(null)
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const scaleRef = useRef(scale)
  scaleRef.current = scale

  const syncViewport = useCallback((stage: HTMLDivElement): void => {
    const { slots } = layoutRef.current
    const shown = visiblePages(slots, stage.scrollTop, stage.clientHeight)
    const currentScale = scaleRef.current
    const key = `${shown.join(',')}@${currentScale}`
    if (lastVisibleKeyRef.current !== key) {
      lastVisibleKeyRef.current = key
      props.onVisiblePages?.(shown, currentScale)
    }
    const nextPage = pageAtViewport(slots, stage.scrollTop, stage.clientHeight)
    if (nextPage !== visiblePageRef.current) {
      visiblePageRef.current = nextPage
      reportedPageRef.current = nextPage
      setVisiblePage(nextPage)
      props.onPageChange?.(nextPage)
    }
  }, [props.onPageChange, props.onVisiblePages])

  useEffect(() => {
    if (!multiPage) return
    const requested = props.requestedPage
    if (requested === undefined) return
    const target = clampPageNumber(pageList, requested)
    if (reportedPageRef.current === target) return
    if (stageElement === null) return
    const slot = layoutRef.current.slots.find(entry => entry.page === target)
    if (slot === undefined) return
    const firstPage = pageList[0] as NormalizedPage
    reportedPageRef.current = target
    stageElement.scrollTop = target === firstPage.page ? 0 : slot.top
    syncViewport(stageElement)
  }, [layout, multiPage, pageList, props.requestedPage, stageElement, syncViewport])

  useEffect(() => {
    if (!multiPage || stageElement === null) return
    syncViewport(stageElement)
  }, [layout, multiPage, scale, stageElement, syncViewport])

  useEffect(() => () => {
    if (rafRef.current === null) return
    cancelAnimationFrame(rafRef.current)
    rafRef.current = null
  }, [])

  const handleScroll = useCallback((event: { readonly currentTarget: HTMLDivElement }): void => {
    if (selectedId !== null) setPlacementVersion(version => version + 1)
    if (!multiPage || rafRef.current !== null) return
    const stage = event.currentTarget
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      syncViewport(stage)
    })
  }, [multiPage, selectedId, syncViewport])

  const activeMarks = useMemo(() => marks.filter(mark => markStatus(mark) !== 'resolved'), [marks])
  const hasDiagnostics = useMemo(() => marks.some(mark => mark.anchor?.diagnostics !== undefined), [marks])

  const tier: PaneTier = paneTier(paneWidth <= 0 ? 600 : paneWidth)

  // --- edits ----------------------------------------------------------------

  const commit = useCallback((next: AnnotationMark[]): void => {
    setPast(history => [...history, marks].slice(-50))
    setFuture([])
    setMarks(next)
  }, [marks])

  const addMark = useCallback((mark: AnnotationMark): void => {
    const no = props.nextMarkNo === undefined ? nextMarkNumber(marks) : props.nextMarkNo()
    const styled: AnnotationMark = {
      ...mark,
      color: autoColor ? INTENT_COLOR.fix : mark.color,
      w: widthKey,
      auto: autoColor,
    }
    commit([...marks, { ...styled, no, intent: 'fix', status: 'open' }])
  }, [autoColor, commit, marks, props.nextMarkNo, widthKey])

  /** Turn a picked element or quoted text into a rectangle mark carrying its anchor. */
  const createAnchoredMark = useCallback((anchor: MarkAnchor): void => {
    const mark: AnnotationMark = {
      id: nextMarkId(),
      kind: 'rect',
      color: autoColor ? INTENT_COLOR.fix : color,
      points: boxPoints(anchor.bbox),
      anchor,
    }
    addMark(mark)
    clearPickHover()
    setSelectedId(mark.id)
  }, [addMark, autoColor, clearPickHover, color])

  const removeMark = useCallback((id: string): void => {
    commit(marks.filter(mark => mark.id !== id))
    setSelectedId(current => (current === id ? null : current))
    setHoveredId(current => (current === id ? null : current))
  }, [commit, marks])

  const setMarkText = useCallback((id: string, text: string): void => {
    setMarks(current => current.map(mark => (mark.id === id ? { ...mark, text } : mark)))
  }, [])

  const setMarkIntent = useCallback((id: string, intent: MarkIntent): void => {
    setMarks(current => current.map(mark => {
      if (mark.id !== id) return mark
      return mark.auto === true ? { ...mark, intent, color: INTENT_COLOR[intent] } : { ...mark, intent }
    }))
  }, [])

  const editMark = useCallback((updated: AnnotationMark, action: EditAction): void => {
    commit(marks.map(mark => (mark.id === updated.id ? updated : mark)))
    const key = action === 'move' ? 'movedMark' : 'adjustedMark'
    const index = marks.findIndex(mark => mark.id === updated.id)
    notify(t(key, { no: markMarker(markNumber(updated, Math.max(0, index))) }), 'ok')
  }, [commit, marks, notify, t])

  const applyWidth = useCallback((next: MarkWidth): void => {
    setWidthKey(next)
    if (selectedId === null || !marks.some(mark => mark.id === selectedId)) return
    commit(marks.map(mark => (mark.id === selectedId ? { ...mark, w: next } : mark)))
  }, [commit, marks, selectedId])

  const cycleWidth = useCallback((direction: 1 | -1): void => {
    const index = WIDTH_KEYS.indexOf(widthKey)
    const next = WIDTH_KEYS[(index + direction + WIDTH_KEYS.length) % WIDTH_KEYS.length] as MarkWidth
    applyWidth(next)
  }, [applyWidth, widthKey])

  const chooseColor = useCallback((value: string): void => {
    setColor(value)
    setAutoColor(false)
    setColorOpen(false)
  }, [])

  const toggleAutoColor = useCallback((): void => {
    setAutoColor(on => {
      if (!on) setColor(INTENT_COLOR.fix)
      return !on
    })
  }, [])

  const resolveMark = useCallback((id: string): void => {
    commit(marks.map(mark => (mark.id === id ? { ...mark, status: 'resolved' as const } : mark)))
  }, [commit, marks])

  const unresolveMark = useCallback((id: string): void => {
    commit(marks.map(mark => (mark.id === id ? { ...mark, status: 'sent' as const } : mark)))
  }, [commit, marks])

  // Picking and quoting happen inside the frame's own document: the overlay lets
  // pointer events through, and these listeners name what the pointer or the
  // selection landed on. The document is cleared of scripts by construction.
  useEffect(() => {
    if (htmlSource === null || mode !== 'annotate' || (tool !== 'pick' && tool !== 'quote')) return
    const doc = frameRef.current?.contentDocument
    if (doc === null || doc === undefined) return
    const onMove = (event: MouseEvent): void => {
      const { clientX, clientY } = event
      schedulePickLookup(() => hoverOf(anchorInDocument(doc, clientX, clientY)))
    }
    const onClick = (event: MouseEvent): void => {
      const anchor = anchorInDocument(doc, event.clientX, event.clientY)
      if (anchor !== undefined) createAnchoredMark(anchor)
    }
    const onSelect = (): void => {
      const anchor = quoteAnchorInDocument(doc)
      if (anchor !== undefined) createAnchoredMark(anchor)
    }
    const onLeave = (): void => { clearPickHover() }
    if (tool === 'pick') {
      doc.addEventListener('mousemove', onMove)
      doc.addEventListener('click', onClick)
      doc.documentElement.addEventListener('mouseleave', onLeave)
      return () => {
        doc.removeEventListener('mousemove', onMove)
        doc.removeEventListener('click', onClick)
        doc.documentElement.removeEventListener('mouseleave', onLeave)
        cancelPickFrame()
      }
    }
    doc.addEventListener('mouseup', onSelect)
    return () => {
      doc.removeEventListener('mouseup', onSelect)
      cancelPickFrame()
    }
  }, [cancelPickFrame, clearPickHover, createAnchoredMark, hoverOf, htmlSource, mode, schedulePickLookup, tool])

  const undo = useCallback((): void => {
    setPast(history => {
      const previous = history[history.length - 1]
      if (previous === undefined) return history
      setFuture(futureState => [marks, ...futureState].slice(0, 50))
      setMarks(previous)
      return history.slice(0, -1)
    })
  }, [marks])

  const redo = useCallback((): void => {
    setFuture(futureState => {
      const next = futureState[0]
      if (next === undefined) return futureState
      setPast(history => [...history, marks].slice(-50))
      setMarks(next)
      return futureState.slice(1)
    })
  }, [marks])

  /** Close transient popovers whenever the reader picks another tool. */
  const pickTool = useCallback((next: Tool): void => {
    setTool(next)
    setMenuOpen(false)
    setColorOpen(false)
    setWidthOpen(false)
    clearPickHover()
  }, [clearPickHover])

  const pickMode = useCallback((next: 'view' | 'annotate'): void => {
    setMenuOpen(false)
    setColorOpen(false)
    setWidthOpen(false)
    setShortcutsOpen(false)
    clearPickHover()
    chooseMode(next)
  }, [chooseMode, clearPickHover])

  // A tool belongs to a surface: switching to a figure that offers no picker or
  // quote tool falls back to the arrow rather than holding an unavailable tool.
  useEffect(() => {
    if (toolsFor(mediaType).some(entry => entry.tool === tool)) return
    setTool('arrow')
    clearPickHover()
  }, [clearPickHover, mediaType, tool])

  const stepZoom = useCallback((factor: number): void => {
    setZoom(current => {
      const base = current === 'fit' ? scale : current
      return Math.min(6, Math.max(0.1, base * factor))
    })
  }, [scale])

  const clearMarks = useCallback((): void => {
    // The button is disabled when there is nothing to clear; this guard is what
    // decides, so a programmatic click cannot stack empty undo steps.
    if (marks.length === 0) return
    commit([])
    setSelectedId(null)
    setHoveredId(null)
    setMenuOpen(false)
  }, [commit, marks.length])

  /**
   * Report every edit upward, so an owner that unmounts this surface (a page
   * change) can hand the unsaved work back when the surface returns.
   */
  useEffect(() => { props.onDraftChange?.({ marks }) }, [marks, props.onDraftChange])

  useEffect(() => {
    if (!draftSyncedRef.current) {
      draftSyncedRef.current = true
      return
    }
    const incoming = props.draft?.marks
    if (incoming === undefined || incoming === marksRef.current) return
    setMarks(normalizeMarks(incoming))
  }, [props.draft?.marks])

  // Persist unsaved edits as a draft once they settle, and remove the draft when
  // the edits match the saved state or storage refuses writes. A page surface is
  // owned by its document, which keeps one draft for the whole file.
  useEffect(() => {
    if (isPage || address === '' || loaded === null) return
    const storage = localDraftStorage()
    if (draftSignature(marks, summary) === savedSnapshot) {
      clearDraft(loaded.path, storage)
      return
    }
    const timer = setTimeout(() => {
      const written = writeDraft(loaded.path, createDraft(loaded.sha256, marks, summary), storage)
      if (!written && !draftWarnedRef.current) {
        draftWarnedRef.current = true
        notify(t('draftUnavailable'), 'error')
      }
    }, 120)
    return () => { clearTimeout(timer) }
  }, [address, isPage, loaded, marks, notify, savedSnapshot, summary, t])

  // A composer only belongs to annotate mode; leaving it drops the selection.
  useEffect(() => {
    if (mode !== 'annotate') setSelectedId(null)
  }, [mode])

  // Focusing the note field whenever a mark opens keeps "draw, then type" one move.
  useEffect(() => {
    composerTextRef.current?.focus()
  }, [selectedId, mode])

  // --- export and delivery --------------------------------------------------

  const exportPng = useCallback(async (target: FigureLayer): Promise<Blob> => {
    const svg = composeReviewSvg(target, marks)
    return await rasterizePng(svg, target.width, target.height, reviewScale(target.width, target.height))
  }, [marks])

  const buildDocument = useCallback((target: { readonly width: number; readonly height: number }, documentMarks: readonly AnnotationMark[]): AnnotationDocument | null => {
    if (loaded === null) return null
    const now = new Date().toISOString()
    return {
      version: ANNOTATION_VERSION,
      figure: {
        address,
        path: loaded.path,
        mediaType: loaded.mediaType,
        width: target.width,
        height: target.height,
        sha256: loaded.sha256,
      },
      createdAt: createdAt ?? now,
      updatedAt: now,
      marks: documentMarks,
      ...(summary.trim() === '' ? {} : { summary: summary.trim() }),
    }
  }, [address, createdAt, loaded, summary])

  const run = useCallback(async (deliver: boolean): Promise<void> => {
    // The only enforcement point: the toolbar buttons stay clickable so this
    // guard is what decides, not a disabled attribute that hides the reason.
    // A surface with no height is one nothing could have been drawn on, and it is
    // not a surface a marks file may describe.
    if (marks.length === 0 || size === null || size.height <= 0) return
    if (deliver && activeMarks.length === 0) return
    // A second submission can arrive (Cmd+Enter twice) before React has rendered
    // the disabled toolbar, so the ref, not the state, decides re-entry.
    if (busyRef.current) return
    busyRef.current = true
    setBusy(deliver ? 'sending' : 'saving')
    notify(t(deliver ? 'sending' : 'saving'), 'info')
    try {
      // Only a figure the browser can flatten has a picture to send; a rendered
      // document travels as its marks file and the locators inside it.
      const review = layer === null ? undefined : await exportPng(layer)
      const now = new Date().toISOString()
      const outgoingMarks = deliver
        ? marks.map(mark => (markStatus(mark) === 'resolved' ? mark : { ...mark, status: 'sent' as const, sentAt: now }))
        : marks
      const document_ = buildDocument(size, outgoingMarks)
      if (document_ === null) throw new Error(t('loadFailed'))
      const saved = await saveAnnotation(address, document_, review)
      setCreatedAt(document_.createdAt)
      setStale(false)
      if (!deliver) {
        setSavedSnapshot(draftSignature(marks, summary))
        clearDraft(document_.figure.path, localDraftStorage())
        setToast({ tone: 'ok', text: `${t('saved')}${saved.annotationPath}` })
        return
      }
      if (props.sessions === undefined) throw new Error('the sessions service is unavailable')
      if (sessionId === undefined) throw new Error('the figure address carries no session')
      await deliverAnnotation({
        sessions: props.sessions,
        // A single-surface figure is reviewed as the picture it is, which travels
        // as an image part and not as an attached file.
        fileUpload: undefined,
        sessionId,
        document: document_,
        paths: saved,
        pageImages: review === undefined ? [] : [{ page: 1, image: review }],
        annotatedPdf: undefined,
        locale: messageLocale,
        includeDiagnostics,
      })
      setMarks(outgoingMarks)
      setSavedSnapshot(draftSignature(outgoingMarks, summary))
      clearDraft(document_.figure.path, localDraftStorage())
      setToast({ tone: 'ok', text: `${t('sent')}${saved.annotationPath}` })
    } catch (error) {
      setToast({ tone: 'error', text: `${t('saveError')}${error instanceof Error ? error.message : String(error)}` })
    } finally {
      busyRef.current = false
      setBusy(null)
    }
  }, [activeMarks.length, address, buildDocument, exportPng, includeDiagnostics, layer, marks, marks.length, messageLocale, notify, props.sessions, sessionId, size, summary, t])

  const copyMessage = useCallback((): void => {
    if (activeMarks.length === 0) return
    void navigator.clipboard?.writeText(describeMarkList(marks, messageLocale, includeDiagnostics))
    notify(t('copied'), 'ok')
  }, [activeMarks.length, includeDiagnostics, marks, messageLocale, notify, t])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (review !== null) return
      const key = event.key
      const lower = key.toLowerCase()
      const mod = event.metaKey || event.ctrlKey
      if (mod && lower === 'z') {
        if (isTypingTarget(event.target)) return
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (mod && key === 'Enter') {
        if (isTypingTarget(event.target) || isPage || mode !== 'annotate') return
        event.preventDefault()
        setSelectedId(null)
        void run(true)
        return
      }
      if (isTypingTarget(event.target)) return
      if (key === 'Escape') {
        if (shortcutsOpen) {
          event.preventDefault()
          setShortcutsOpen(false)
          return
        }
        if (selectedId !== null) {
          setSelectedId(null)
          return
        }
        if (mode === 'annotate' && tool !== 'select') setTool('select')
        return
      }
      if (key === '?') {
        event.preventDefault()
        setShortcutsOpen(true)
        return
      }
      if (shortcutsOpen || mode !== 'annotate') return
      const mapped = KEY_TO_TOOL[lower]
      if (mapped !== undefined && toolsFor(mediaType).some(entry => entry.tool === mapped)) {
        event.preventDefault()
        pickTool(mapped)
        return
      }
      const pickedColor = KEY_TO_COLOR[key]
      if (pickedColor !== undefined) {
        event.preventDefault()
        setColor(pickedColor)
        setAutoColor(false)
        setColorOpen(false)
        return
      }
      if (key === '[' || key === ']') {
        event.preventDefault()
        cycleWidth(key === '[' ? -1 : 1)
        return
      }
      if ((key === 'Delete' || key === 'Backspace') && selectedId !== null) {
        event.preventDefault()
        removeMark(selectedId)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [cycleWidth, isPage, mediaType, mode, pickTool, redo, removeMark, review, run, selectedId, shortcutsOpen, tool, undo])

  // --- render ---------------------------------------------------------------

  if (mediaType === undefined) return <p className="da-hint">{t('unsupported')}</p>
  if (data === undefined && !isPage) return <p className="da-hint">{t(mediaType === 'text/html' ? 'htmlLoading' : 'loading')}</p>
  if (figureError !== null) return <p className="da-hint" role="alert">{figureError}</p>

  /** Name what one figure point landed on, for a surface that holds its own elements. */
  const anchorAtFigurePoint = (x: number, y: number) => anchorInDocument(frameRef.current?.contentDocument, x, y)

  /** Name a mark by what it was made from: a picked element and a quote read differently from a drawn box. */
  const markKindLabel = (mark: AnnotationMark): string => {
    if (mark.kind === 'rect' && mark.anchor !== undefined && mark.anchor.kind !== 'text') {
      return mark.anchor.quote === undefined ? t('kindElement') : t('kindQuote')
    }
    return t(KIND_LABELS[mark.kind])
  }

  const selected = marks.find(mark => mark.id === selectedId) ?? null
  const selectedNumber = selected === null ? 0 : markNumber(selected, marks.findIndex(mark => mark.id === selected.id))
  const surfaceStyle: CSSProperties = size === null
    ? {}
    : { width: size.width * scale, height: size.height * scale }
  const figureStyle: CSSProperties = size === null
    ? {}
    : { width: size.width, height: size.height, transform: `scale(${scale})`, transformOrigin: 'top left' }
  const visibleMarks = multiPage ? marks.filter(mark => (mark.page ?? 1) === visiblePage) : marks
  const selectedPage = selected?.page ?? visiblePage
  const selectedSurface = multiPage
    ? pageList.find(page => page.page === selectedPage) ?? pageList[0]
    : currentSurface
  const selectedSize = selectedSurface === undefined ? null : { width: selectedSurface.width, height: selectedSurface.height }
  const placement = composerPlacementFor(selected, stageRef.current, canvasWrapRef.current, selectedSize,
    multiPage ? selectedPage : undefined)

  const tools = toolsFor(mediaType)
  const tinyCore = tinyCoreTools(mediaType)
  const isTiny = tier === 'tiny'
  const labeledMode = tier === 'full' || tier === 'rail'
  const hiddenTools = isTiny ? tools.filter(entry => !tinyCore.includes(entry.tool)) : []
  const activeHidden = isTiny && !tinyCore.includes(tool) ? tool : null
  const activeHiddenEntry = activeHidden === null ? undefined : tools.find(entry => entry.tool === activeHidden)
  const moreLabel = activeHiddenEntry === undefined
    ? t(isTiny ? 'moreTools' : 'more')
    : `${t('moreTools')} · ${t(activeHiddenEntry.label)}`

  const renderToolbar = (): ReactNode => (
    <div className="da-toolbar" role="toolbar" aria-label={t('title')}>
      <div className="da-seg da-mode-seg" role="group" aria-label={t('title')}>
        <button type="button" className={`da-seg-btn${mode === 'view' ? ' da-on' : ''}`}
          aria-pressed={mode === 'view'} aria-label={t('view')} title={t('view')}
          onClick={() => { pickMode('view') }}>
          <Icon name="view" />{labeledMode ? <span>{t('view')}</span> : null}
        </button>
        <button type="button" className={`da-seg-btn${mode === 'annotate' ? ' da-on' : ''}`}
          aria-pressed={mode === 'annotate'} aria-label={t('annotate')} title={t('annotate')}
          onClick={() => { pickMode('annotate') }}>
          <Icon name="annotate" />{labeledMode ? <span>{t('annotate')}</span> : null}
        </button>
      </div>
      {mode !== 'annotate' ? null : (
        <>
          <div className="da-seg da-tool-seg" role="toolbar" aria-label={t('title')}>
            {tools.map(entry => {
              const extra = isTiny && !tinyCore.includes(entry.tool)
              return (
                <button key={entry.tool} type="button"
                  className={`da-tool-btn${tool === entry.tool ? ' da-on' : ''}${extra ? ' da-tool-extra' : ''}`}
                  aria-pressed={tool === entry.tool} aria-label={t(entry.label)} title={`${t(entry.label)} (${entry.key})`}
                  onClick={() => { pickTool(entry.tool) }}>
                  <Icon name={entry.icon} />
                </button>
              )
            })}
          </div>
          <div className="da-color-wrap">
            <button type="button" className="da-icon-btn da-color-btn" aria-label={t('color')} title={t('color')}
              aria-pressed={colorOpen}
              onClick={() => { setColorOpen(open => !open); setWidthOpen(false); setMenuOpen(false) }}>
              <span className="da-color-dot" style={{ background: autoColor ? INTENT_COLOR.fix : color }} />
            </button>
            {colorOpen ? (
              <div className="da-pop da-color-pop" role="group" aria-label={t('color')}>
                <div className="da-swatches">
                  {COLORS.map(value => (
                    <button key={value} type="button" className="da-swatch" aria-label={value}
                      aria-pressed={!autoColor && color === value} title={value} style={{ background: value }}
                      onClick={() => { chooseColor(value) }} />
                  ))}
                </div>
                <button type="button" className="da-auto-row" aria-label={t('autoColor')}
                  aria-pressed={autoColor} title={t('autoColorHint')} onClick={toggleAutoColor}>
                  <span className="da-auto-tick">{autoColor ? '✓' : ''}</span>
                  <span>{t('autoColor')}</span>
                  <span className="da-auto-hint">{t('autoColorHint')}</span>
                </button>
              </div>
            ) : null}
          </div>
          <div className="da-width-wrap">
            <button type="button" className="da-icon-btn da-width-btn" aria-label={t('width')}
              title={`${t('width')} ([ / ])`} aria-pressed={widthOpen}
              onClick={() => { setWidthOpen(open => !open); setColorOpen(false); setMenuOpen(false) }}>
              <Icon name="width" />
            </button>
            {widthOpen ? (
              <div className="da-pop da-width-pop" role="group" aria-label={t('width')}>
                {WIDTH_KEYS.map(key => (
                  <button key={key} type="button" className={`da-width-opt${widthKey === key ? ' da-on' : ''}`}
                    aria-label={t(WIDTH_LABELS[key])} aria-pressed={widthKey === key} title={t(WIDTH_LABELS[key])}
                    onClick={() => { applyWidth(key); setWidthOpen(false) }}>
                    <span className={`da-width-line da-width-${key}`} />{t(WIDTH_LABELS[key])}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          {isTiny ? null : (
            <>
              <span className="da-toolbar-sep" />
              <button type="button" className="da-icon-btn" aria-label={t('undo')} title={`${t('undo')} (⌘Z)`}
                disabled={past.length === 0} onClick={undo}><Icon name="undo" /></button>
              <button type="button" className="da-icon-btn" aria-label={t('redo')} title={`${t('redo')} (⇧⌘Z)`}
                disabled={future.length === 0} onClick={redo}><Icon name="redo" /></button>
            </>
          )}
        </>
      )}
      <span className="da-grow" />
      {reviewDocument === null || size === null ? null : (
        <button type="button" className="da-icon-btn da-review-btn"
          aria-label={t('reviewSheet')} title={t('reviewSheetHint')}
          onClick={() => {
            setReview({
              path: reviewDocument.path,
              sha256: reviewDocument.sha256,
              mediaType: reviewDocument.mediaType,
              page: multiPage ? visiblePage : reviewDocument.page,
              pageCount: reviewDocument.pageCount,
              marks: reviewDocument.marks,
              previewMarks: visibleMarks,
              layer,
              width: size.width,
              height: size.height,
            })
            setColorOpen(false)
            setWidthOpen(false)
            setMenuOpen(false)
          }}>
          <Icon name="sheet" />{labeledMode ? <span className="da-review-label">{t('reviewSheet')}</span> : null}
        </button>
      )}
      <div className="da-more-wrap">
        <button type="button"
          className={`da-icon-btn da-more-btn${activeHiddenEntry === undefined ? '' : ' da-on'}`}
          aria-label={moreLabel} title={moreLabel} aria-expanded={menuOpen}
          onClick={() => { setMenuOpen(open => !open); setColorOpen(false); setWidthOpen(false) }}>
          <Icon name={activeHiddenEntry === undefined ? 'more' : activeHiddenEntry.icon} />
        </button>
        {menuOpen ? (
          <div className="da-pop da-menu-pop" role="menu" aria-label={moreLabel}>
            {isTiny && hiddenTools.length > 0 ? (
              <>
                <div className="da-menu-label">{t('moreTools')}</div>
                {hiddenTools.map(entry => (
                  <button key={entry.tool} type="button" role="menuitem"
                    className={`da-menu-item${tool === entry.tool ? ' da-on' : ''}`}
                    aria-label={t(entry.label)} onClick={() => { pickTool(entry.tool) }}>
                    <Icon name={entry.icon} /><span>{t(entry.label)}</span><span className="da-kbd-hint">{entry.key}</span>
                  </button>
                ))}
                <div className="da-menu-sep" />
              </>
            ) : null}
            {isTiny ? (
              <>
                <button type="button" role="menuitem" className="da-menu-item" aria-label={t('undo')}
                  disabled={past.length === 0} onClick={() => { setMenuOpen(false); undo() }}>
                  <Icon name="undo" /><span>{t('undo')}</span><span className="da-kbd-hint">⌘Z</span>
                </button>
                <button type="button" role="menuitem" className="da-menu-item" aria-label={t('redo')}
                  disabled={future.length === 0} onClick={() => { setMenuOpen(false); redo() }}>
                  <Icon name="redo" /><span>{t('redo')}</span><span className="da-kbd-hint">⇧⌘Z</span>
                </button>
                <div className="da-menu-sep" />
              </>
            ) : null}
            <button type="button" role="menuitem" className="da-menu-item" aria-label={t('shortcuts')}
              onClick={() => { setMenuOpen(false); setShortcutsOpen(true) }}>
              <Icon name="keyboard" /><span>{t('shortcuts')}</span><span className="da-kbd-hint">?</span>
            </button>
            <button type="button" role="menuitem" className="da-menu-item da-danger" aria-label={t('clear')}
              onClick={clearMarks}>
              <Icon name="trash" /><span>{t('clear')}</span>
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )

  const renderMarkCard = (mark: AnnotationMark, index: number): ReactNode => {
    const status = markStatus(mark)
    const intent = markIntent(mark)
    const statusLabel = t(status === 'sent' ? 'statusSent' : 'statusResolved')
    return (
      <div key={mark.id}
        className={`da-mark${selectedId === mark.id ? ' da-mark-selected' : ''}${status === 'resolved' ? ' da-mark-resolved' : ''}`}
        onMouseEnter={() => { setHoveredId(mark.id) }}
        onMouseLeave={() => { setHoveredId(current => (current === mark.id ? null : current)) }}>
        <div className="da-mark-top">
          <span className="da-mark-num" style={{ background: mark.color }}>{markNumber(mark, index)}</span>
          <span className={`da-intent da-intent-${intent}`}>{t(INTENT_LABELS[intent])}</span>
          <span className="da-mark-sum">
            {markKindLabel(mark)}
            {mark.anchor === undefined ? '' : ` → ${anchorHeadline(mark.anchor, messageLocale)}`}
          </span>
          {status === 'open' ? null : (
            <span className="da-chip-status" title={statusLabel} aria-label={statusLabel}>
              <Icon name={status === 'sent' ? 'check' : 'checkCircle'} />
              <span className="da-chip-label">{statusLabel}</span>
            </span>
          )}
          {status === 'sent' ? (
            <button type="button" className="da-mark-act" aria-label={t('resolveAction')} title={t('resolveAction')}
              onClick={() => { resolveMark(mark.id) }}>
              <Icon name="checkCircle" />
            </button>
          ) : null}
          {status === 'resolved' ? (
            <button type="button" className="da-mark-act" aria-label={t('unresolveAction')} title={t('unresolveAction')}
              onClick={() => { unresolveMark(mark.id) }}>
              <Icon name="rotate" />
            </button>
          ) : null}
          <button type="button" className="da-mark-del" aria-label={t('delete')} title={t('delete')}
            onClick={() => { removeMark(mark.id) }}>
            <Icon name="trash" />
          </button>
        </div>
        <button type="button" className="da-mark-text" onClick={() => { setSelectedId(mark.id) }}>
          {mark.text !== undefined && mark.text.trim() !== '' ? mark.text.trim() : t('emptyText')}
        </button>
        {mark.anchor === undefined ? null : (
          <div className="da-mark-anchor">
            <Icon name="pin" /><span>{anchorDetail(mark.anchor, messageLocale)}</span>
          </div>
        )}
      </div>
    )
  }

  const renderTray = (): ReactNode => {
    if (mode !== 'annotate') return null
    const openItems = marks.map((mark, index) => ({ mark, index })).filter(item => markStatus(item.mark) !== 'resolved')
    const resolvedItems = marks.map((mark, index) => ({ mark, index })).filter(item => markStatus(item.mark) === 'resolved')
    const unsentCount = openItems.filter(item => markStatus(item.mark) !== 'sent').length
    const sendLabel = openItems.length === 0 || unsentCount > 0
      ? t('sendCount', { count: openItems.length })
      : t('resendCount', { count: openItems.length })
    return (
      <div className={`da-tray${trayOpen ? '' : ' da-tray-collapsed'}`}>
        <button type="button" className="da-tray-toggle" aria-expanded={trayOpen}
          onClick={() => { setTrayOpen(open => !open) }}>
          <Icon name="panel" />
          <span className="da-tray-title">{t('marks')}</span>
          <span className="da-count">{openItems.length}</span>
          <span className="da-grow" />
          <Icon name={trayOpen ? 'chevronDown' : 'chevronUp'} />
        </button>
        {trayOpen ? (
          <>
            <div className="da-goal">
              <Icon name="target" />
              <label htmlFor="da-goal-input">{t('summary')}</label>
              <input id="da-goal-input" className="da-goal-input" value={summary}
                placeholder={t('summaryPlaceholder')} onChange={(event) => { writeSummary(event.target.value) }} />
            </div>
            <div className="da-marks">
              {marks.length === 0 ? <div className="da-hint">{t('noMarks')}</div> : openItems.map(item => renderMarkCard(item.mark, item.index))}
              {resolvedItems.length === 0 ? null : (
                <div className="da-resolved-group">
                  <button type="button" className="da-resolved-toggle" aria-expanded={resolvedOpen}
                    onClick={() => { setResolvedOpen(open => !open) }}>
                    <Icon name={resolvedOpen ? 'chevronDown' : 'chevronUp'} />
                    <span>{`${t('statusResolved')} (${resolvedItems.length})`}</span>
                  </button>
                  {resolvedOpen ? resolvedItems.map(item => renderMarkCard(item.mark, item.index)) : null}
                </div>
              )}
            </div>
            {isPage ? null : (
              <div className="da-tray-foot">
                <button type="button" className="da-foot-btn" aria-label={t('copyMessage')} title={t('copyMessage')}
                  onClick={copyMessage}>
                  <Icon name="copy" /><span className="da-foot-label">{t('copyMessage')}</span>
                </button>
                <button type="button" className="da-foot-btn" aria-label={t('save')} title={t('save')}
                  disabled={busy !== null} onClick={() => { void run(false) }}>
                  <Icon name="save" /><span className="da-foot-label">{t('save')}</span>
                </button>
                {hasDiagnostics ? (
                  <button type="button"
                    className={`da-foot-btn da-diag-btn${includeDiagnostics ? ' da-on' : ''}`}
                    aria-pressed={includeDiagnostics} aria-label={t('diagnosticsToggle')} title={t('diagnosticsToggle')}
                    onClick={() => { setIncludeDiagnostics(on => !on) }}>
                    <Icon name="diagnose" /><span className="da-foot-label">{t('diagnostics')}</span>
                  </button>
                ) : null}
                <span className="da-grow" />
                <button type="button" className="da-primary-btn" aria-label={t('saveAndSend')}
                  disabled={busy !== null || openItems.length === 0} onClick={() => { void run(true) }}>
                  <Icon name="send" /><span>{sendLabel}</span>
                </button>
              </div>
            )}
          </>
        ) : null}
      </div>
    )
  }

  const renderComposer = (): ReactNode => {
    if (mode !== 'annotate' || selected === null) return null
    return (
      <div className="da-composer" role="dialog" aria-label={t('note')}
        style={{ left: placement.left, top: placement.top, width: placement.width }}>
        <div className="da-composer-head">
          <span className="da-mark-num" style={{ background: selected.color }}>{selectedNumber}</span>
          <span className="da-composer-kind">{markKindLabel(selected)}</span>
          {selected.anchor === undefined ? null : (
            <span className="da-composer-anchor">
              <Icon name="pin" /><span>{anchorHeadline(selected.anchor, messageLocale)}</span>
            </span>
          )}
          <button type="button" className="da-icon-btn" aria-label={t('close')} title={t('close')}
            onClick={() => { setSelectedId(null) }}>
            <Icon name="x" />
          </button>
        </div>
        <div className="da-intent-seg" role="group" aria-label={t('intentType')}>
          {MARK_INTENTS.map(intent => (
            <button key={intent} type="button"
              className={`da-intent-btn da-intent-${intent}${markIntent(selected) === intent ? ' da-on' : ''}`}
              aria-pressed={markIntent(selected) === intent} aria-label={t(INTENT_LABELS[intent])}
              title={t(INTENT_LABELS[intent])}
              onClick={() => { setMarkIntent(selected.id, intent) }}>
              {t(INTENT_LABELS[intent])}
            </button>
          ))}
        </div>
        <textarea ref={composerTextRef} className="da-composer-text" value={selected.text ?? ''}
          placeholder={t('notePlaceholder')}
          onChange={(event) => { setMarkText(selected.id, event.target.value) }}
          onKeyDown={(event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              setSelectedId(null)
            } else if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              setSelectedId(null)
            }
          }} />
        <div className="da-composer-foot">
          <button type="button" className="da-foot-btn da-danger" aria-label={t('delete')} title={t('delete')}
            onClick={() => { removeMark(selected.id) }}>
            <Icon name="trash" /><span className="da-foot-label">{t('delete')}</span>
          </button>
          <span className="da-grow" />
          <span className="da-composer-hint">⏎ {t('noteDone')}</span>
          <button type="button" className="da-primary-btn" onClick={() => { setSelectedId(null) }}>
            <Icon name="check" /><span>{t('done')}</span>
          </button>
        </div>
      </div>
    )
  }

  const renderShortcuts = (): ReactNode => {
    if (!shortcutsOpen) return null
    return (
      <div className="da-modal-root">
        <div className="da-modal" role="dialog" aria-label={t('shortcuts')}>
          <div className="da-modal-head">
            <h3>{t('shortcuts')}</h3>
            <p>{t('shortcutsHint')}</p>
          </div>
          <div className="da-ks-group">{t('shortcutTools')}</div>
          {tools.map(entry => (
            <div key={entry.tool} className="da-ks-row">
              <span>{t(entry.label)}</span><kbd>{entry.key}</kbd>
            </div>
          ))}
          <div className="da-ks-group">{t('color')}</div>
          <div className="da-ks-row"><span>{t('shortcutColor')}</span><kbd>1 – 7</kbd></div>
          <div className="da-ks-row"><span>{t('shortcutWidth')}</span><kbd>[ / ]</kbd></div>
          <div className="da-ks-group">{t('shortcutEdit')}</div>
          <div className="da-ks-row"><span>{t('noteDone')}</span><kbd>Enter</kbd></div>
          <div className="da-ks-row"><span>{t('noteNewline')}</span><kbd>Shift + Enter</kbd></div>
          <div className="da-ks-row"><span>{t('shortcutCancel')}</span><kbd>Esc</kbd></div>
          <div className="da-ks-row"><span>{t('delete')}</span><kbd>Delete</kbd></div>
          <div className="da-ks-row"><span>{t('undo')}</span><kbd>⌘ Z</kbd></div>
          <div className="da-ks-row"><span>{t('redo')}</span><kbd>⇧ ⌘ Z</kbd></div>
          <div className="da-ks-group">{t('shortcutSendGroup')}</div>
          <div className="da-ks-row"><span>{t('shortcutSend')}</span><kbd>⌘ Enter</kbd></div>
          <div className="da-modal-foot">
            <button type="button" className="da-primary-btn" onClick={() => { setShortcutsOpen(false) }}>
              {t('shortcutsClose')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div ref={rootRef} className={`da-root da-tier-${tier}`}>
      {renderToolbar()}

      {hostError === null ? null : <div className="da-status" data-tone="error">{`${t('readError')}${hostError}`}</div>}
      {stale ? <div className="da-status" data-tone="error">{t(mediaType === 'text/html' ? 'htmlStale' : 'stale')}</div> : null}

      <div className="da-main">
        <div className="da-canvas" ref={canvasWrapRef}>
          <div className="da-stage" ref={attachStage} onScroll={handleScroll}>
            {multiPage ? (
              <div className="da-pages" style={{ height: layout.totalHeight }}>
                {layout.slots.map(slot => {
                  const pageSurface = pageList.find(page => page.page === slot.page) as NormalizedPage
                  const pageMarks = marks.filter(mark => (mark.page ?? 1) === pageSurface.page)
                  const pageAnchor = props.pageAnchor
                  return (
                    <div key={slot.page} className="da-page-slot" data-da-page={pageSurface.page}
                      style={{ position: 'absolute', top: slot.top, left: '50%', width: slot.width, height: slot.height, transform: 'translateX(-50%)' }}>
                      <div className="da-surface" style={{ width: slot.width, height: slot.height, margin: 0 }}>
                        <div style={{ width: pageSurface.width, height: pageSurface.height, position: 'relative', transform: `scale(${scale})`, transformOrigin: 'top left' }}>
                          {pageSurface.dataUrl === undefined ? (
                            <div className="da-page-placeholder" style={{ width: pageSurface.width, height: pageSurface.height }} />
                          ) : (
                            <img className="da-figure" src={pageSurface.dataUrl} width={pageSurface.width} height={pageSurface.height} alt="" />
                          )}
                          <Canvas
                            width={pageSurface.width}
                            height={pageSurface.height}
                            marks={pageMarks}
                            tool={mode === 'annotate' ? tool : 'select'}
                            color={autoColor ? INTENT_COLOR.fix : color}
                            markWidth={widthKey}
                            containerRef={figureHostRef}
                            anchoring={false}
                            selectedId={selectedId}
                            hoveredId={hoveredId}
                            anchorForMark={pageAnchor === undefined ? undefined : (mark) => pageAnchor(pageSurface.page, mark)}
                            onSelect={setSelectedId}
                            onAdd={(mark) => { addMark({ ...mark, page: pageSurface.page }) }}
                            onRemove={removeMark}
                            onEdit={editMark}
                          />
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
            <div className="da-surface" style={surfaceStyle}>
              <div style={{ ...figureStyle, position: 'relative' }}>
                {figure?.kind === 'svg' ? (
                  <div ref={figureHostRef} className="da-figure-host"
                    onPointerMove={(event) => {
                      if (mode !== 'annotate' || tool !== 'pick') return
                      const { clientX, clientY } = event
                      schedulePickLookup(() => hoverOf(svgAnchorAt(figureHostRef.current, size, clientX, clientY)))
                    }}
                    onPointerLeave={() => { if (mode === 'annotate' && tool === 'pick') clearPickHover() }}
                    onClick={(event) => {
                      if (mode !== 'annotate' || tool !== 'pick') return
                      const anchor = svgAnchorAt(figureHostRef.current, size, event.clientX, event.clientY)
                      if (anchor !== undefined) createAnchoredMark(anchor)
                    }}
                    dangerouslySetInnerHTML={{ __html: figure.markup }} />
                ) : figure?.kind === 'raster' ? (
                  <img
                    className="da-figure"
                    src={figure.objectUrl}
                    width={size?.width}
                    height={size?.height}
                    alt=""
                    onLoad={(event) => {
                      const image = event.currentTarget
                      setFileRasterSize({ width: image.naturalWidth, height: image.naturalHeight })
                    }}
                  />
                ) : figure?.kind === 'html' ? (
                  // Same origin, scripts off: the body may read the frame's markup and
                  // nothing inside it can run or reach anywhere. The overlay above
                  // takes every pointer event, so the document is never navigated.
                  <iframe
                    ref={frameRef}
                    className="da-html"
                    data-tool={mode === 'annotate' ? tool : 'select'}
                    title={t('htmlFrame')}
                    sandbox="allow-same-origin"
                    // The height the frame reported for its own content: until it
                    // reports one, the surface is not there to draw on.
                    style={{ width: figure.width, height: htmlHeight }}
                  />
                ) : null}
                {size === null ? null : (
                  <Canvas
                    width={size.width}
                    height={size.height}
                    marks={marks}
                    tool={mode === 'annotate' ? tool : 'select'}
                    color={autoColor ? INTENT_COLOR.fix : color}
                    markWidth={widthKey}
                    containerRef={figureHostRef}
                    anchoring={isVector}
                    anchorAtFigurePoint={figure?.kind === 'html' ? anchorAtFigurePoint : undefined}
                    selectedId={selectedId}
                    hoveredId={hoveredId}
                    pickHover={pickHover}
                    anchorForMark={props.pageAnchor === undefined ? undefined : (mark) => props.pageAnchor?.(1, mark)}
                    onSelect={setSelectedId}
                    onAdd={addMark}
                    onRemove={removeMark}
                    onEdit={editMark}
                  />
                )}
              </div>
            </div>
            )}
          </div>

          <div className="da-canvas-pill" role="group" aria-label={t('fitWidth')}>
            <button type="button" className="da-pill-btn" aria-label={t('zoomOut')} title={t('zoomOut')}
              onClick={() => { stepZoom(1 / 1.25) }}><Icon name="minus" /></button>
            <button type="button" className="da-pill-pct" title={t('fitWidth')}
              onClick={() => { setZoom('fit') }}>{Math.round(scale * 100)}%</button>
            <button type="button" className="da-pill-btn" aria-label={t('zoomIn')} title={t('zoomIn')}
              onClick={() => { stepZoom(1.25) }}><Icon name="plus" /></button>
            <span className="da-vsep" />
            <button type="button" className="da-pill-btn da-z-extra" aria-label={t('fitWidth')} title={t('fitWidth')}
              onClick={() => { setZoom('fit') }}><Icon name="fit" /></button>
            <button type="button" className="da-pill-btn da-pill-txt da-z-extra" aria-label={t('actual')} title={t('actual')}
              onClick={() => { setZoom(1) }}>1:1</button>
          </div>

          {toast === null ? null : (
            <div className="da-toast" data-tone={toast.tone} role="status" title={toast.text}>
              <Icon name={toast.tone === 'error' ? 'alert' : toast.tone === 'ok' ? 'check' : 'pin'} />
              <span>{toast.text}</span>
            </div>
          )}

          {renderComposer()}
        </div>

        {renderTray()}
      </div>

      {renderShortcuts()}
      {review === null ? null : <ReviewSheet {...review} t={t} locale={messageLocale} onClose={closeReview} />}
    </div>
  )
}

/** Language namespace this body's copy registers under. */
export { NAMESPACE }
