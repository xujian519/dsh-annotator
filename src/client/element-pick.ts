/**
 * Picking one element of an inline SVG figure under the pointer.
 *
 * The same bounding-box walk arrows use for their landing point is reused for
 * the picker tool, with the figure host as the coordinate origin.
 * @module dsh-annotator/client/element-pick
 */
import type { MarkAnchor } from '../shared/annotation'
import { anchorAtPoint } from './figure-dom'

/** Measured figure size in figure pixels. */
export interface FigureSize {
  /** Figure width in pixels. */
  readonly width: number
  /** Figure height in pixels. */
  readonly height: number
}

/**
 * Describe the inline SVG element under one client-space point.
 * @param host - element holding the inline figure, or nothing when none is mounted.
 * @param size - measured figure size, or nothing before the figure is ready.
 * @param clientX - pointer x in client space.
 * @param clientY - pointer y in client space.
 * @returns the anchor, or undefined when the point names no element.
 */
export function svgAnchorAt(
  host: HTMLElement | null,
  size: FigureSize | null,
  clientX: number,
  clientY: number,
): MarkAnchor | undefined {
  if (host === null || size === null) return undefined
  const rect = host.getBoundingClientRect()
  if (rect.width === 0 || rect.height === 0) return undefined
  return anchorAtPoint(host, clientX, clientY, size.width / rect.width, size.height / rect.height)
}
