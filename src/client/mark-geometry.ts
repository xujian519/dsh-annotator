/**
 * Where the inline note bubble sits beside a mark.
 *
 * The bubble lives in the canvas wrapper, while a mark is recorded in figure
 * pixels of a surface that may be scaled and scrolled. Keeping the arithmetic
 * here lets the component stay a renderer and lets the clamping rules be tested
 * without a browser layout.
 * @module dsh-annotator/client/mark-geometry
 */
import type { AnnotationMark, FigureBox, FigurePoint } from '../shared/annotation'

/** A rectangle in client pixels, relative to the canvas wrapper. */
export interface OverlayBox {
  /** Left edge. */
  readonly left: number
  /** Top edge. */
  readonly top: number
  /** Rendered width of the figure surface. */
  readonly width: number
  /** Rendered height of the figure surface. */
  readonly height: number
}

/** Size of the canvas wrapper the bubble must stay inside. */
export interface WrapSize {
  /** Available width. */
  readonly width: number
  /** Available height. */
  readonly height: number
}

/** Inline bubble position, in wrapper pixels. */
export interface ComposerPlacement {
  /** Left offset. */
  readonly left: number
  /** Top offset. */
  readonly top: number
  /** Bubble width. */
  readonly width: number
}

/** Estimated bubble height used when deciding above/below placement. */
export const COMPOSER_HEIGHT = 196

/** Radius of the numbered badge drawn on every mark, in figure pixels. */
export const BADGE_RADIUS = 10

/** Distance a badge centre keeps from the figure edge, in figure pixels. */
const BADGE_INSET = 12

/** Widest the inline bubble may grow. */
const COMPOSER_MAX_WIDTH = 296

/** Narrowest the inline bubble may shrink to. */
const COMPOSER_MIN_WIDTH = 200

/** Margin kept between the bubble and the wrapper edges. */
const WRAP_MARGIN = 8

/**
 * The figure point a mark's badge and note bubble anchor to.
 * @param mark - the mark in question.
 * @returns its first recorded point, or the origin when it has none.
 */
export function markAnchorPoint(mark: AnnotationMark): FigurePoint {
  return mark.points[0] ?? [0, 0]
}

/**
 * Where a numbered badge sits on one mark: its anchor point, clamped inside the figure.
 * @param mark - the mark.
 * @param width - figure width in pixels.
 * @param height - figure height in pixels.
 * @returns the badge centre in figure pixels.
 */
export function badgeCenter(mark: AnnotationMark, width: number, height: number): FigurePoint {
  const [x, y] = markAnchorPoint(mark)
  return [
    Math.min(Math.max(x, BADGE_INSET), Math.max(BADGE_INSET, width - BADGE_INSET)),
    Math.min(Math.max(y, BADGE_INSET), Math.max(BADGE_INSET, height - BADGE_INSET)),
  ]
}

/**
 * The two opposite corners of a figure box, for a rectangle-shaped mark.
 * @param box - x, y, width, height in figure pixels.
 * @returns top-left and bottom-right points.
 */
export function boxPoints(box: FigureBox): readonly [FigurePoint, FigurePoint] {
  return [[box[0], box[1]], [box[0] + box[2], box[1] + box[3]]]
}

/**
 * Place the note bubble beside one mark.
 * @param anchor - the mark's anchor point in figure pixels.
 * @param overlay - the surface's client rectangle relative to the canvas wrapper.
 * @param wrap - the canvas wrapper's size.
 * @param figureWidth - figure width in intrinsic pixels.
 * @returns left/top offsets and a width that stay inside the wrapper.
 */
