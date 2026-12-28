/**
 * Drawing one mark as SVG primitives.
 *
 * The live overlay (React) and the exported review image (a string built for
 * rasterization) both render through these helpers, so what the user sees and
 * what the agent receives cannot drift.
 * @module dsh-annotator/client/render
 */

import type { AnnotationMark, ArrowBend, FigureBox, FigurePoint, MarkKind, MarkWidth } from '../shared/annotation'

/** Stroke, font and highlight sizes for one width class, in figure pixels. */
export interface MarkWidthSpec {
  /** Stroke width of line-like marks. */
  readonly stroke: number
  /** Font size of text marks. */
  readonly text: number
  /** Stroke width of highlight marks. */
  readonly hl: number
}

/** The three width classes. */
export const WIDTHS: Readonly<Record<MarkWidth, MarkWidthSpec>> = {
  fine: { stroke: 2, text: 13, hl: 10 },
  mid: { stroke: 3, text: 16, hl: 14 },
  bold: { stroke: 4, text: 20, hl: 18 },
}

/** Fill of a visual mask mark. */
export const MASK_FILL = '#0f141b'

/** Opacity of a highlight mark. */
export const HIGHLIGHT_OPACITY = 0.32

/** Half-angle of the arrow head, in radians. */
const ARROW_SPREAD = 0.5

/** Distance from the arrow tip to the middle of the head, in figure pixels. */
const ARROW_HEAD_BASE = 8.5

/** Head growth per unit of stroke width. */
const ARROW_HEAD_SCALE = 1.7

/**
 * Font stack used on the canvas and in the exported image. It carries no quotes:
 * the stack is interpolated into an SVG attribute, where a quote would end the
 * value and make the whole review image undecodable.
 */
export const MARK_FONT_STACK = 'system-ui, -apple-system, PingFang SC, Microsoft YaHei, sans-serif'

/**
 * Width class sizes for one mark, with the legacy default applied.
 * @param mark - the mark.
 * @returns its width spec.
 */
export function widthOf(mark: Pick<AnnotationMark, 'w'>): MarkWidthSpec {
  return WIDTHS[mark.w ?? 'mid']
}

/**
 * Normalize two opposite corners into a top-left origin and positive extents.
 * @param first - one corner.
 * @param second - the opposite corner.
 * @returns the normalized box.
 */
export function rectBox(first: FigurePoint, second: FigurePoint): FigureBox {
  return [
    Math.min(first[0], second[0]),
    Math.min(first[1], second[1]),
    Math.abs(second[0] - first[0]),
    Math.abs(second[1] - first[1]),
  ]
}

/**
 * Quadratic control point that makes the curve pass through the middle point.
 * @param p0 - start point.
 * @param mid - point the curve bends through.
 * @param p1 - end point.
 * @returns the control point.
 */
export function curveControl(p0: FigurePoint, mid: FigurePoint, p1: FigurePoint): FigurePoint {
  return [2 * mid[0] - (p0[0] + p1[0]) / 2, 2 * mid[1] - (p0[1] + p1[1]) / 2]
}

/** Round a coordinate for compact path data. */
function n(value: number): string {
  return (Math.round(value * 10) / 10).toString()
}

/**
 * SVG path data for one arrow: shaft plus the two head barbs.
 * @param points - tail, optional bend point, tip.
 * @param bend - bend style; absent draws a straight two-point arrow.
 * @param stroke - stroke width the head scales with.
 * @returns shaft and head path data, or undefined when the points cannot form an arrow.
 */
