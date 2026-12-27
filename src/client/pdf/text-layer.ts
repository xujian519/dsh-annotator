/**
 * PDF text-layer geometry and the text anchors drawn marks carry.
 *
 * PDF.js reports text items in PDF user space. Converting them once to the same
 * top-left page units marks use lets both the canvas export and the message treat
 * a mark's quoted text and its word boxes as ordinary figure geometry.
 * @module dsh-annotator/client/pdf/text-layer
 */
import type { AnnotationMark, FigureBox, FigurePoint, MarkAnchor } from '../../shared/annotation'

/** One text-layer span with its box in page units. */
export interface PdfTextSpan {
  /** The span's text, whitespace trimmed. */
  readonly text: string
  /** Bounding box in page units: x, y, width, height from the page's top-left. */
  readonly rect: FigureBox
}

/** The PDF.js text-item fields this module reads. */
export interface PdfTextItemLike {
  /** Raw text of the item. */
  readonly str: string
  /** PDF text matrix `[a b c d e f]` in user space. */
  readonly transform: readonly number[]
  /** Text width in viewport units at scale 1. */
  readonly width: number
  /** Font resource name, used to find its ascent and descent. */
  readonly fontName?: string | undefined
}

/** PDF.js text styles, keyed by resource name. */
export type PdfTextStyles = Readonly<Record<string, { readonly ascent?: number; readonly descent?: number } | undefined>>

/** Longest quote one PDF text anchor carries. */
export const PDF_QUOTE_CHARS = 200

/** Most word boxes one PDF text anchor carries. */
export const PDF_QUOTE_RECTS = 12

/** Vertical fraction of a font above its baseline when a style declares none. */
const DEFAULT_ASCENT = 0.75

/** Vertical fraction below the baseline when a style declares none (negative). */
const DEFAULT_DESCENT = -0.25

/** How far from a text box's edge a point still counts as hitting it, in page units. */
const HIT_TOLERANCE = 4

/** Read a matrix entry without an unreachable bounds guard. */
function at(values: readonly number[], index: number): number {
  return values[index] as number
}

/** Multiply two affine matrices and return the six-number result. */
function multiply(
  outer: readonly number[],
  inner: readonly number[],
): readonly [number, number, number, number, number, number] {
  return [
    at(outer, 0) * at(inner, 0) + at(outer, 2) * at(inner, 1),
    at(outer, 1) * at(inner, 0) + at(outer, 3) * at(inner, 1),
    at(outer, 0) * at(inner, 2) + at(outer, 2) * at(inner, 3),
    at(outer, 1) * at(inner, 2) + at(outer, 3) * at(inner, 3),
    at(outer, 0) * at(inner, 4) + at(outer, 2) * at(inner, 5) + at(outer, 4),
    at(outer, 1) * at(inner, 4) + at(outer, 3) * at(inner, 5) + at(outer, 5),
  ]
}

/**
 * Turn PDF.js text items into page-unit boxes.
 * @param items - text items reported by PDF.js for one page.
 * @param viewportTransform - the page's viewport transform at scale 1.
 * @param styles - the page's text styles, for ascent/descent.
 * @returns non-empty spans in content order.
 */
export function spansFromText(
  items: readonly PdfTextItemLike[],
  viewportTransform: readonly number[],
  styles: PdfTextStyles = {},
): PdfTextSpan[] {
  const spans: PdfTextSpan[] = []
  for (const item of items) {
    const text = item.str.trim()
    if (text === '' || item.width <= 0) continue
    const matrix = multiply(viewportTransform, item.transform)
    const widthScale = Math.hypot(matrix[0], matrix[1])
    const heightScale = Math.hypot(matrix[2], matrix[3])
    // A degenerate text matrix names no rectangle a pointer could hit.
    if (widthScale === 0 || heightScale === 0) continue
    const style = styles[item.fontName ?? '']
    const ascent = style?.ascent ?? DEFAULT_ASCENT
    const descent = style?.descent ?? DEFAULT_DESCENT
    const unitX = [matrix[0] / widthScale, matrix[1] / widthScale]
    const unitUp = [matrix[2] / heightScale, matrix[3] / heightScale]
    const topX = matrix[4] + at(unitUp, 0) * ascent * heightScale
    const topY = matrix[5] + at(unitUp, 1) * ascent * heightScale
    const bottomX = matrix[4] + at(unitUp, 0) * descent * heightScale
    const bottomY = matrix[5] + at(unitUp, 1) * descent * heightScale
    const corners: readonly FigurePoint[] = [
      [topX, topY],
      [topX + at(unitX, 0) * item.width, topY + at(unitX, 1) * item.width],
      [bottomX, bottomY],
      [bottomX + at(unitX, 0) * item.width, bottomY + at(unitX, 1) * item.width],
    ]
    let minX = Number.POSITIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY
    for (const point of corners) {
      minX = Math.min(minX, point[0])
      minY = Math.min(minY, point[1])
      maxX = Math.max(maxX, point[0])
      maxY = Math.max(maxY, point[1])
    }
    spans.push({ text, rect: [minX, minY, maxX - minX, maxY - minY] })
  }
  return spans
}

