/**
 * The annotation data model shared by the browser half (which draws it) and the
 * Node half (which persists it).
 *
 * Coordinates are surface pixels: the origin is the surface's top-left corner and
 * one unit is one pixel at the surface's intrinsic size, so a mark means the same
 * thing whatever zoom or pane width the annotator ran at. A paged document is one
 * document whose marks each name the page they were drawn on, and the page's own
 * size is the unit those coordinates are measured in.
 * @module dsh-annotator/shared/annotation
 */

/** Schema version of the sidecar document. */
export const ANNOTATION_VERSION = 1

/**
 * Schema version of the v2 sidecar document.
 *
 * v2 is written by the sibling annotator that shares a workbench with this plugin
 * (Sati). It carries the same marks and the same figure facts, but names the figure
 * `target` instead of `figure` and records that target's kind. This plugin reads v2
 * documents and keeps writing its own {@link ANNOTATION_VERSION} ones — the
 * translation lives in `src/host/store.ts`.
 */
export const ANNOTATION_VERSION_V2 = 2

/** One mark's shape kind. */
export type MarkKind = 'arrow' | 'rect' | 'ellipse' | 'pen' | 'text' | 'highlight' | 'mask'

/** Stroke/type weight class a mark may choose. */
export type MarkWidth = 'fine' | 'mid' | 'bold'

/** Every width class a stored mark may declare. */
export const MARK_WIDTHS: readonly MarkWidth[] = ['fine', 'mid', 'bold']

/** How an arrow with a third point bends through it. */
export type ArrowBend = 'poly' | 'curve'

/** Every bend style a stored arrow may declare. */
export const ARROW_BENDS: readonly ArrowBend[] = ['poly', 'curve']

/** What the reader wants done about a mark. */
export type MarkIntent = 'fix' | 'suggest' | 'question'

/** Where a mark sits in the review loop. */
export type MarkStatus = 'open' | 'sent' | 'resolved'

/** Every intent a stored mark may carry. */
export const MARK_INTENTS: readonly MarkIntent[] = ['fix', 'suggest', 'question']

/** Every status a stored mark may carry. */
export const MARK_STATUSES: readonly MarkStatus[] = ['open', 'sent', 'resolved']

/** One point in figure pixel coordinates. */
export type FigurePoint = readonly [number, number]

/** CSS hex color accepted for a mark (3, 4, 6 or 8 hex digits). */
const MARK_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/u

/**
 * Whether a value is a safe hex color for a mark.
 * @param value - candidate value from the wire or a draft.
 * @returns true when the value is a hex color string.
 */
export function isMarkColor(value: unknown): value is string {
  return typeof value === 'string' && MARK_COLOR_PATTERN.test(value)
}

/** A rectangle in figure pixels: x, y, width, height. */
export type FigureBox = readonly [number, number, number, number]

/** What kind of surface fact an anchor names. */
export type AnchorKind = 'element' | 'text'

/** Every anchor kind a stored anchor may declare. */
export const ANCHOR_KINDS: readonly AnchorKind[] = ['element', 'text']

/** Optional element diagnostics captured beside an element anchor. */
export interface AnchorDiagnostics {
  /** Class tokens on the element, in declaration order. */
  readonly classes: readonly string[]
  /** Selected computed style facts, formatted as `property: value`. */
  readonly styles: readonly string[]
  /** Ancestor chain from the root (`body` or `svg`) down to the element. */
  readonly hierarchy: readonly string[]
}

/** What the mark landed on, when the surface exposes its own elements. */
export interface MarkAnchor {
  /**
   * What the anchor names: an element of a figure/document, or text from a
   * rendered PDF text layer. Omitted by older anchors, which always named elements.
   */
  readonly kind?: AnchorKind
  /** Element name of the innermost element under the mark's tip. */
  readonly tag: string
  /** That element's `id`, when it declares one. */
  readonly id?: string
  /** That element's `<title>` text, when it declares one (Graphviz names its nodes here). */
  readonly title?: string
  /** That element's own text content, trimmed and capped. */
  readonly text?: string
  /**
   * CSS path to that element from the document body, for a mark on a rendered
   * HTML document — the one anchor a source reader can resolve directly. Each
   * segment is a `tag:nth-of-type(n)` step, or the element's `#id` where it has
   * one, so the path is exact for the document it was read from.
   */
  readonly selector?: string
  /** Bounding box of that element in figure pixels: x, y, width, height. */
  readonly bbox: FigureBox
  /** Quoted text, when the mark anchors a text selection rather than a whole element. */
  readonly quote?: string
  /** Bounding boxes of each selected line, in figure pixels, for highlighting a quote. */
  readonly rects?: readonly FigureBox[]
  /** Optional class/style/hierarchy facts, sent only when the reader opts in. */
  readonly diagnostics?: AnchorDiagnostics
}

