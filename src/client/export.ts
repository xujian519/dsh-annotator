/**
 * Composing the flattened review image.
 *
 * The reviewed picture is the figure plus every mark, built as one standalone SVG
 * (no external references, system fonts only) and rasterized through a canvas, so
 * the agent receives exactly the picture the user approved.
 * @module dsh-annotator/client/export
 */

import type { AnnotationMark } from '../shared/annotation'
import { markNumber, markStatus } from '../shared/annotation'
import { BADGE_RADIUS, badgeCenter } from './mark-geometry'
import { HIGHLIGHT_OPACITY, MASK_FILL, MARK_FONT_STACK, markPathData, rectBox, textMarkBox, widthOf } from './render'

/** The figure layer placed under the marks. */
export type FigureLayer =
  | {
    /** Vector figure: sanitized SVG markup inlined into the review image. */
    readonly kind: 'svg'
    /** Sanitized SVG markup. */
    readonly markup: string
    /** The figure's own `viewBox`, when it declares one. */
    readonly viewBox?: string
    /** Intrinsic width in figure pixels. */
    readonly width: number
    /** Intrinsic height in figure pixels. */
    readonly height: number
  }
  | {
    /** Raster figure: a data URL embedded as an `<image>`. */
    readonly kind: 'raster'
    /** `data:` URL of the figure bytes. */
    readonly dataUrl: string
    /** Intrinsic width in figure pixels. */
    readonly width: number
    /** Intrinsic height in figure pixels. */
    readonly height: number
  }

/** Escape text for use inside XML character data. */
function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/** Render one mark as SVG elements, with a white halo so it reads over black line work. */
function markSvg(mark: AnnotationMark, number: number, figureWidth: number, figureHeight: number): string {
  const path = markPathData(mark)
  const font = escapeXml(MARK_FONT_STACK)
  const color = escapeXml(mark.color)
  const spec = widthOf(mark)
  const parts: string[] = []
  if (mark.kind === 'mask') {
    if (path !== undefined) {
      const [x, y, width, height] = rectBox(
        mark.points[0] as readonly [number, number],
        mark.points[1] as readonly [number, number],
      )
      parts.push(`<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${MASK_FILL}"/>`)
    }
  } else if (mark.kind === 'highlight') {
    if (path !== undefined) {
      parts.push(
        `<path d="${path}" fill="none" stroke="${color}" stroke-width="${spec.hl}"`
        + ` stroke-linecap="round" stroke-linejoin="round" opacity="${HIGHLIGHT_OPACITY}"`
        + ' style="mix-blend-mode:multiply"/>',
      )
    }
  } else if (path !== undefined) {
    parts.push(
      `<path d="${path}" fill="none" stroke="#ffffff" stroke-width="${spec.stroke + 2.5}"`
      + ' stroke-linecap="round" stroke-linejoin="round"/>',
      `<path d="${path}" fill="none" stroke="${color}" stroke-width="${spec.stroke}"`
      + ' stroke-linecap="round" stroke-linejoin="round"/>',
    )
  }
  // Only the text tool draws its note on the picture; a stroke or picked
  // element keeps its note in the message and tray, as on the canvas.
  const box = mark.kind === 'text' ? textMarkBox(mark) : undefined
  if (box !== undefined) {
    parts.push(
      `<rect x="${box.x - 4}" y="${box.y - spec.text}" width="${box.width}" height="${box.height}"`
      + ` rx="3" fill="#ffffff" stroke="${color}" stroke-width="1"/>`,
      `<text x="${box.x}" y="${box.y}" font-family="${font}" font-size="${spec.text}"`
      + ` fill="${color}">${escapeXml(box.text)}</text>`,
    )
  }
  const [badgeX, badgeY] = badgeCenter(mark, figureWidth, figureHeight)
  parts.push(
    `<circle cx="${badgeX}" cy="${badgeY}" r="${BADGE_RADIUS}" fill="${color}" stroke="#ffffff" stroke-width="2"/>`,
    `<text x="${badgeX}" y="${badgeY}" text-anchor="middle" dominant-baseline="central"`
    + ` font-family="${font}" font-size="11" font-weight="700" fill="#ffffff">${number}</text>`,
  )
  return parts.join('')
}