/** The bounding box of every recorded point, or undefined when there are none. */
function boundsOf(points: readonly FigurePoint[]): FigureBox | undefined {
  const first = points[0]
  if (first === undefined) return undefined
  let minX = first[0]
  let minY = first[1]
  let maxX = first[0]
  let maxY = first[1]
  for (const point of points) {
    minX = Math.min(minX, point[0])
    minY = Math.min(minY, point[1])
    maxX = Math.max(maxX, point[0])
    maxY = Math.max(maxY, point[1])
  }
  return [minX, minY, maxX - minX, maxY - minY]
}

/** Whether a point sits inside a box, allowing a small pointer tolerance. */
function containsPoint(rect: FigureBox, point: FigurePoint): boolean {
  const insideX = point[0] >= rect[0] - HIT_TOLERANCE && point[0] <= rect[0] + rect[2] + HIT_TOLERANCE
  const insideY = point[1] >= rect[1] - HIT_TOLERANCE && point[1] <= rect[1] + rect[3] + HIT_TOLERANCE
  return insideX && insideY
}

/** Whether two boxes overlap with positive area. */
function intersects(left: FigureBox, right: FigureBox): boolean {
  const overlapX = Math.min(left[0] + left[2], right[0] + right[2]) - Math.max(left[0], right[0])
  const overlapY = Math.min(left[1] + left[3], right[1] + right[3]) - Math.max(left[1], right[1])
  return overlapX > 0 && overlapY > 0
}

/**
 * The text-layer anchor a finished mark carries.
 *
 * A box- or ellipse-shaped mark covers every word it overlaps; an arrow, pen or
 * text mark points at the word under its last point. Marks off the text return
 * undefined rather than a misleading anchor.
 * @param mark - the finished mark, in page units.
 * @param spans - the page's text spans.
 * @returns the text anchor, or undefined when the mark touches no text.
 */
export function textAnchorForMark(mark: AnnotationMark, spans: readonly PdfTextSpan[]): MarkAnchor | undefined {
  const bounds = boundsOf(mark.points)
  if (bounds === undefined) return undefined
  let chosen: readonly PdfTextSpan[]
  if (mark.kind === 'rect' || mark.kind === 'ellipse') {
    chosen = spans.filter(span => intersects(bounds, span.rect))
  } else {
    const last = mark.points[mark.points.length - 1] as FigurePoint
    const hit = spans.find(span => containsPoint(span.rect, last))
    chosen = hit === undefined ? [] : [hit]
  }
  const limited = chosen.slice(0, PDF_QUOTE_RECTS)
  if (limited.length === 0) return undefined
  const quote = limited.map(span => span.text).join(' ').trim().slice(0, PDF_QUOTE_CHARS)
  if (quote === '') return undefined
  const rects = limited.map(span => span.rect)
  const first = rects[0] as FigureBox
  let minX = first[0]
  let minY = first[1]
  let maxX = first[0] + first[2]
  let maxY = first[1] + first[3]
  for (const rect of rects) {
    minX = Math.min(minX, rect[0])
    minY = Math.min(minY, rect[1])
    maxX = Math.max(maxX, rect[0] + rect[2])
    maxY = Math.max(maxY, rect[1] + rect[3])
  }
  return {
    kind: 'text',
    tag: 'text',
    bbox: [minX, minY, maxX - minX, maxY - minY],
    quote,
    rects,
  }
}
