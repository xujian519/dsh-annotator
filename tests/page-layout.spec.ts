import { describe, expect, it } from 'vitest'
import { defined } from './dom'
import {
  PAGE_GAP,
  PAGE_PADDING,
  fitScale,
  layoutPages,
  pageAtViewport,
  visiblePages,
  type PageBox,
} from '../src/client/page-layout'
import {
  MAX_DENSITY,
  MIN_RENDER_WIDTH,
  RENDER_WIDTH_STEP,
  rasterScaleFor,
  stepRenderWidth,
} from '../src/client/pdf/raster-scale'

const PAGES: readonly PageBox[] = [
  { page: 1, width: 600, height: 800 },
  { page: 2, width: 800, height: 400 },
  { page: 3, width: 600, height: 600 },
]

describe('fitScale', () => {
  it('uses the widest page for fit', () => {
    expect(fitScale('fit', 824, PAGES)).toBeCloseTo(824 / 800)
  })

  it('clamps fit between 5% and 150%', () => {
    expect(fitScale('fit', 10_000, PAGES)).toBe(1.5)
    expect(fitScale('fit', 1, PAGES)).toBe(0.05)
  })

  it('returns 1 when the pane or pages have no width', () => {
    expect(fitScale('fit', 0, PAGES)).toBe(1)
    expect(fitScale('fit', 800, [])).toBe(1)
    expect(fitScale('fit', 800, [{ page: 1, width: 0, height: 100 }])).toBe(1)
  })

  it('returns an explicit zoom unchanged', () => {
    expect(fitScale(2, 800, PAGES)).toBe(2)
  })
})

describe('layoutPages', () => {
  it('degenerates to an empty layout for zero pages', () => {
    expect(layoutPages([], 1)).toEqual({ slots: [], totalHeight: 0 })
  })

  it('stacks pages with the default gap and padding', () => {
    const layout = layoutPages(PAGES, 1)
    expect(layout.slots).toEqual([
      { page: 1, top: PAGE_PADDING, bottom: PAGE_PADDING + 800, width: 600, height: 800 },
      { page: 2, top: PAGE_PADDING + 800 + PAGE_GAP, bottom: PAGE_PADDING + 1200 + PAGE_GAP, width: 800, height: 400 },
      { page: 3, top: PAGE_PADDING + 1200 + PAGE_GAP * 2, bottom: PAGE_PADDING + 1800 + PAGE_GAP * 2, width: 600, height: 600 },
    ])
    expect(layout.totalHeight).toBe(PAGE_PADDING + 1800 + PAGE_GAP * 2 + PAGE_PADDING)
  })

  it('applies a shared scale and custom spacing to every page', () => {
    const layout = layoutPages(PAGES, 0.5, 10, 4)
    expect(layout.slots[0]).toEqual({ page: 1, top: 4, bottom: 404, width: 300, height: 400 })
    expect(layout.slots[1]).toEqual({ page: 2, top: 414, bottom: 614, width: 400, height: 200 })
    expect(layout.totalHeight).toBe(4 + 900 + 20 + 4)
  })
})

describe('visiblePages', () => {
  const layout = layoutPages(PAGES, 1)
  const slots = layout.slots

  it('returns nothing for an empty document', () => {
    expect(visiblePages([], 0, 500)).toEqual([])
  })

  it('includes pages intersecting the viewport with one page of overscan', () => {
    // Page 2 spans [PAGE_PADDING+800+PAGE_GAP, +400]; a viewport inside it sees 1,2,3.
    const top = defined(slots[1]).top
    expect(visiblePages(slots, top + 10, 50)).toEqual([1, 2, 3])
  })

  it('clamps overscan at the document edges', () => {
    expect(visiblePages(slots, 0, 100)).toEqual([1, 2])
    expect(visiblePages(slots, defined(slots[2]).top + 10, 100)).toEqual([2, 3])
  })

  it('honors a custom overscan of zero', () => {
    expect(visiblePages(slots, 0, 100, 0)).toEqual([1])
  })

  it('handles zero-height viewports by the page under scrollTop', () => {
    expect(visiblePages(slots, 0, 0)).toEqual([1, 2])
    expect(visiblePages(slots, defined(slots[2]).top + 5, 0)).toEqual([2, 3])
  })

  it('falls back to the page nearest a viewport lying wholly in a gap', () => {
    const gapTop = defined(slots[0]).bottom + 1
    expect(visiblePages(slots, gapTop, 5, 0)).toEqual([2])
  })

  it('treats the bottom edge as exclusive and the top edge as inclusive', () => {
    const page1 = defined(slots[0])
    expect(visiblePages(slots, 0, page1.bottom, 0)).toEqual([1])
    expect(visiblePages(slots, page1.bottom, 1, 0)).toEqual([2])
    expect(visiblePages(slots, page1.top, 1, 0)).toEqual([1])
  })

  it('clamps a scroll position beyond either end', () => {
    expect(visiblePages(slots, -200, 100, 0)).toEqual([1])
    expect(visiblePages(slots, layout.totalHeight + 500, 100, 0)).toEqual([3])
  })

  it('works for a single-page document', () => {
    const single = layoutPages([defined(PAGES[0])], 1).slots
    expect(visiblePages(single, 0, 100)).toEqual([1])
  })
})

describe('pageAtViewport', () => {
  const slots = layoutPages(PAGES, 1).slots

  it('returns page 1 for an empty document', () => {
    expect(pageAtViewport([], 0, 500)).toBe(1)
  })

  it('picks the page holding the viewport midpoint', () => {
    const top2 = defined(slots[1]).top
    expect(pageAtViewport(slots, top2, 400)).toBe(2)
    expect(pageAtViewport(slots, top2, 200)).toBe(2)
    expect(pageAtViewport(slots, top2 - 150, 200)).toBe(1)
  })

  it('uses the top edge for a zero-height viewport and clamps at the ends', () => {
    expect(pageAtViewport(slots, defined(slots[2]).top + 1, 0)).toBe(3)
    expect(pageAtViewport(slots, 99_999, 100)).toBe(3)
  })
})

describe('stepRenderWidth', () => {
  it('quantizes upward to a 64px step and enforces the minimum', () => {
    expect(stepRenderWidth(0)).toBe(MIN_RENDER_WIDTH)
    expect(stepRenderWidth(-10)).toBe(MIN_RENDER_WIDTH)
    expect(stepRenderWidth(130)).toBe(RENDER_WIDTH_STEP * 3)
    expect(stepRenderWidth(320)).toBe(320)
    expect(stepRenderWidth(321)).toBe(RENDER_WIDTH_STEP * 6)
  })

  it('accepts a custom step', () => {
    expect(stepRenderWidth(100, 50)).toBe(120)
    expect(stepRenderWidth(101, 50)).toBe(150)
  })
})

describe('rasterScaleFor', () => {
  it('renders at the stepped display width times density', () => {
    expect(rasterScaleFor(600, 300, 1)).toBeCloseTo(320 / 600)
    expect(rasterScaleFor(600, 300, 2)).toBeCloseTo(2 * 320 / 600)
  })

  it('clamps density to MAX_DENSITY and falls back to 1 without a density', () => {
    expect(rasterScaleFor(600, 300, 4)).toBeCloseTo(MAX_DENSITY * 320 / 600)
    expect(rasterScaleFor(600, 300, 0)).toBeCloseTo(320 / 600)
  })

  it('floors the scale at 0.1 and treats a zero-width page as unit width', () => {
    expect(rasterScaleFor(100_000, 100, 1)).toBe(0.1)
    expect(rasterScaleFor(0, 300, 1)).toBe(1)
  })
})
