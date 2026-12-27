// @vitest-environment jsdom
/** The rendered document: its frame, the policy it carries, and what a mark names. */
import { afterEach, describe, expect, it } from 'vitest'
import type { MarkAnchor } from '../src/shared/annotation'
import { RENDER_WIDTH, anchorInDocument, buildRenderedDocument, loadFrameDocument, quoteAnchorInDocument } from '../src/client/html-dom'
import { defined, stubRect } from './dom'

/** Parse one document the way a file's own bytes reach the renderer. */
function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

/** The document one built source produces, as the frame would hold it. */
function rendered(html: string): Document {
  return parse(buildRenderedDocument(html))
}

/** The frames this spec appended, removed after each test. */
afterEach(() => { document.body.innerHTML = '' })

describe('rendering a document for the frame', () => {
  it('renders at one fixed width, so marks mean the same thing wherever they are read', () => {
    expect(RENDER_WIDTH).toBe(1024)
  })

  it('puts the drawing policy first in the head, where it governs every reference', () => {
    const doc = rendered('<html><head><title>t</title></head><body><p>hi</p></body></html>')
    const first = doc.head.firstElementChild
    expect(first?.tagName).toBe('META')
    expect(first?.getAttribute('http-equiv')).toBe('Content-Security-Policy')
    const policy = first?.getAttribute('content') ?? ''
    expect(policy).toContain("script-src 'none'")
    expect(policy).toContain("connect-src 'none'")
    expect(policy).toContain("frame-src 'none'")
    // The document's own inline styles still paint it.
    expect(policy).toContain("style-src 'unsafe-inline'")
    expect(doc.querySelector('title')?.textContent).toBe('t')
  })

  it('drops the two elements that would take the surface away: base and a refreshing meta', () => {
    const doc = rendered(
      '<html><head><base href="https://elsewhere.example/"><meta http-equiv="refresh" content="0;url=https://elsewhere.example/">'
      + '<meta http-equiv="REFRESH" content="5"><meta charset="utf-8"></head><body><p>hi</p></body></html>',
    )
    expect(doc.querySelector('base')).toBeNull()
    expect(doc.querySelector('meta[http-equiv="refresh" i]')).toBeNull()
    expect(doc.querySelector('meta[charset]')).not.toBeNull()
  })

  it('builds a complete document even from a fragment with no head of its own', () => {
    const source = buildRenderedDocument('<p>hi</p>')
    expect(source.startsWith('<!doctype html>')).toBe(true)
    const doc = parse(source)
    expect(doc.head.querySelector('meta[http-equiv="Content-Security-Policy"]')).not.toBeNull()
    expect(doc.body.textContent).toBe('hi')
  })
})

describe('loading a frame', () => {
  /** Append one frame to the document and return it. */
  function frame(): HTMLIFrameElement {
    const element = document.createElement('iframe')
    document.body.append(element)
    return element
  }

  it('writes the document into the frame and reports the root to measure', () => {
    const root = loadFrameDocument(frame(), '<!doctype html><html><body><p id="p1">hi</p></body></html>')
    expect(root?.tagName).toBe('HTML')
    expect(root?.querySelector('#p1')?.textContent).toBe('hi')
  })

  it('reports nothing to measure when there is no frame', () => {
    expect(loadFrameDocument(null, '<p>hi</p>')).toBeUndefined()
  })

  it('reports nothing to measure when the frame has no document', () => {
    const element = frame()
    Object.defineProperty(element, 'contentDocument', { configurable: true, value: null })
    expect(loadFrameDocument(element, '<p>hi</p>')).toBeUndefined()
  })
})

