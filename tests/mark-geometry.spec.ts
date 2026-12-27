// @vitest-environment jsdom
/** Anchor points, note-bubble placement, and its DOM measurement. */
import { describe, expect, it } from 'vitest'
import type { AnnotationMark } from '../src/shared/annotation'
import { boxPoints, composerPlacement, composerPlacementFor, markAnchorPoint } from '../src/client/mark-geometry'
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