/** The figure layer as SVG elements. */
function figureSvg(layer: FigureLayer): string {
  if (layer.kind === 'raster') {
    return `<image x="0" y="0" width="${layer.width}" height="${layer.height}" href="${layer.dataUrl}"/>`
  }
  const viewBox = layer.viewBox === undefined ? '' : ` viewBox="${layer.viewBox}"`
  const inner = layer.markup.replace(/^<\?xml[^>]*\?>\s*/u, '').replace(/^<svg[^>]*>/iu, '').replace(/<\/svg>\s*$/iu, '')
  return `<svg x="0" y="0" width="${layer.width}" height="${layer.height}"${viewBox}`
    + ` preserveAspectRatio="xMidYMid meet">${inner}</svg>`
}

/**
 * Encode bytes as a `data:` URL.
 *
 * The export path needs this rather than an object URL: an SVG loaded into an
 * `<img>` cannot resolve a `blob:` reference, so a blob URL would make the whole
 * review image undecodable.
 * @param bytes - file bytes.
 * @param mediaType - the bytes' media type.
 * @returns the data URL.
 */
export function bytesToDataUrl(bytes: Uint8Array, mediaType: string): string {
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return `data:${mediaType};base64,${btoa(binary)}`
}

/**
 * Build the standalone review SVG.
 * @param layer - the figure to place underneath.
 * @param marks - marks in draw order.
 * @returns complete SVG markup.
 */
export function composeReviewSvg(layer: FigureLayer, marks: readonly AnnotationMark[]): string {
  const visible = marks
    .map((mark, index) => ({ mark, index }))
    .filter(entry => markStatus(entry.mark) !== 'resolved')
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"`
    + ` width="${layer.width}" height="${layer.height}" viewBox="0 0 ${layer.width} ${layer.height}">`
    + `<rect x="0" y="0" width="${layer.width}" height="${layer.height}" fill="#ffffff"/>`
    + figureSvg(layer)
    + visible.map(entry => markSvg(entry.mark, markNumber(entry.mark, entry.index), layer.width, layer.height)).join('')
    + '</svg>'
}

/**
 * Long edge, in pixels, a review image is scaled up to and no further: what a vision model
 * still resolves.
 */
const REVIEW_EDGE = 2400

/**
 * Most pixels one review image may carry. A camera scan of a drawing is tens of megapixels;
 * rasterizing it whole holds hundreds of megabytes for a picture the model reads at a fraction
 * of that, and the PNG would outrun what the host accepts beside the marks.
 */
const MAX_REVIEW_PIXELS = 16_000_000

/**
 * Rasterization scale for one review image.
 *
 * The export is meant to be read, not archived, so it is scaled up only until the
 * long edge reaches {@link REVIEW_EDGE}, never past twice the surface's own pixels, and
 * a surface past {@link MAX_REVIEW_PIXELS} is scaled down to that budget.
 * @param width - surface width in units.
 * @param height - surface height in units.
 * @returns the device scale to rasterize at.
 */
export function reviewScale(width: number, height: number): number {
  const readable = Math.min(2, Math.max(1, REVIEW_EDGE / Math.max(width, height)))
  const area = width * height
  return area > 0 ? Math.min(readable, Math.sqrt(MAX_REVIEW_PIXELS / area)) : readable
}

/**
 * Rasterize one review SVG to PNG bytes.
 * @param svg - standalone SVG markup.
 * @param width - output width in pixels.
 * @param height - output height in pixels.
 * @param scale - device scale applied to the output size.
 * @returns the PNG blob.
 * @throws {Error} when the SVG cannot be decoded into an image.
 */
export async function rasterizePng(
  svg: string,
  width: number,
  height: number,
  scale: number,
): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    image.decoding = 'sync'
    await new Promise<void>((resolve, reject) => {
      image.onload = () => { resolve() }
      image.onerror = () => { reject(new Error('the composed review image could not be decoded')) }
      image.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('a 2D canvas is unavailable')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>(resolve => { canvas.toBlob(resolve, 'image/png') })
    if (blob === null) throw new Error('the review image could not be encoded as PNG')
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}