/** One annotation the user drew. */
export interface AnnotationMark {
  /** Stable mark id, unique inside one document. */
  readonly id: string
  /** Shape kind. */
  readonly kind: MarkKind
  /** Stroke color as a CSS hex string. */
  readonly color: string
  /**
   * Shape geometry in figure pixels. An arrow carries tail then head, a `rect`
   * or `ellipse` carries two opposite corners, `pen` carries the sampled path,
   * and `text` carries its anchor point only.
   *
   * For a mark on a page of a paged document the coordinates are that page's own
   * pixels, so they stay meaningful whatever zoom or pane width the mark was
   * drawn at; {@link AnnotationMark.page} names the page they belong to.
   */
  readonly points: readonly FigurePoint[]
  /** The user's note for this mark. */
  readonly text?: string
  /** 1-based page this mark sits on, for a figure that has pages. */
  readonly page?: number
  /** Element the mark points at, when the figure exposes one. */
  readonly anchor?: MarkAnchor
  /** Stable 1-based number shown on the canvas, tray and message; old marks fall back to their order. */
  readonly no?: number
  /** What the reader wants done about this mark; defaults to `fix`. */
  readonly intent?: MarkIntent
  /** Where this mark sits in the review loop; defaults to `open`. */
  readonly status?: MarkStatus
  /** ISO timestamp of the last time the mark was sent to the session. */
  readonly sentAt?: string
  /** Weight class; omitted marks use `mid` so older documents keep their look. */
  readonly w?: MarkWidth
  /** Bend style of a three-point arrow; straight two-point arrows omit it. */
  readonly bend?: ArrowBend
  /** Whether the mark's colour follows its intent automatically. */
  readonly auto?: boolean
}

/**
 * A mark's width class, with the legacy default applied.
 * @param mark - the mark.
 * @returns its width class.
 */
export function markWidth(mark: AnnotationMark): MarkWidth {
  return mark.w ?? 'mid'
}

/** Native PDF annotation object name shown for one mark. */
export function nativeObjName(mark: Pick<AnnotationMark, 'kind' | 'bend' | 'points'>): string {
  if (mark.kind === 'arrow' && mark.bend !== undefined && mark.points.length >= 3) {
    return '/Ink（箭头外观流）'
  }
  const names: Readonly<Record<MarkKind, string>> = {
    arrow: '/Line（箭头外观流）',
    rect: '/Square',
    ellipse: '/Circle',
    pen: '/Ink',
    text: '/FreeText',
    highlight: '/Ink（高亮外观流）',
    mask: '/Square（实心填充）',
  }
  return names[mark.kind]
}

/**
 * A mark's intent, with the legacy default applied.
 * @param mark - the mark.
 * @returns its intent.
 */
export function markIntent(mark: AnnotationMark): MarkIntent {
  return mark.intent ?? 'fix'
}

/**
 * A mark's status, with the legacy default applied.
 * @param mark - the mark.
 * @returns its status.
 */
export function markStatus(mark: AnnotationMark): MarkStatus {
  return mark.status ?? 'open'
}

/**
 * A mark's stable number, falling back to its position in an older document.
 * @param mark - the mark.
 * @param index - zero-based position in the document.
 * @returns the 1-based number.
 */
export function markNumber(mark: AnnotationMark, index: number): number {
  return mark.no ?? index + 1
}

/**
 * The next stable number a newly added mark should take.
 * @param marks - the marks already in the document, in order.
 * @returns one past the highest number in use.
 */
export function nextMarkNumber(marks: readonly AnnotationMark[]): number {
  let highest = 0
  marks.forEach((mark, index) => { highest = Math.max(highest, markNumber(mark, index)) })
  return highest + 1
}

/**
 * Fill in the optional fields an older sidecar may have left out.
 * @param mark - the stored mark.
 * @param index - zero-based position in the document.
 * @returns a mark carrying explicit number, intent and status.
 */
export function withMarkDefaults(mark: AnnotationMark, index: number): AnnotationMark {
  return { ...mark, no: markNumber(mark, index), intent: markIntent(mark), status: markStatus(mark) }
}

