/**
 * Pure geometry for a continuous vertical stack of document pages.
 *
 * Page slots, visible-page windows and the document-wide fit scale all depend only
 * on numbers, so they live in the entry bundle where the annotator body can test
 * them without a DOM. Raster sizing lives with the PDF chunk instead.
 * @module dsh-annotator/client/page-layout
 */

/** Vertical gap between two page slots, in CSS pixels. */
export const PAGE_GAP = 16

/** Padding above the first and below the last page slot, in CSS pixels. */
export const PAGE_PADDING = 12

/** One page's unscaled size in page units. */
export interface PageBox {
  /** 1-based page number. */
  readonly page: number
  /** Page width in page units. */
  readonly width: number
  /** Page height in page units. */
  readonly height: number
}

/** One page's placement in the scrollable stack, in CSS pixels. */
export interface PageSlot {
  /** 1-based page number. */
  readonly page: number
  /** Top edge from the top of the scroll content. */
  readonly top: number
  /** Bottom edge from the top of the scroll content. */
  readonly bottom: number
  /** Displayed width of the page. */
  readonly width: number
  /** Displayed height of the page. */
  readonly height: number
}

/** The full vertical layout of a document's pages. */
export interface PageLayout {
  /** Slots in page order. */
  readonly slots: readonly PageSlot[]
  /** Total scrollable height, including padding. */
  readonly totalHeight: number
}

/**
 * Resolve the shared display scale for every page.
 *
 * `fit` uses the widest page, so pages of different widths never change the
 * scale as the reader scrolls; an explicit zoom is used as given.
 * @param zoom - explicit scale, or `'fit'`.
 * @param fitWidth - width available to a page in CSS pixels.
 * @param pages - the document's pages.
 * @returns scale to apply to every page.
 */
export function fitScale(zoom: number | 'fit', fitWidth: number, pages: readonly PageBox[]): number {
  if (zoom !== 'fit') return zoom
  let widest = 0
  for (const page of pages) {
    if (page.width > widest) widest = page.width
  }
  if (fitWidth <= 0 || widest <= 0) return 1
  return Math.min(1.5, Math.max(0.05, fitWidth / widest))
}

/**
 * Stack pages vertically with a fixed gap and outer padding.
 * @param pages - the document's pages.
 * @param scale - display scale applied to every page.
 * @param gap - vertical gap between two slots.
 * @param padding - padding above the first and below the last slot.
 * @returns slots with absolute offsets and total content height.
 */
export function layoutPages(
  pages: readonly PageBox[],
  scale: number,
  gap: number = PAGE_GAP,
  padding: number = PAGE_PADDING,
): PageLayout {
  if (pages.length === 0) return { slots: [], totalHeight: 0 }
  const slots: PageSlot[] = []
  let cursor = padding
  for (const page of pages) {
    const height = page.height * scale
    slots.push({
      page: page.page,
      top: cursor,
      bottom: cursor + height,
      width: page.width * scale,
      height,
    })
    cursor += height + gap
  }
  const last = slots[slots.length - 1] as PageSlot
  return { slots, totalHeight: last.bottom + padding }
}

/**
 * Index of the slot whose vertical band contains a point.
 * @param slots - slots in page order.
 * @param y - offset from the top of the scroll content.
 * @returns index into `slots`; 0 above the first page, last below the last.
 */
function slotIndexAt(slots: readonly PageSlot[], y: number): number {
  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index] as PageSlot
    if (slot.bottom > y) return index
  }
  return slots.length - 1
}

/**
 * Pages intersecting the viewport, grown by an overscan margin.
 *
 * When the viewport has no height (before the pane is measured) the page at the
 * scroll offset is reported, so an unmeasured pane still asks for one page.
 * @param slots - slots in page order.
 * @param scrollTop - scroll offset of the viewport's top edge.
 * @param viewportHeight - height of the viewport.
 * @param overscan - extra pages kept on each side.
 * @returns 1-based page numbers, ascending.
 */
export function visiblePages(
  slots: readonly PageSlot[],
  scrollTop: number,
  viewportHeight: number,
  overscan: number = 1,
): readonly number[] {
  if (slots.length === 0) return []
  const bottom = scrollTop + viewportHeight
  let first = -1
  let last = -1
  if (viewportHeight <= 0) {
    first = slotIndexAt(slots, scrollTop)
    last = first
  } else {
    for (let index = 0; index < slots.length; index += 1) {
      const slot = slots[index] as PageSlot
      if (slot.bottom > scrollTop && slot.top < bottom) {
        if (first === -1) first = index
        last = index
      }
    }
    // A viewport wholly inside a gap intersects no page; the page nearest its
    // top edge is the one the reader is looking at.
    if (first === -1) {
      first = slotIndexAt(slots, scrollTop)
      last = first
    }
  }
  const from = Math.max(0, first - overscan)
  const to = Math.min(slots.length - 1, last + overscan)
  const pages: number[] = []
  for (let index = from; index <= to; index += 1) {
    pages.push((slots[index] as PageSlot).page)
  }
  return pages
}

/**
 * The page owning the point the reader is looking at: the viewport's vertical
 * midpoint, or the top edge when the viewport has no height yet.
 * @param slots - slots in page order.
 * @param scrollTop - scroll offset of the viewport's top edge.
 * @param viewportHeight - height of the viewport.
 * @returns 1-based page number; 1 when there are no slots.
 */
export function pageAtViewport(
  slots: readonly PageSlot[],
  scrollTop: number,
  viewportHeight: number,
): number {
  if (slots.length === 0) return 1
  const y = scrollTop + Math.max(0, viewportHeight) / 2
  return (slots[slotIndexAt(slots, y)] as PageSlot).page
}
