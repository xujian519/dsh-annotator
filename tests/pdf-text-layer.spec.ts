/** PDF text-layer geometry and the text anchors drawn marks carry. */
import { describe, expect, it } from 'vitest'
import type { AnnotationMark, FigureBox } from '../src/shared/annotation'
import { PDF_QUOTE_CHARS, PDF_QUOTE_RECTS, spansFromText, textAnchorForMark, type PdfTextSpan } from '../src/client/pdf/text-layer'

/** One boxed span. */
function span(text: string, rect: FigureBox): PdfTextSpan {
  return { text, rect }
}

/** One arrow ending at the given point. */
function arrowAt(end: readonly [number, number]): AnnotationMark {
  return { id: 'a', kind: 'arrow', color: '#000', points: [[0, 0], end] }
}

describe('spansFromText', () => {
  it('places a styled text item in page units using its ascent and descent', () => {
    const spans = spansFromText(
      [{ str: '  Patent specification page 1  ', transform: [20, 0, 0, 20, 72, 752], width: 240.14, fontName: 'F1' }],
      [1, 0, 0, -1, 0, 842],
      { F1: { ascent: 0.718, descent: -0.207 } },
    )
    expect(spans).toHaveLength(1)
    const rect = spans[0]?.rect ?? [0, 0, 0, 0]
    expect(spans[0]?.text).toBe('Patent specification page 1')
    expect(rect[0]).toBeCloseTo(72, 5)
    expect(rect[1]).toBeCloseTo(75.64, 5)
    expect(rect[2]).toBeCloseTo(240.14, 5)
    expect(rect[3]).toBeCloseTo(18.5, 5)
  })

  it('uses default ascent/descent and partial styles, and handles vertical or rotated text', () => {
    const items = [
      { str: 'no-font', transform: [10, 0, 0, 10, 0, 100], width: 30 },
      { str: 'partial-a', transform: [10, 0, 0, 10, 0, 100], width: 30, fontName: 'A' },
      { str: 'partial-d', transform: [10, 0, 0, 10, 0, 100], width: 30, fontName: 'D' },
      { str: 'rotated', transform: [0, 20, -20, 0, 50, 50], width: 20 },
    ]
    const spans = spansFromText(items, [1, 0, 0, -1, 0, 100], { A: { ascent: 0.8 }, D: { descent: -0.2 } })
    expect(spans.map(entry => entry.text)).toEqual(['no-font', 'partial-a', 'partial-d', 'rotated'])
    expect(spans[0]?.rect[3]).toBeCloseTo(10, 5)
    expect(spans[1]?.rect[3]).toBeCloseTo(10.5, 5)
    expect(spans[2]?.rect[3]).toBeCloseTo(9.5, 5)
    // The rotated item's box is axis-aligned around its rotated text run.
    expect((spans[3]?.rect[2] ?? 0)).toBeGreaterThan(0)
    expect((spans[3]?.rect[3] ?? 0)).toBeGreaterThan(0)
  })

  it('skips blank, zero-width and degenerate text items', () => {
    const spans = spansFromText([
      { str: '   ', transform: [10, 0, 0, 10, 0, 100], width: 20 },
      { str: 'zero', transform: [10, 0, 0, 10, 0, 100], width: 0 },
      { str: 'flat', transform: [0, 0, 0, 10, 0, 100], width: 20 },
      { str: 'thin', transform: [10, 0, 0, 0, 0, 100], width: 20 },
      { str: 'kept', transform: [10, 0, 0, 10, 0, 100], width: 20 },
    ], [1, 0, 0, -1, 0, 100])
    expect(spans.map(entry => entry.text)).toEqual(['kept'])
  })
})

describe('textAnchorForMark', () => {
  const textRect: FigureBox = [10, 10, 20, 10]
  const words: readonly PdfTextSpan[] = [
    span('valve', [10, 10, 20, 10]),
    span('sleeve', [32, 10, 24, 10]),
    span('34', [60, 10, 8, 10]),
  ]

  it('returns no anchor for a mark with no points', () => {
    const empty: AnnotationMark = { id: 'e', kind: 'rect', color: '#000', points: [] }
    expect(textAnchorForMark(empty, words)).toBeUndefined()
  })

  it('anchors an arrow to the word under its endpoint with a small pointer tolerance', () => {
    expect(textAnchorForMark(arrowAt([15, 15]), words)).toEqual({
      kind: 'text',
      tag: 'text',
      bbox: textRect,
      quote: 'valve',
      rects: [textRect],
    })
    // Every miss direction: left, right, above, below.
    expect(textAnchorForMark(arrowAt([-100, 15]), words)).toBeUndefined()
    expect(textAnchorForMark(arrowAt([100, 15]), words)).toBeUndefined()
    expect(textAnchorForMark(arrowAt([15, -100]), words)).toBeUndefined()
    expect(textAnchorForMark(arrowAt([15, 100]), words)).toBeUndefined()
  })

  it('anchors a box or ellipse to every word it overlaps, in content order', () => {
    const box: AnnotationMark = { id: 'r', kind: 'rect', color: '#000', points: [[45, 30], [5, 5]] }
    expect(textAnchorForMark(box, words)).toEqual({
      kind: 'text',
      tag: 'text',
      bbox: [10, 10, 46, 10],
      quote: 'valve sleeve',
      rects: [[10, 10, 20, 10], [32, 10, 24, 10]],
    })
    const ellipse: AnnotationMark = { id: 'c', kind: 'ellipse', color: '#000', points: [[62, 0], [70, 30]] }
    expect(textAnchorForMark(ellipse, words)?.quote).toBe('34')
    // No horizontal overlap and no vertical overlap both name nothing.
    expect(textAnchorForMark(box, [span('far', [200, 10, 20, 10])])).toBeUndefined()
    expect(textAnchorForMark(box, [span('above', [10, -50, 20, 10])])).toBeUndefined()
  })

  it('caps the boxes and quote it carries and ignores empty spans', () => {
    const many = Array.from({ length: 14 }, (_, index) => span(`word-${index}-${'字'.repeat(30)}`, [0, index, 50, 1]))
    const anchor = textAnchorForMark({ id: 'r', kind: 'rect', color: '#000', points: [[0, 0], [60, 20]] }, many)
    expect(anchor?.rects).toHaveLength(PDF_QUOTE_RECTS)
    expect(anchor?.quote).toHaveLength(PDF_QUOTE_CHARS)
    expect(anchor?.bbox).toEqual([0, 0, 50, PDF_QUOTE_RECTS])
    expect(textAnchorForMark({ id: 'r', kind: 'rect', color: '#000', points: [[0, 0], [60, 20]] }, [span('', [0, 0, 50, 5])])).toBeUndefined()
  })
})