/**
 * Normalize every mark of a document read from an older sidecar.
 * @param marks - stored marks in order.
 * @returns marks carrying explicit optional fields.
 */
export function normalizeMarks(marks: readonly AnnotationMark[]): AnnotationMark[] {
  return marks.map(withMarkDefaults)
}

/** Facts of the rendering an Office document was annotated on. */
export interface RenderedFigureFacts {
  /** Which converter produced the PDF the marks were drawn on. */
  readonly via: 'officeKit'
  /** Converter generation; a change means the rendering may differ. */
  readonly generation: string
  /** SHA-256 of the converted PDF bytes the annotations were drawn on. */
  readonly sha256: string
  /** Font families the converter could not load. */
  readonly missingFonts: readonly string[]
}

/**
 * Geometry of the annotated figure.
 *
 * A figure is either one surface or many pages, and the two carry different
 * facts: a single-surface figure measures itself in intrinsic pixels, a paged
 * document has no one size (each page does) and counts pages instead. The
 * validation in `src/host/store.ts` holds the two apart, so a reader never has
 * to guess which kind it holds.
 */
export interface AnnotatedFigure {
  /** The `dsh-resource://file/…` address the annotator opened. */
  readonly address: string
  /** Absolute path on the Host. */
  readonly path: string
  /** Media type of the figure file. */
  readonly mediaType: string
  /** Intrinsic width in pixels, for a single-surface figure. */
  readonly width?: number
  /** Intrinsic height in pixels, for a single-surface figure. */
  readonly height?: number
  /** Content hash of the figure at annotation time, used to detect a redraw. */
  readonly sha256: string
  /** Pages in the paged document these marks belong to. */
  readonly pageCount?: number
  /** Converter facts when the annotated document is an Office file rendered to PDF. */
  readonly rendered?: RenderedFigureFacts
}

/**
 * Suffix naming one page's files inside a paged document's name.
 * @param page - 1-based page, or undefined for a single-surface figure.
 * @returns the suffix, empty when the figure has no pages.
 */
export function pageFileSuffix(page: number | undefined): string {
  return page === undefined ? '' : `.p${page}`
}

/**
 * Describe how many pages a paged figure has.
 * @param figure - the annotated figure.
 * @param locale - language of the surrounding message.
 * @returns the scope in words, or an empty string for a single-surface figure.
 */
export function describeFigureScope(figure: AnnotatedFigure, locale: SummaryLocale): string {
  if (figure.pageCount === undefined) return ''
  return locale === 'zh' ? `共 ${figure.pageCount} 页` : `${figure.pageCount} pages`
}

/**
 * List the pages that carry at least one mark.
 * @param document - the annotation document.
 * @returns 1-based page numbers, ascending; empty for a single-surface figure.
 */
export function annotatedPages(document: AnnotationDocument): number[] {
  const pages = new Set<number>()
  for (const mark of document.marks) {
    if (mark.page !== undefined) pages.add(mark.page)
  }
  return [...pages].sort((left, right) => left - right)
}

/** The sidecar document persisted beside one figure. */
export interface AnnotationDocument {
  /** Schema version. */
  readonly version: typeof ANNOTATION_VERSION
  /** The figure these marks belong to. */
  readonly figure: AnnotatedFigure
  /** ISO timestamp of the first save. */
  readonly createdAt: string
  /** ISO timestamp of this save. */
  readonly updatedAt: string
  /** Marks in draw order. */
  readonly marks: readonly AnnotationMark[]
  /** The user's own one-paragraph summary, when they wrote one. */
  readonly summary?: string
}

/** Language used when rendering the model-facing summary lines. */
export type SummaryLocale = 'zh' | 'en'

/** Round one figure coordinate for model-facing text. */
function round(value: number): number {
  return Math.round(value)
}

