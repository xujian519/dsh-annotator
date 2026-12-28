// @vitest-environment jsdom
/** Anchor points, note-bubble placement, and its DOM measurement. */
import { describe, expect, it } from 'vitest'
import type { AnnotationMark } from '../src/shared/annotation'
import { applyEdit, boxPoints, canMove, clampHandleRadius, composerPlacement, composerPlacementFor, distToSegment, markAnchorPoint, markHandles } from '../src/client/mark-geometry'
import { stubRect } from './dom'

const mark: AnnotationMark = { id: 'm1', kind: 'arrow', color: '#e03131', points: [[40, 30], [80, 60]] }

describe('mark anchor points', () => {
  it('anchors to the first recorded point, falling back to the origin', () => {
    expect(markAnchorPoint(mark)).toEqual([40, 30])
    expect(markAnchorPoint({ id: 'empty', kind: 'rect', color: '#000', points: [] })).toEqual([0, 0])
  })

  it('turns a box into the two opposite corners a rectangle mark stores', () => {
    expect(boxPoints([10, 20, 30, 40])).toEqual([[10, 20], [40, 60]])
  })
})

describe('composer placement', () => {
  it('sits below the mark when there is room', () => {
    expect(composerPlacement([40, 30], { left: 0, top: 0, width: 400, height: 200 }, { width: 500, height: 500 }, 400))
      .toEqual({ left: 8, top: 44, width: 296 })
  })

  it('flips above the mark when the bubble would leave the wrapper', () => {
    const placed = composerPlacement([40, 180], { left: 0, top: 0, width: 400, height: 200 }, { width: 500, height: 300 }, 400)
    expect(placed.top).toBe(8)
  })

  it('shrinks to the minimum width in a narrow wrapper and clamps left', () => {
    expect(composerPlacement([300, 30], { left: 0, top: 0, width: 400, height: 200 }, { width: 300, height: 500 }, 400))
      .toEqual({ left: 8, top: 44, width: 284 })
    expect(composerPlacement([10, 30], { left: 0, top: 0, width: 400, height: 200 }, { width: 180, height: 500 }, 400).width).toBe(200)
  })

  it('clamps the left edge when the mark sits near the right side', () => {
    const placed = composerPlacement([380, 30], { left: 0, top: 0, width: 400, height: 200 }, { width: 500, height: 500 }, 400)
    expect(placed.left).toBe(500 - 296 - 8)
  })

  it('falls back to a unit scale when the surface has no rendered width', () => {
    const placed = composerPlacement([100, 50], { left: 0, top: 0, width: 0, height: 0 }, { width: 500, height: 500 }, 400)
    expect(placed.left).toBe(66)
    expect(placed.top).toBe(64)
  })
})

describe('measuring the live surface', () => {
  function dom(): { readonly stage: HTMLElement; readonly wrap: HTMLElement } {
    const stage = document.createElement('div')
    const wrap = document.createElement('div')
    const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    overlay.setAttribute('class', 'da-overlay')
    stage.append(overlay)
    wrap.append(stage)
    document.body.append(wrap)
    Object.defineProperty(wrap, 'clientWidth', { configurable: true, value: 520 })
    Object.defineProperty(wrap, 'clientHeight', { configurable: true, value: 420 })
    stubRect(wrap, { left: 10, top: 20, width: 520, height: 420 })
    stubRect(overlay, { left: 74, top: 40, width: 390, height: 260 })
    return { stage, wrap }
  }

  it('places the bubble from the overlay and wrapper rectangles', () => {
    const { stage, wrap } = dom()
    const placed = composerPlacementFor(mark, stage, wrap, { width: 390, height: 260 })
    expect(placed).toEqual({ left: 70, top: 64, width: 296 })
  })

  it('falls back whenever any measurement input is missing', () => {
    const { stage, wrap } = dom()
    const size = { width: 390, height: 260 }
    expect(composerPlacementFor(null, stage, wrap, size)).toEqual({ left: 8, top: 8, width: 296 })
    expect(composerPlacementFor(mark, null, wrap, size)).toEqual({ left: 8, top: 8, width: 296 })
    expect(composerPlacementFor(mark, stage, null, size)).toEqual({ left: 8, top: 8, width: 200 })
    expect(composerPlacementFor(mark, stage, wrap, null)).toEqual({ left: 8, top: 8, width: 296 })
    const bareStage = document.createElement('div')
    expect(composerPlacementFor(mark, bareStage, wrap, size)).toEqual({ left: 8, top: 8, width: 296 })
  })
})

