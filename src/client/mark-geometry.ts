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
 * @returns placement in wrapper pixels.
 */
export function composerPlacementFor(
  mark: AnnotationMark | null,
  stage: HTMLElement | null,
  wrap: HTMLElement | null,
  figureSize: { readonly width: number; readonly height: number } | null,
): ComposerPlacement {
  const wrapSize = wrap === null ? { width: 0, height: 0 } : { width: wrap.clientWidth, height: wrap.clientHeight }
  const fallbackWidth = Math.max(COMPOSER_MIN_WIDTH, Math.min(COMPOSER_MAX_WIDTH, wrapSize.width - WRAP_MARGIN * 2))
  const fallback: ComposerPlacement = { left: WRAP_MARGIN, top: WRAP_MARGIN, width: fallbackWidth }
  if (mark === null || stage === null || wrap === null || figureSize === null) return fallback
  const overlay = stage.querySelector('svg.da-overlay')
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