describe('naming what a mark landed on', () => {
  it('names the smallest element containing the point, with its text and its path', () => {
    const doc = parse('<html><body><section id="s"><p>first</p> <p>second paragraph</p></section></body></html>')
    const section = defined(doc.querySelector('#s'))
    const [first, second] = [...doc.querySelectorAll('p')]
    stubRect(section, { left: 0, top: 0, width: 600, height: 400 })
    stubRect(defined(first), { left: 0, top: 0, width: 600, height: 50 })
    stubRect(defined(second), { left: 0, top: 50, width: 600, height: 50 })
    expect(anchorInDocument(doc, 300, 60)).toEqual({
      tag: 'p',
      bbox: [0, 50, 600, 50],
      text: 'second paragraph',
      selector: '#s > p:nth-of-type(2)',
      diagnostics: { classes: [], styles: [], hierarchy: ['body', 'section#s', 'p'] },
    } satisfies MarkAnchor)
    expect(anchorInDocument(doc, 300, 300)).toEqual({
      tag: 'section',
      bbox: [0, 0, 600, 400],
      id: 's',
      text: 'first second paragraph',
      selector: '#s',
      diagnostics: { classes: [], styles: [], hierarchy: ['body', 'section#s'] },
    } satisfies MarkAnchor)
    // A point nothing paints over names no element: a mark on empty page area
    // carries its note and its coordinates, and no locator.
    expect(anchorInDocument(doc, 300, 700)).toBeUndefined()
  })

  it('prefers the deeper element when two boxes are the same size', () => {
    const doc = parse('<html><body><div id="outer"><em id="inner">x</em></div></body></html>')
    stubRect(defined(doc.querySelector('#outer')), { left: 0, top: 0, width: 100, height: 100 })
    stubRect(defined(doc.querySelector('#inner')), { left: 0, top: 0, width: 100, height: 100 })
    expect(anchorInDocument(doc, 10, 10)?.id).toBe('inner')
  })

  it('climbs out of an anonymous inline wrapper to the block that carries it', () => {
    const doc = parse('<html><body><article><p>the <b>bold</b> word</p></article></body></html>')
    stubRect(defined(doc.querySelector('article')), { left: 0, top: 0, width: 400, height: 300 })
    stubRect(defined(doc.querySelector('p')), { left: 0, top: 0, width: 400, height: 40 })
    stubRect(defined(doc.querySelector('b')), { left: 20, top: 0, width: 40, height: 20 })
    expect(anchorInDocument(doc, 30, 10)).toEqual({
      tag: 'p',
      bbox: [0, 0, 400, 40],
      text: 'the bold word',
      selector: 'body > article:nth-of-type(1) > p:nth-of-type(1)',
      diagnostics: { classes: [], styles: [], hierarchy: ['body', 'article', 'p'] },
    } satisfies MarkAnchor)
  })

  it('names an anonymous wrapper only when it is all the point has', () => {
    const doc = parse('<html><body><span>bare text</span></body></html>')
    stubRect(defined(doc.querySelector('span')), { left: 0, top: 0, width: 90, height: 20 })
    expect(anchorInDocument(doc, 10, 10)).toEqual({
      tag: 'span',
      bbox: [0, 0, 90, 20],
      text: 'bare text',
      selector: 'body > span:nth-of-type(1)',
      diagnostics: { classes: [], styles: [], hierarchy: ['body', 'span'] },
    } satisfies MarkAnchor)
  })

  it('prefers the deeper wrapper when two wrappers are the same size', () => {
    const doc = parse('<html><body><span><span>nested text</span></span></body></html>')
    const [outer, inner] = [...doc.querySelectorAll('span')]
    stubRect(defined(outer), { left: 0, top: 0, width: 90, height: 20 })
    stubRect(defined(inner), { left: 0, top: 0, width: 90, height: 20 })
    expect(anchorInDocument(doc, 10, 10)?.selector).toBe('body > span:nth-of-type(1) > span:nth-of-type(1)')
  })

  it('keeps a wrapper that names itself instead of climbing out of it', () => {
    const doc = parse('<html><body><p>the <b id="lead">bold</b> word</p></body></html>')
    stubRect(defined(doc.querySelector('p')), { left: 0, top: 0, width: 400, height: 40 })
    stubRect(defined(doc.querySelector('#lead')), { left: 20, top: 0, width: 40, height: 20 })
    expect(anchorInDocument(doc, 30, 10)).toEqual({
      tag: 'b',
      bbox: [20, 0, 40, 20],
      id: 'lead',
      text: 'bold',
      selector: '#lead',
      diagnostics: { classes: [], styles: [], hierarchy: ['body', 'p', 'b#lead'] },
    } satisfies MarkAnchor)
  })

  it('carries no text for an element that has none', () => {
    const doc = parse('<html><body><img src="x.png"></body></html>')
    stubRect(defined(doc.querySelector('img')), { left: 0, top: 0, width: 120, height: 60 })
    expect(anchorInDocument(doc, 10, 10)).toEqual({
      tag: 'img',
      bbox: [0, 0, 120, 60],
      selector: 'body > img:nth-of-type(1)',
      diagnostics: { classes: [], styles: [], hierarchy: ['body', 'img'] },
    } satisfies MarkAnchor)
  })

  it('collapses whitespace and caps the text it carries', () => {
    const doc = parse(`<html><body><p>  word\n\n  ${'word '.repeat(40)}</p></body></html>`)
    stubRect(defined(doc.querySelector('p')), { left: 0, top: 0, width: 900, height: 40 })
    const anchor = defined(anchorInDocument(doc, 10, 10))
    // The same cap and the same collapsing the inline-SVG anchor applies, so one
    // quote reads the same whichever surface produced it.
    expect(anchor.text).toHaveLength(80)
    expect(anchor.text?.startsWith('word word')).toBe(true)
    expect(anchor.text).not.toContain('  ')
    expect(anchor.text).not.toContain('\n')
  })

  it('names nothing for a point over no element, or over an element with no box', () => {
    const doc = parse('<html><body><p>hi</p><span>invisible</span></body></html>')
    stubRect(defined(doc.querySelector('p')), { left: 0, top: 0, width: 100, height: 20 })
    expect(anchorInDocument(doc, 500, 900)).toBeUndefined()
    // The span keeps jsdom's own zero-size box, which is what a never-painted
    // element reports in a browser too.
    expect(anchorInDocument(doc, 0, 0)?.tag).toBe('p')
  })

  it('names nothing when there is no document to read, or no body in it', () => {
    expect(anchorInDocument(null, 1, 1)).toBeUndefined()
    expect(anchorInDocument(undefined, 1, 1)).toBeUndefined()
    // A document that is not HTML has no body at all.
    const xml = new DOMParser().parseFromString('<root><child/></root>', 'application/xml')
    expect(anchorInDocument(xml, 1, 1)).toBeUndefined()
  })

  it('names a deep element through every step of its path', () => {
    const doc = parse('<html><body><div><div><div><p>deep</p></div></div></div></body></html>')
    stubRect(defined(doc.querySelector('p')), { left: 0, top: 0, width: 40, height: 20 })
    expect(anchorInDocument(doc, 10, 10)?.selector)
      .toBe('body > div:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(1) > p:nth-of-type(1)')
  })
})