/** Describe one mark's shape in words, for the model-facing summary. */
export function describeShape(mark: AnnotationMark, locale: SummaryLocale): string {
  const [first, second] = mark.points
  const zh = locale === 'zh'
  switch (mark.kind) {
    case 'arrow': {
      const last = mark.points[mark.points.length - 1]
      const middle = mark.points[1]
      if (mark.bend !== undefined && first !== undefined && last !== undefined && middle !== undefined && mark.points.length >= 3) {
        const suffix = zh
          ? (mark.bend === 'curve' ? '（曲线）' : '（折线）')
          : (mark.bend === 'curve' ? ' (curve)' : ' (polyline)')
        return `${zh ? '箭头' : 'arrow'} (${round(first[0])},${round(first[1])}) → (${round(middle[0])},${round(middle[1])}) → (${round(last[0])},${round(last[1])})${suffix}`
      }
      return first !== undefined && second !== undefined
        ? (zh ? `箭头 (${round(first[0])},${round(first[1])}) → (${round(second[0])},${round(second[1])})`
          : `arrow (${round(first[0])},${round(first[1])}) → (${round(second[0])},${round(second[1])})`)
        : (zh ? '箭头' : 'arrow')
    }
    case 'rect':
      return first !== undefined && second !== undefined
        ? (zh ? `矩形 (${round(first[0])},${round(first[1])})-(${round(second[0])},${round(second[1])})`
          : `rectangle (${round(first[0])},${round(first[1])})-(${round(second[0])},${round(second[1])})`)
        : (zh ? '矩形' : 'rectangle')
    case 'ellipse':
      return first !== undefined && second !== undefined
        ? (zh ? `椭圆 (${round(first[0])},${round(first[1])})-(${round(second[0])},${round(second[1])})`
          : `ellipse (${round(first[0])},${round(first[1])})-(${round(second[0])},${round(second[1])})`)
        : (zh ? '椭圆' : 'ellipse')
    case 'pen':
      return zh ? `手绘线（${mark.points.length} 点）` : `freehand stroke (${mark.points.length} points)`
    case 'text':
      return first !== undefined
        ? (zh ? `文字 位于 (${round(first[0])},${round(first[1])})` : `text at (${round(first[0])},${round(first[1])})`)
        : (zh ? '文字' : 'text')
    case 'highlight':
      return zh ? `高亮（${mark.points.length} 点）` : `highlight (${mark.points.length} points)`
    case 'mask':
      return first !== undefined && second !== undefined
        ? (zh ? `遮挡 (${round(first[0])},${round(first[1])})-(${round(second[0])},${round(second[1])})`
          : `mask (${round(first[0])},${round(first[1])})-(${round(second[0])},${round(second[1])})`)
        : (zh ? '遮挡' : 'mask')
  }
}

/**
 * Split what a mark points at into readable anchor facts, most specific first.
 *
 * The first fact is what a heading or a card calls the element; joining every
 * fact is the full locator line the model reads. An anchor that knows nothing
 * but its tag still names that tag rather than reading as empty.
 * @param anchor - the element the mark landed on.
 * @param locale - language of the surrounding message.
 * @returns one or more facts; never empty.
 */
export function describeAnchorParts(anchor: MarkAnchor, locale: SummaryLocale): readonly [string, ...string[]] {
  const zh = locale === 'zh'
  const parts: string[] = []
  if (anchor.quote !== undefined && anchor.quote !== '') parts.push(zh ? `引文「${anchor.quote}」` : `quote "${anchor.quote}"`)
  if (anchor.title !== undefined && anchor.title !== '') parts.push(zh ? `元素标题「${anchor.title}」` : `element title "${anchor.title}"`)
  if (anchor.text !== undefined && anchor.text !== '') parts.push(zh ? `元素文字「${anchor.text}」` : `element text "${anchor.text}"`)
  if (anchor.id !== undefined && anchor.id !== '') parts.push(`id=${anchor.id}`)
  if (anchor.selector !== undefined && anchor.selector !== '') parts.push(zh ? `选择器 ${anchor.selector}` : `selector ${anchor.selector}`)
  if (parts.length === 0) parts.push(`<${anchor.tag}>`)
  return parts as [string, ...string[]]
}

/**
 * The short name a heading or a tray card uses for an anchor.
 * @param anchor - the element the mark landed on.
 * @param locale - language of the surrounding message.
 * @returns the first anchor fact.
 */
export function anchorHeadline(anchor: MarkAnchor, locale: SummaryLocale): string {
  return describeAnchorParts(anchor, locale)[0]
}

/**
 * The full locator line for an anchor, with every fact it knows.
 * @param anchor - the element the mark landed on.
 * @param locale - language of the surrounding message.
 * @returns the facts joined for reading.
 */
export function anchorDetail(anchor: MarkAnchor, locale: SummaryLocale): string {
  return describeAnchorParts(anchor, locale).join(' · ')
}

/**
 * Render one anchor's optional diagnostics as one concise line fragment.
 * @param anchor - the element the mark landed on.
 * @param locale - language of the surrounding message.
 * @returns the formatted diagnostics, or undefined when there is nothing to say.
 */