describe('selection editing geometry', () => {
  const rect: AnnotationMark = { id: 'r1', kind: 'rect', color: '#e5484d', points: [[40, 60], [10, 20]] }
  const arrow: AnnotationMark = { id: 'a1', kind: 'arrow', color: '#e5484d', points: [[10, 10], [90, 30]] }

  it('lets unanchored marks move and keeps anchored marks fixed', () => {
    expect(canMove(rect)).toBe(true)
    expect(canMove({ ...rect, anchor: { tag: 'p', bbox: [0, 0, 5, 5] } })).toBe(false)
  })

  it('keeps handles near six screen pixels across zoom levels', () => {
    expect(clampHandleRadius(1)).toBe(6)
    expect(clampHandleRadius(0.2)).toBe(16)
    expect(clampHandleRadius(4)).toBe(3.2)
  })

  it('measures the distance to a segment, including its endpoints and zero-length case', () => {
    expect(distToSegment([5, 4], [0, 0], [10, 0])).toBe(4)
    expect(distToSegment([-3, 0], [0, 0], [10, 0])).toBe(3)
    expect(distToSegment([13, 4], [0, 0], [10, 0])).toBe(5)
    expect(distToSegment([3, 4], [0, 0], [0, 0])).toBe(5)
  })

  it('lists normalized corners for box marks and endpoints plus midpoint for arrows', () => {
    expect(markHandles(rect)).toEqual([
      { handle: 'nw', point: [10, 20] },
      { handle: 'ne', point: [40, 20] },
      { handle: 'se', point: [40, 60] },
      { handle: 'sw', point: [10, 60] },
    ])
    expect(markHandles({ ...rect, kind: 'ellipse' }).map(entry => entry.handle)).toEqual(['nw', 'ne', 'se', 'sw'])
    expect(markHandles({ ...rect, kind: 'mask' }).map(entry => entry.handle)).toEqual(['nw', 'ne', 'se', 'sw'])
    expect(markHandles(arrow)).toEqual([
      { handle: 'p0', point: [10, 10] },
      { handle: 'mid', point: [50, 20] },
      { handle: 'p1', point: [90, 30] },
    ])
    expect(markHandles({ ...arrow, bend: 'curve', points: [[10, 10], [50, 70], [90, 30]] })[1])
      .toEqual({ handle: 'mid', point: [50, 70] })
  })

  it('gives no handles for anchored, half-drawn, or non-shape marks', () => {
    expect(markHandles({ ...rect, anchor: { tag: 'p', bbox: [0, 0, 1, 1] } })).toEqual([])
    expect(markHandles({ ...rect, points: [[10, 10]] })).toEqual([])
    expect(markHandles({ ...arrow, points: [[10, 10]] })).toEqual([])
    expect(markHandles({ id: 'p1', kind: 'pen', color: '#000', points: [[0, 0], [1, 1]] })).toEqual([])
    expect(markHandles({ id: 't1', kind: 'text', color: '#000', points: [[0, 0]], text: 'x' })).toEqual([])
  })

  it('moves every point by the drag delta', () => {
    expect(applyEdit(rect, 'move', [40, 60], [55, 50], false).points).toEqual([[55, 50], [25, 10]])
  })

  it('resizes a box from each corner around its fixed opposite corner, with a two-pixel floor', () => {
    expect(applyEdit(rect, 'nw', [10, 20], [0, 0], false).points).toEqual([[0, 0], [40, 60]])
    expect(applyEdit(rect, 'ne', [40, 20], [50, 5], false).points).toEqual([[10, 5], [50, 60]])
    expect(applyEdit(rect, 'se', [40, 60], [50, 70], false).points).toEqual([[10, 20], [50, 70]])
    expect(applyEdit(rect, 'sw', [10, 60], [5, 80], false).points).toEqual([[5, 20], [40, 80]])
    expect(applyEdit(rect, 'se', [40, 60], [40, 60], false).points).toEqual([[10, 20], [40, 60]])
    expect(applyEdit(rect, 'nw', [10, 20], [39, 59], false).points).toEqual([[39, 59], [41, 61]])
  })

  it('drags arrow endpoints and bends the midpoint into a polyline or curve', () => {
    expect(applyEdit(arrow, 'p0', [10, 10], [0, 0], false).points).toEqual([[0, 0], [90, 30]])
    expect(applyEdit(arrow, 'p1', [90, 30], [100, 50], false).points).toEqual([[10, 10], [100, 50]])
    const bent = applyEdit(arrow, 'mid', [50, 20], [50, 70], false)
    expect(bent.bend).toBe('poly')
    expect(bent.points).toEqual([[10, 10], [50, 70], [90, 30]])
    const curved = applyEdit(arrow, 'mid', [50, 20], [50, 70], true)
    expect(curved.bend).toBe('curve')
    expect(curved.points).toEqual([[10, 10], [50, 70], [90, 30]])
  })

  it('snaps a midpoint dragged back onto the straight line and removes the bend field', () => {
    const bent: AnnotationMark = { ...arrow, bend: 'poly', points: [[10, 10], [50, 70], [90, 30]] }
    const straight = applyEdit(bent, 'mid', [50, 70], [50, 21], false)
    expect(straight.points).toEqual([[10, 10], [90, 30]])
    expect('bend' in straight).toBe(false)
    const near = applyEdit(bent, 'mid', [50, 70], [50, 10], false)
    expect(near.bend).toBe('poly')
  })
})
