/**
 * Raster sizing for a continuously scrolled PDF document.
 *
 * The PDF chunk owns its own copy: a lazy chunk may not share a module with the
 * entry bundle, so the raster thresholds live beside the renderer.
 * @module dsh-annotator/client/pdf/raster-scale
 */

/** Narrowest raster width a page is rendered for, in CSS pixels. */
export const MIN_RENDER_WIDTH = 120

/** Width step one raster serves, in CSS pixels. */
export const RENDER_WIDTH_STEP = 64

/** Highest device-pixel ratio a page bitmap is rendered at. */
export const MAX_DENSITY = 2

/**
 * Quantize a displayed page width to the raster step it is served from.
 * @param displayWidth - page width in CSS pixels on screen.
 * @param step - raster width step in CSS pixels.
 * @returns a stepped width at least `MIN_RENDER_WIDTH` wide.
 */
export function stepRenderWidth(displayWidth: number, step: number = RENDER_WIDTH_STEP): number {
  const positive = Math.max(0, displayWidth)
  return Math.max(MIN_RENDER_WIDTH, Math.ceil(positive / step) * step)
}

/**
 * Raster scale for one page at the display width it will occupy.
 * @param pageWidth - page width in page units.
 * @param displayWidth - page width in CSS pixels on screen.
 * @param devicePixelRatio - screen density, clamped to `MAX_DENSITY`.
 * @param step - raster width step in CSS pixels.
 * @returns scale passed to the PDF renderer.
 */
export function rasterScaleFor(
  pageWidth: number,
  displayWidth: number,
  devicePixelRatio: number,
  step: number = RENDER_WIDTH_STEP,
): number {
  const stepped = stepRenderWidth(displayWidth, step)
  const density = Math.min(MAX_DENSITY, devicePixelRatio > 0 ? devicePixelRatio : 1)
  const fit = pageWidth <= 0 ? 1 : stepped / pageWidth
  return Math.max(0.1, fit) * density
}