export function describeDiagnostics(anchor: MarkAnchor, locale: SummaryLocale): string | undefined {
  const diagnostics = anchor.diagnostics
  if (diagnostics === undefined) return undefined
  const zh = locale === 'zh'
  const parts: string[] = []
  if (diagnostics.classes.length > 0) {
    parts.push(zh ? `类 ${diagnostics.classes.join(' ')}` : `classes ${diagnostics.classes.join(' ')}`)
  }
  if (diagnostics.styles.length > 0) {
    parts.push(zh ? `样式 ${diagnostics.styles.join('; ')}` : `styles ${diagnostics.styles.join('; ')}`)
  }
  if (diagnostics.hierarchy.length > 0) {
    parts.push(zh ? `层级 ${diagnostics.hierarchy.join(' > ')}` : `hierarchy ${diagnostics.hierarchy.join(' > ')}`)
  }
  return parts.length === 0 ? undefined : parts.join(' · ')
}

/**
 * Name one intent the way the model-facing message spells it.
 * @param intent - the mark's intent.
 * @param locale - language of the surrounding message.
 * @returns the short intent label.
 */
export function describeIntent(intent: MarkIntent, locale: SummaryLocale): string {
  if (locale === 'zh') return intent === 'fix' ? '修改' : intent === 'suggest' ? '建议' : '疑问'
  return intent
}

/**
 * Render one mark's number as a circled glyph, falling back to plain digits past ten.
 * @param number - one-based mark number.
 * @returns the marker shown in messages and edit toasts.
 */
export function markMarker(number: number): string {
  return ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'][number - 1] ?? `${number}.`
}

/**
 * Render one mark as a numbered block the model reads: a heading with its
 * shape and target, an anchor line when it landed on an element, and the note.
 * @param mark - the mark to describe.
 * @param index - zero-based position in the document, rendered as a circled number.
 * @param locale - language of the surrounding message.
 * @returns the mark's lines, without a trailing newline.
 */
export function describeMark(mark: AnnotationMark, index: number, locale: SummaryLocale, includeDiagnostics = false): string {
  const zh = locale === 'zh'
  const number = markNumber(mark, index)
  const marker = markMarker(number)
  // A mark that names a page carries it, so one numbered list can span the pages
  // of a document without its coordinates becoming ambiguous.
  const page = mark.page === undefined ? '' : (zh ? `第 ${mark.page} 页 ` : `page ${mark.page} `)
  const anchor = mark.anchor
  const target = anchor === undefined ? '' : ` → ${anchorHeadline(anchor, locale)}`
  const lines = [`${marker} [${describeIntent(markIntent(mark), locale)}] ${page}${describeShape(mark, locale)}${target}`]
  if (anchor !== undefined) lines.push(zh ? `- 锚定：${anchorDetail(anchor, locale)}` : `- anchor: ${anchorDetail(anchor, locale)}`)
  const diagnostics = includeDiagnostics && anchor !== undefined ? describeDiagnostics(anchor, locale) : undefined
  if (diagnostics !== undefined) lines.push(zh ? `- 诊断：${diagnostics}` : `- diagnostics: ${diagnostics}`)
  const note = mark.text !== undefined && mark.text.trim() !== ''
    ? (zh ? `- 说明：${mark.text.trim()}` : `- note: ${mark.text.trim()}`)
    : (zh ? '- 说明：（未写说明）' : '- note: (no note)')
  lines.push(note)
  return lines.join('\n')
}

/**
 * Render every mark as the numbered list carried into the Session.
 * @param document - the saved annotation document.
 * @param locale - language of the surrounding message.
 * @returns one line per mark.
 */
export function describeMarks(document: AnnotationDocument, locale: SummaryLocale, includeDiagnostics = false): string[] {
  return document.marks
    .map((mark, index) => ({ mark, index }))
    .filter(entry => markStatus(entry.mark) !== 'resolved')
    .map(entry => describeMark(entry.mark, entry.index, locale, includeDiagnostics))
}

/**
 * Render the unresolved marks as the same numbered blocks used in a session message.
 * @param marks - marks in document order.
 * @param locale - language of the copied text.
 * @returns the blocks joined by a blank line.
 */
export function describeMarkList(marks: readonly AnnotationMark[], locale: SummaryLocale, includeDiagnostics = false): string {
  return marks
    .map((mark, index) => ({ mark, index }))
    .filter(entry => markStatus(entry.mark) !== 'resolved')
    .map(entry => describeMark(entry.mark, entry.index, locale, includeDiagnostics))
    .join('\n\n')
}
