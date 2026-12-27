// @vitest-environment jsdom
/** Picking an inline SVG element under one client-space point. */
import { afterEach, describe, expect, it } from 'vitest'
import { svgAnchorAt } from '../src/client/element-pick'
import { defined, stubRect } from './dom'

afterEach(() => { document.body.innerHTML = '' })

/** A host holding an inline SVG with one named node. */
function host(): { readonly host: HTMLDivElement; readonly node: Element } {
  const root = document.createElement('div')
  root.innerHTML = '<svg width="400" height="200"><g id="node1"><rect x="10" y="5" width="20" height="10"/></g></svg>'
  document.body.append(root)
  return { host: root, node: defined(root.querySelector('#node1')) }
}

describe('svgAnchorAt', () => {
  it('names nothing without a host, a size, or a laid-out box', () => {
    const { host: element } = host()
    stubRect(element, { left: 0, top: 0, width: 200, height: 100 })
    expect(svgAnchorAt(null, { width: 400, height: 200 }, 10, 10)).toBeUndefined()
    expect(svgAnchorAt(element, null, 10, 10)).toBeUndefined()
    stubRect(element, { left: 0, top: 0, width: 0, height: 100 })
    expect(svgAnchorAt(element, { width: 400, height: 200 }, 10, 10)).toBeUndefined()
    stubRect(element, { left: 0, top: 0, width: 200, height: 0 })
    expect(svgAnchorAt(element, { width: 400, height: 200 }, 10, 10)).toBeUndefined()
  })

  it('scales client coordinates into the figure space the host renders at', () => {
    const { host: element, node } = host()
    // The host is shown at half the figure's size.
    stubRect(element, { left: 100, top: 50, width: 200, height: 100 })
    stubRect(node, { left: 130, top: 60, width: 30, height: 20 })
    const anchor = defined(svgAnchorAt(element, { width: 400, height: 200 }, 140, 70))
    expect(anchor.id).toBe('node1')
    expect(anchor.bbox).toEqual([60, 20, 60, 40])
    expect(svgAnchorAt(element, { width: 400, height: 200 }, 500, 500)).toBeUndefined()
  })
})