export function composerPlacement(
  anchor: FigurePoint,
  overlay: OverlayBox,
  wrap: WrapSize,
  figureWidth: number,
): ComposerPlacement {
  const width = Math.max(COMPOSER_MIN_WIDTH, Math.min(COMPOSER_MAX_WIDTH, wrap.width - WRAP_MARGIN * 2))
  const scale = overlay.width > 0 && figureWidth > 0 ? overlay.width / figureWidth : 1
  const pointX = overlay.left + anchor[0] * scale
  const pointY = overlay.top + anchor[1] * scale
  const left = Math.max(WRAP_MARGIN, Math.min(pointX - 34, wrap.width - width - WRAP_MARGIN))
  let top = pointY + 14
  if (top + COMPOSER_HEIGHT > wrap.height - WRAP_MARGIN) top = pointY - COMPOSER_HEIGHT - 14
  top = Math.max(WRAP_MARGIN, Math.min(top, wrap.height - COMPOSER_HEIGHT - WRAP_MARGIN))
  return { left, top, width }
}

/**
 * Measure the DOM and place the note bubble for the selected mark.
 *
 * Returns a usable fallback placement whenever the surface is not measurable
 * (before mount, during a reload, or without a selected mark), so the component
 * never has to branch on refs or layout.
 * @param mark - selected mark, or null when none is selected.
 * @param stage - the scrolling stage holding the overlay.
 * @param wrap - the canvas wrapper the bubble is positioned inside.
 * @param figureSize - measured figure size, or null until the figure is ready.
 * @param page - 1-based page of a stacked document; absent for a single surface.
 * @returns placement in wrapper pixels.
 */
export function composerPlacementFor(
  mark: AnnotationMark | null,
  stage: HTMLElement | null,
  wrap: HTMLElement | null,
  figureSize: { readonly width: number; readonly height: number } | null,
  page?: number,
): ComposerPlacement {
  const wrapSize = wrap === null ? { width: 0, height: 0 } : { width: wrap.clientWidth, height: wrap.clientHeight }
  const fallbackWidth = Math.max(COMPOSER_MIN_WIDTH, Math.min(COMPOSER_MAX_WIDTH, wrapSize.width - WRAP_MARGIN * 2))
  const fallback: ComposerPlacement = { left: WRAP_MARGIN, top: WRAP_MARGIN, width: fallbackWidth }
  if (mark === null || stage === null || wrap === null || figureSize === null) return fallback
  const overlay = page === undefined
    ? stage.querySelector('svg.da-overlay')
    : stage.querySelector(`[data-da-page="${page}"] svg.da-overlay`)
  if (overlay === null) return fallback
  const overlayRect = overlay.getBoundingClientRect()
  const wrapRect = wrap.getBoundingClientRect()
  return composerPlacement(
    markAnchorPoint(mark),
    {
      left: overlayRect.left - wrapRect.left,
      top: overlayRect.top - wrapRect.top,
      width: overlayRect.width,
      height: overlayRect.height,
    },
    wrapSize,
    figureSize.width,
  )
}

/** Handles a selected mark exposes for direct editing. */
export type EditHandle = 'nw' | 'ne' | 'se' | 'sw' | 'p0' | 'p1' | 'mid'

/** What a select-mode drag is changing. */
export type EditTarget = 'move' | EditHandle

/** One editable handle and where it sits in figure pixels. */
export interface MarkHandle {
  /** Which grip this is. */
  readonly handle: EditHandle
  /** Figure point where the grip is drawn. */
  readonly point: FigurePoint
}

/** Minimum corner drag distance, in figure pixels. */
const MIN_BOX_SIDE = 2

/** Whether a select-mode drag may move or reshape a mark. */
export function canMove(mark: AnnotationMark): boolean {
  return mark.anchor === undefined
}

/** Radius of an editing grip in figure pixels, held near 6 screen pixels when zoomed. */
export function clampHandleRadius(scale: number): number {
  return Math.min(16, Math.max(3.2, 6 / scale))
}

/** Distance from one point to a line segment, in figure pixels. */
export function distToSegment(point: FigurePoint, start: FigurePoint, end: FigurePoint): number {
  const dx = end[0] - start[0]
  const dy = end[1] - start[1]
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return Math.hypot(point[0] - start[0], point[1] - start[1])
  const t = Math.max(0, Math.min(1, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared))
  return Math.hypot(point[0] - (start[0] + t * dx), point[1] - (start[1] + t * dy))
}