export function arrowGeometry(
  points: readonly FigurePoint[],
  bend: ArrowBend | undefined,
  stroke: number,
): { readonly shaft: string; readonly head: string } | undefined {
  const p0 = points[0]
  if (p0 === undefined || points.length < 2) return undefined
  const p1 = points[points.length - 1] as FigurePoint
  let shaft: string
  let direction: FigurePoint
  if (bend !== undefined && points.length >= 3) {
    const middle = points[1] as FigurePoint
    if (bend === 'curve') {
      const control = curveControl(p0, middle, p1)
      shaft = `M ${n(p0[0])} ${n(p0[1])} Q ${n(control[0])} ${n(control[1])} ${n(p1[0])} ${n(p1[1])}`
      direction = [p1[0] - control[0], p1[1] - control[1]]
    } else {
      shaft = `M ${n(p0[0])} ${n(p0[1])} L ${n(middle[0])} ${n(middle[1])} L ${n(p1[0])} ${n(p1[1])}`
      direction = [p1[0] - middle[0], p1[1] - middle[1]]
    }
  } else {
    shaft = `M ${n(p0[0])} ${n(p0[1])} L ${n(p1[0])} ${n(p1[1])}`
    direction = [p1[0] - p0[0], p1[1] - p0[1]]
  }
  const dx = direction[0] === 0 && direction[1] === 0 ? 1 : direction[0]
  const dy = direction[0] === 0 && direction[1] === 0 ? 0 : direction[1]
  const angle = Math.atan2(dy, dx)
  const length = ARROW_HEAD_BASE + stroke * ARROW_HEAD_SCALE
  const left = angle + Math.PI - ARROW_SPREAD
  const right = angle + Math.PI + ARROW_SPREAD
  const head = `M ${n(p1[0])} ${n(p1[1])} L ${n(p1[0] + length * Math.cos(left))} ${n(p1[1] + length * Math.sin(left))}`
    + ` M ${n(p1[0])} ${n(p1[1])} L ${n(p1[0] + length * Math.cos(right))} ${n(p1[1] + length * Math.sin(right))}`
  return { shaft, head }
}

/** SVG path data along a polyline through every point. */
function polyline(points: readonly FigurePoint[]): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${n(point[0])} ${n(point[1])}`).join(' ')
}

/**
 * SVG path data for one mark's stroke.
 * @param mark - the mark to render.
 * @returns path data, or undefined for a text mark (which draws as text) or
 *   when the mark lacks the points its kind needs.
 */
export function markPathData(mark: AnnotationMark): string | undefined {
  const [first, second] = mark.points
  if (first === undefined) return undefined
  switch (mark.kind) {
    case 'arrow': {
      const geometry = arrowGeometry(mark.points, mark.bend, widthOf(mark).stroke)
      return geometry === undefined ? undefined : `${geometry.shaft} ${geometry.head}`
    }
    case 'rect':
    case 'mask': {
      if (second === undefined) return undefined
      const [x, y, w, h] = rectBox(first, second)
      return `M ${n(x)} ${n(y)} H ${n(x + w)} V ${n(y + h)} H ${n(x)} Z`
    }
    case 'ellipse': {
      if (second === undefined) return undefined
      const [x, y, width, height] = rectBox(first, second)
      const rx = width / 2
      const ry = height / 2
      const cx = x + rx
      const cy = y + ry
      if (rx === 0 || ry === 0) return `M ${n(x)} ${n(y)} L ${n(x + width)} ${n(y + height)}`
      return `M ${n(cx - rx)} ${n(cy)} a ${n(rx)} ${n(ry)} 0 1 0 ${n(rx * 2)} 0 a ${n(rx)} ${n(ry)} 0 1 0 ${n(-rx * 2)} 0`
    }
    case 'pen':
    case 'highlight':
      return polyline(mark.points)
    case 'text':
      return undefined
  }
}

/** Where a text mark draws and what it says. */
export interface TextMarkBox {
  /** Anchor point in figure pixels. */
  readonly x: number
  readonly y: number
  /** Text as drawn (empty when the user wrote only a note). */
  readonly text: string
  /** Approximate box width, used for the legibility plate. */
  readonly width: number
  /** Box height, used for the legibility plate. */
  readonly height: number
}

/**
 * Resolve a text mark's drawn box.
 * @param mark - the text mark (falls back to the note when it holds no label).
 * @returns the box, or undefined when the mark carries neither label nor note.
 */
export function textMarkBox(mark: AnnotationMark): TextMarkBox | undefined {
  const anchor = mark.points[0]
  if (anchor === undefined) return undefined
  const text = (mark.text ?? '').trim()
  if (text === '') return undefined
  const size = widthOf(mark).text
  const longest = text.split('\n').reduce((widest, line) => Math.max(widest, line.length), 0)
  return {
    x: anchor[0],
    y: anchor[1],
    text,
    width: longest * size * 0.62 + 8,
    height: size * 1.35,
  }
}

/** Whether a mark draws as a stroke (so the overlay can size its hit area). */
export function isStrokeKind(kind: MarkKind): boolean {
  return kind === 'arrow' || kind === 'rect' || kind === 'ellipse' || kind === 'pen' || kind === 'highlight'
}
