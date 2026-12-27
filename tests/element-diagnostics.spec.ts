// @vitest-environment jsdom
/** Element diagnostics: classes, selected computed styles, and the ancestor chain. */
import { describe, expect, it, vi } from 'vitest'
import {
  DIAGNOSTIC_CLASS_LIMIT,
  DIAGNOSTIC_HIERARCHY_LIMIT,
  DIAGNOSTIC_VALUE_LIMIT,
  diagnosticsForElement,
} from '../src/client/element-diagnostics'
import { defined } from './dom'

describe('element diagnostics', () => {
  it('captures the element classes, its computed styles, and the chain from the body down', () => {
    const host = document.createElement('div')
    host.innerHTML = '<section id="s" class="wrap"><p id="lead" class="lead big extra"><b>text</b></p></section>'
    document.body.append(host)
    try {
      const diagnostics = diagnosticsForElement(defined(host.querySelector('#lead')))
      expect(diagnostics.classes).toEqual(['lead', 'big', 'extra'])
      expect(diagnostics.hierarchy).toEqual(['body', 'div', 'section#s.wrap', 'p#lead.lead.big'])
      expect(diagnostics.styles.length).toBeGreaterThan(0)
      expect(diagnostics.styles.every(entry => entry.includes(': '))).toBe(true)
    } finally {
      host.remove()
    }
  })

  it('caps classes, clips style values, and skips empty computed properties', () => {
    const element = document.createElement('div')
    element.className = Array.from({ length: 15 }, (_, index) => `c${index}`).join(' ')
    document.body.append(element)
    try {
      vi.spyOn(window, 'getComputedStyle').mockReturnValue({
        getPropertyValue: (property: string) => {
          if (property === 'display') return ''
          if (property === 'color') return '  rgb(1,\n 2, 3)  '
          return 'x'.repeat(DIAGNOSTIC_VALUE_LIMIT + 30)
        },
      } as unknown as CSSStyleDeclaration)
      const diagnostics = diagnosticsForElement(element)
      expect(diagnostics.classes).toHaveLength(DIAGNOSTIC_CLASS_LIMIT)
      expect(diagnostics.styles[0]).toBe('position: ' + 'x'.repeat(DIAGNOSTIC_VALUE_LIMIT))
      expect(diagnostics.styles[1]).toBe('color: rgb(1, 2, 3)')
      expect(diagnostics.styles).toHaveLength(7)
      expect(diagnostics.styles.at(-1)).toBe('text-align: ' + 'x'.repeat(DIAGNOSTIC_VALUE_LIMIT))
      expect(diagnostics.styles.some(entry => entry.startsWith('display:'))).toBe(false)
    } finally {
      element.remove()
    }
  })

  it('keeps the deepest ancestors when the chain is longer than the cap', () => {
    const outer = document.createElement('div')
    let current = outer
    for (let depth = 0; depth < DIAGNOSTIC_HIERARCHY_LIMIT + 4; depth += 1) {
      const child = document.createElement('div')
      current.append(child)
      current = child
    }
    document.body.append(outer)
    try {
      const diagnostics = diagnosticsForElement(current)
      expect(diagnostics.hierarchy).toHaveLength(DIAGNOSTIC_HIERARCHY_LIMIT)
      expect(diagnostics.hierarchy.every(entry => entry === 'div')).toBe(true)
    } finally {
      outer.remove()
    }
  })

  it('works for an SVG element, a detached element, and a document without a view', () => {
    const svgDocument = new DOMParser().parseFromString('<svg><g class="node"><text>102</text></g></svg>', 'image/svg+xml')
    const svgText = defined(svgDocument.querySelector('text'))
    expect(diagnosticsForElement(svgText)).toEqual({
      classes: [],
      styles: [],
      hierarchy: ['svg', 'g.node', 'text'],
    })

    const detached = document.createElement('span')
    detached.className = 'lone'
    const detachedDiagnostics = diagnosticsForElement(detached)
    expect(detachedDiagnostics.classes).toEqual(['lone'])
    expect(detachedDiagnostics.hierarchy).toEqual(['span.lone'])
    expect(diagnosticsForElement(document.body).hierarchy).toEqual(['body'])
  })
})