/** Normalize a two-corner box and keep it at least two pixels wide and tall. */
function resizeBox(fixed: FigurePoint, pointer: FigurePoint): readonly [FigurePoint, FigurePoint] {
  const x = Math.min(pointer[0], fixed[0])
  const y = Math.min(pointer[1], fixed[1])
  const width = Math.max(MIN_BOX_SIDE, Math.abs(pointer[0] - fixed[0]))
  const height = Math.max(MIN_BOX_SIDE, Math.abs(pointer[1] - fixed[1]))
  return [[x, y], [x + width, y + height]]
}

/** List the grips a selected mark shows. */
export function markHandles(mark: AnnotationMark): readonly MarkHandle[] {
  if (!canMove(mark)) return []
  if (mark.kind === 'rect' || mark.kind === 'ellipse' || mark.kind === 'mask') {
    if (mark.points.length < 2) return []
    const first = mark.points[0] as FigurePoint
    const second = mark.points[1] as FigurePoint
    const minX = Math.min(first[0], second[0])
    const minY = Math.min(first[1], second[1])
    const maxX = Math.max(first[0], second[0])
    const maxY = Math.max(first[1], second[1])
    return [
      { handle: 'nw', point: [minX, minY] },
      { handle: 'ne', point: [maxX, minY] },
      { handle: 'se', point: [maxX, maxY] },
      { handle: 'sw', point: [minX, maxY] },
    ]
  }
  if (mark.kind === 'arrow') {
    if (mark.points.length < 2) return []
    const start = mark.points[0] as FigurePoint
    const end = mark.points[mark.points.length - 1] as FigurePoint
    const middle = mark.bend !== undefined && mark.points.length >= 3
      ? mark.points[1] as FigurePoint
      : [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2] as const
    return [
      { handle: 'p0', point: start },
      { handle: 'mid', point: middle },
      { handle: 'p1', point: end },
    ]
  }
  return []
}

/**
 * Apply one select-mode drag to the mark as it stood before the drag began.
 * @param before - the mark when the pointer went down.
 * @param target - moving the whole mark or dragging one grip.
 * @param origin - figure point where the drag began.
 * @param pointer - current figure point.
 * @param bendCurve - whether Shift is held while dragging an arrow's midpoint.
 * @returns the updated mark.
 */
export function applyEdit(
  before: AnnotationMark,
  target: EditTarget,
  origin: FigurePoint,
  pointer: FigurePoint,
  bendCurve: boolean,
): AnnotationMark {
  if (target === 'move') {
    const dx = pointer[0] - origin[0]
    const dy = pointer[1] - origin[1]
    return { ...before, points: before.points.map(([x, y]) => [x + dx, y + dy] as FigurePoint) }
  }
  if (target === 'nw' || target === 'ne' || target === 'se' || target === 'sw') {
    const first = before.points[0] as FigurePoint
    const second = before.points[1] as FigurePoint
    const minX = Math.min(first[0], second[0])
    const minY = Math.min(first[1], second[1])
    const maxX = Math.max(first[0], second[0])
    const maxY = Math.max(first[1], second[1])
    const fixed: FigurePoint = target === 'nw'
      ? [maxX, maxY]
      : target === 'ne'
        ? [minX, maxY]
        : target === 'se'
          ? [minX, minY]
          : [maxX, minY]
    const [a, b] = resizeBox(fixed, pointer)
    return { ...before, points: [a, b] }
  }
  const points = [...before.points]
  if (target === 'p0') {
    points[0] = pointer
    return { ...before, points }
  }
  if (target === 'p1') {
    points[points.length - 1] = pointer
    return { ...before, points }
  }
  const start = before.points[0] as FigurePoint
  const end = before.points[before.points.length - 1] as FigurePoint
  if (bendCurve) return { ...before, bend: 'curve', points: [start, pointer, end] }
  if (distToSegment(pointer, start, end) < 3.5) {
    const straight: AnnotationMark = { ...before, points: [start, end] }
    Reflect.deleteProperty(straight, 'bend')
    return straight
  }
  return { ...before, bend: 'poly', points: [start, pointer, end] }
}