describe('quoting selected text in a rendered document', () => {
  interface StubRect {
    readonly left: number
    readonly top: number
    readonly width: number
    readonly height: number
  }
  interface StubRange {
    readonly text?: string
    readonly rects?: readonly StubRect[]
    readonly container: Node
  }

  function selection(state: { rangeCount?: number; isCollapsed?: boolean; range?: unknown }): { sel: unknown; removed: () => number } {
    let removed = 0
    return {
      sel: {
        rangeCount: state.rangeCount ?? 1,
        isCollapsed: state.isCollapsed ?? false,
        getRangeAt: () => state.range,
        removeAllRanges: () => { removed += 1 },
      },
      removed: () => removed,
    }
  }

  function withView(doc: Document, sel: unknown): Document {
    Object.defineProperty(doc, 'defaultView', {
      configurable: true,
      value: {
        getSelection: () => sel,
        getComputedStyle: () => ({ getPropertyValue: (property: string) => (property === 'display' ? 'block' : '') }),
      },
    })
    return doc
  }

  function stubRange(state: StubRange): unknown {
    return {
      toString: () => state.text ?? '',
      getClientRects: () => state.rects ?? [],
      commonAncestorContainer: state.container,
    }
  }

  it('names nothing without a document, a view, or a usable selection', () => {
    expect(quoteAnchorInDocument(null)).toBeUndefined()
    expect(quoteAnchorInDocument(undefined)).toBeUndefined()
    // A parsed document has no browsing context of its own.
    expect(quoteAnchorInDocument(parse('<p>x</p>'))).toBeUndefined()
    const doc = parse('<html><body><p>选中的文字</p></body></html>')
    expect(quoteAnchorInDocument(withView(doc, null))).toBeUndefined()
    expect(quoteAnchorInDocument(withView(doc, selection({ rangeCount: 0 }).sel))).toBeUndefined()
    expect(quoteAnchorInDocument(withView(doc, selection({ isCollapsed: true }).sel))).toBeUndefined()
  })

  it('names the block around the selection with per-line boxes and a cleaned quote', () => {
    const doc = parse('<html><body><article id="a"><p id="p1">第一句  第二句</p></article></body></html>')
    const p = defined(doc.querySelector('#p1'))
    const { sel, removed } = selection({
      range: stubRange({
        text: '  第一句\n   第二句  ',
        rects: [
          { left: 10, top: 20, width: 80, height: 16 },
          { left: 10, top: 36, width: 0, height: 16 },
          { left: 10, top: 36, width: 50, height: 16 },
        ],
        container: defined(p.firstChild),
      }),
    })
    const anchor = defined(quoteAnchorInDocument(withView(doc, sel)))
    expect(removed()).toBe(1)
    expect(anchor).toEqual({
      tag: 'p',
      bbox: [10, 20, 80, 32],
      id: 'p1',
      selector: '#p1',
      quote: '第一句 第二句',
      rects: [[10, 20, 80, 16], [10, 36, 50, 16]],
      diagnostics: { classes: [], styles: ['display: block'], hierarchy: ['body', 'article#a', 'p#p1'] },
    } satisfies MarkAnchor)
  })

  it('accepts an element as the common ancestor and caps the rects and quote it keeps', () => {
    const doc = parse('<html><body><section id="s"><p>内容</p></section></body></html>')
    const section = defined(doc.querySelector('#s'))
    const rects = Array.from({ length: 14 }, (_, index) => ({ left: 0, top: index * 10, width: 100, height: 10 }))
    const { sel } = selection({
      range: stubRange({ text: '字'.repeat(260), rects, container: section }),
    })
    const anchor = defined(quoteAnchorInDocument(withView(doc, sel)))
    expect(anchor.tag).toBe('section')
    expect(anchor.id).toBe('s')
    expect(anchor.selector).toBe('#s')
    expect(anchor.rects).toHaveLength(12)
    expect(anchor.bbox).toEqual([0, 0, 100, 120])
    expect(anchor.quote).toHaveLength(200)
  })

  it('names nothing for an empty quote, no laid-out boxes, or a body-less document', () => {
    const doc = parse('<html><body><p>文字</p></body></html>')
    const p = defined(doc.querySelector('p'))
    const { sel: blank } = selection({ range: stubRange({ text: ' \n ', rects: [{ left: 0, top: 0, width: 5, height: 5 }], container: p }) })
    expect(quoteAnchorInDocument(withView(doc, blank))).toBeUndefined()
    const { sel: empty } = selection({ range: stubRange({ text: '文字', rects: [{ left: 0, top: 0, width: 0, height: 5 }], container: p }) })
    expect(quoteAnchorInDocument(withView(doc, empty))).toBeUndefined()

    const xml = new DOMParser().parseFromString('<root><child>字</child></root>', 'application/xml')
    const child = defined(xml.querySelector('child'))
    const { sel } = selection({ range: stubRange({ text: '字', rects: [{ left: 0, top: 0, width: 5, height: 5 }], container: child }) })
    expect(quoteAnchorInDocument(withView(xml, sel))).toBeUndefined()
  })

  it('falls back to the body for a container that is not inside it, and names nothing for a detached text node', () => {
    const doc = parse('<html><body><p>文字</p></body></html>')
    const detached = doc.createElement('span')
    const { sel } = selection({ range: stubRange({ text: '字', rects: [{ left: 2, top: 3, width: 5, height: 5 }], container: detached }) })
    const anchor = defined(quoteAnchorInDocument(withView(doc, sel)))
    expect(anchor.tag).toBe('body')
    expect(anchor.selector).toBe('body')

    const orphan = doc.createTextNode('字')
    const { sel: orphanSelection } = selection({
      range: stubRange({ text: '字', rects: [{ left: 0, top: 0, width: 5, height: 5 }], container: orphan }),
    })
    expect(quoteAnchorInDocument(withView(doc, orphanSelection))).toBeUndefined()
  })
})
