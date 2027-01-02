/** The stored annotation document: validation, sidecar round trip, and the model-facing summary. */
import { createHash, randomBytes } from 'node:crypto'
import { chmod, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnnotationDocument, AnnotationMark, MarkKind } from '../src/shared/annotation'
import {
  ANNOTATION_VERSION,
  ANNOTATION_VERSION_V2,
  anchorDetail,
  anchorHeadline,
  annotatedPages,
  describeAnchorParts,
  describeDiagnostics,
  describeFigureScope,
  describeIntent,
  describeMark,
  describeMarkList,
  describeMarks,
  isMarkColor,
  markWidth,
  nativeObjName,
  pageFileSuffix,
} from '../src/shared/annotation'
import { fileDigest, readAnnotation, readAnnotationDocument, writeAnnotation } from '../src/host/store'
import { defined } from './dom'

// The rename, the cleanup and the retry delay are the boundaries the atomic replace leans on;
// each test decides how they behave, and everything else stays the real filesystem.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, rename: vi.fn(actual.rename), rm: vi.fn(actual.rm) }
})
vi.mock('node:timers/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:timers/promises')>()
  return { ...actual, setTimeout: vi.fn(actual.setTimeout) }
})

const document_: AnnotationDocument = {
  version: ANNOTATION_VERSION,
  figure: {
    address: 'dsh-resource://file/session/s1/fig1.svg',
    path: '/w/fig1.svg',
    mediaType: 'image/svg+xml',
    width: 400,
    height: 300,
    sha256: 'a'.repeat(64),
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  marks: [
    {
      id: 'm1',
      kind: 'arrow',
      color: '#e03131',
      points: [[300, 225], [100, 66]],
      text: '这个标号应指向滑套 34',
      anchor: { tag: 'g', title: '102', id: 'node102', text: '导柱', bbox: [40, 40, 120, 60] },
    },
    { id: 'm2', kind: 'pen', color: '#1971c2', points: [[1, 2], [3, 4], [5, 6]] },
    { id: 'm3', kind: 'ellipse', color: '#f08c00', points: [[10, 20], [30, 40]], text: '轮廓多余' },
    { id: 'm4', kind: 'rect', color: '#2f9e44', points: [[5, 5], [50, 60]] },
    { id: 'm5', kind: 'text', color: '#e03131', points: [[200, 200]], text: '图号应在正下方' },
  ],
  summary: '五处问题',
}

/** One document of a paged figure: pages instead of one measured surface. */
const paged = (overrides: Partial<AnnotationDocument['figure']> = {}): AnnotationDocument => ({
  ...document_,
  figure: {
    address: 'dsh-resource://file/session/s1/report.pdf',
    path: '/w/report.pdf',
    mediaType: 'application/pdf',
    sha256: 'c'.repeat(64),
    pageCount: 4,
    ...overrides,
  },
  marks: [
    { id: 'p1', kind: 'rect', color: '#1971c2', points: [[10, 20], [60, 90]], page: 1 },
    { id: 'p3', kind: 'arrow', color: '#e03131', points: [[1, 2], [3, 4]], text: '第三页', page: 3 },
  ],
})

describe('document validation', () => {
  it('accepts a document this plugin wrote', () => {
    const parsed = readAnnotationDocument(JSON.parse(JSON.stringify(document_)) as unknown)
    expect(parsed.marks).toHaveLength(5)
    expect(parsed.marks[0]?.anchor?.title).toBe('102')
  })

  it('rejects a wrong version, a missing figure field, and an unknown mark kind', () => {
    const wrongVersion = { ...document_, version: 2 }
    expect(() => readAnnotationDocument(wrongVersion)).toThrow(/version/)
    const missingSha = { ...document_, figure: { ...document_.figure, sha256: undefined } }
    expect(() => readAnnotationDocument(missingSha)).toThrow(/sha256/)
    const badKind = { ...document_, marks: [{ id: 'x', kind: 'stamp', color: '#000', points: [[0, 0]] }] }
    expect(() => readAnnotationDocument(badKind)).toThrow(/unknown kind/)
  })

  it('rejects a mark without coordinates and an anchor without a box', () => {
    expect(() => readAnnotationDocument({ ...document_, marks: [{ id: 'x', kind: 'pen', color: '#000', points: [] }] }))
      .toThrow(/coordinate pair/)
    expect(() => readAnnotationDocument({
      ...document_,
      marks: [{ id: 'x', kind: 'pen', color: '#000', points: [[0, 0]], anchor: { tag: 'g' } }],
    })).toThrow(/bbox/)
  })

  it('rejects a body that is not a document at all', () => {
    for (const value of [null, 'text', 7, true]) expect(() => readAnnotationDocument(value)).toThrow(/must be an object/)
    // An array is an object, so it reaches the version check instead.
    expect(() => readAnnotationDocument([])).toThrow(/version/)
  })

  it('rejects a document with no figure, no marks array, or a non-positive extent', () => {
    expect(() => readAnnotationDocument({ version: ANNOTATION_VERSION })).toThrow(/needs a figure/)
    expect(() => readAnnotationDocument({ ...document_, marks: 'none' })).toThrow(/marks array/)
    expect(() => readAnnotationDocument({
      ...document_,
      figure: { ...document_.figure, width: 'wide' },
    })).toThrow(/width must be a positive number/)
    expect(() => readAnnotationDocument({
      ...document_,
      figure: { ...document_.figure, height: Number.NaN },
    })).toThrow(/height must be a positive number/)
    expect(() => readAnnotationDocument({
      ...document_,
      figure: { ...document_.figure, width: 0 },
    })).toThrow(/width must be a positive number/)
  })

  it('rejects a malformed mark field by field', () => {
    const withMark = (mark: unknown): unknown => ({ ...document_, marks: [mark] })
    expect(() => readAnnotationDocument(withMark('mark'))).toThrow(/must be an object/)
    expect(() => readAnnotationDocument(withMark({ kind: 'pen', color: '#000', points: [[0, 0]] }))).toThrow(/needs an id/)
    expect(() => readAnnotationDocument(withMark({ id: '', kind: 'pen', color: '#000', points: [[0, 0]] }))).toThrow(/needs an id/)
    expect(() => readAnnotationDocument(withMark({ id: 'x', kind: 'pen', points: [[0, 0]] }))).toThrow(/needs a color/)
    expect(() => readAnnotationDocument(withMark({ id: 'x', kind: 'pen', color: 'red', points: [[0, 0]] }))).toThrow(/color must be a hex color/)
    expect(() => readAnnotationDocument(withMark({ id: 'x', kind: 'pen', color: '#fff"/><image/>', points: [[0, 0]] }))).toThrow(/color must be a hex color/)
    expect(() => readAnnotationDocument(withMark({ id: 'x', kind: 'pen', color: '#000', points: 'none' }))).toThrow(/coordinate pair/)
    expect(() => readAnnotationDocument(withMark({ id: 'x', kind: 'pen', color: '#000', points: [['a', 'b']] })))
      .toThrow(/coordinate pair/)
  })

  it('rejects a malformed anchor field by field', () => {
    const withAnchor = (anchor: unknown): unknown => ({
      ...document_,
      marks: [{ id: 'x', kind: 'pen', color: '#000', points: [[0, 0]], anchor }],
    })
    expect(() => readAnnotationDocument(withAnchor('anchor'))).toThrow(/anchor must be an object/)
    expect(() => readAnnotationDocument(withAnchor({ bbox: [0, 0, 1, 1] }))).toThrow(/needs a tag/)
  })

  it('validates the P2 locator and state fields, and caps what it stores', () => {
    const withMark = (mark: unknown): unknown => ({ ...document_, marks: [mark] })
    const base = { id: 'x', kind: 'pen', color: '#000', points: [[0, 0]] }
    const rects = [[0, 0, 40, 20], [0, 20, 30, 20]]
    const parsed = readAnnotationDocument(withMark({
      ...base,
      no: 7,
      intent: 'suggest',
      status: 'sent',
      sentAt: '2026-01-02T00:00:00.000Z',
      anchor: { tag: 'p', bbox: [0, 0, 40, 40], quote: '这段文字', rects },
    }))
    expect(defined(parsed.marks[0])).toMatchObject({
      no: 7,
      intent: 'suggest',
      status: 'sent',
      sentAt: '2026-01-02T00:00:00.000Z',
    })
    expect(defined(parsed.marks[0]).anchor).toEqual({ tag: 'p', bbox: [0, 0, 40, 40], quote: '这段文字', rects })
    const capped = readAnnotationDocument(withMark({
      ...base,
      anchor: { tag: 'p', bbox: [0, 0, 1, 1], quote: '字'.repeat(500) },
    }))
    expect(defined(defined(capped.marks[0]).anchor).quote).toHaveLength(400)
  })

  it('validates and caps optional element diagnostics', () => {
    const withAnchor = (anchor: unknown): unknown => ({
      ...document_,
      marks: [{ id: 'x', kind: 'pen', color: '#000', points: [[0, 0]], anchor }],
    })
    const diagnostics = {
      classes: Array.from({ length: 12 }, (_, i) => `c${i}`),
      styles: ['display: block', 'x'.repeat(200)],
      hierarchy: Array.from({ length: 8 }, () => 'div'),
    }
    const parsed = readAnnotationDocument(withAnchor({ tag: 'p', bbox: [0, 0, 1, 1], diagnostics }))
    const stored = defined(defined(parsed.marks[0]).anchor).diagnostics
    expect(stored?.classes).toHaveLength(12)
    expect(stored?.classes[0]).toBe('c0')
    expect(stored?.styles).toEqual(['display: block', 'x'.repeat(120)])
    expect(stored?.hierarchy).toHaveLength(8)
    const kept = readAnnotationDocument(withAnchor({
      tag: 'p', bbox: [0, 0, 1, 1], diagnostics: { classes: ['lead'], styles: [], hierarchy: ['body', 'p#lead'] },
    }))
    expect(defined(defined(kept.marks[0]).anchor).diagnostics).toEqual({
      classes: ['lead'], styles: [], hierarchy: ['body', 'p#lead'],
    })
  })

  it('rejects malformed diagnostics field by field', () => {
    const withAnchor = (anchor: unknown): unknown => ({
      ...document_,
      marks: [{ id: 'x', kind: 'pen', color: '#000', points: [[0, 0]], anchor }],
    })
    const base = { tag: 'p', bbox: [0, 0, 1, 1] }
    for (const diagnostics of ['none', null, [], 7]) {
      expect(() => readAnnotationDocument(withAnchor({ ...base, diagnostics }))).toThrow(/diagnostics must be an object/)
    }
    const list = (field: string, value: unknown): unknown => ({ ...base, diagnostics: { classes: [], styles: [], hierarchy: [], [field]: value } })
    expect(() => readAnnotationDocument(withAnchor({ ...base, diagnostics: { styles: [], hierarchy: [] } })))
      .toThrow(/diagnostics classes must be an array/)
    expect(() => readAnnotationDocument(withAnchor({ ...base, diagnostics: { classes: [], hierarchy: [] } })))
      .toThrow(/diagnostics styles must be an array/)
    expect(() => readAnnotationDocument(withAnchor({ ...base, diagnostics: { classes: [], styles: [] } })))
      .toThrow(/diagnostics hierarchy must be an array/)
    for (const field of ['classes', 'styles', 'hierarchy']) {
      expect(() => readAnnotationDocument(withAnchor(list(field, 'none')))).toThrow(/must be an array/)
      expect(() => readAnnotationDocument(withAnchor(list(field, Array.from({ length: 17 }, () => 'x'))))).toThrow(/at most 16 strings/)
      expect(() => readAnnotationDocument(withAnchor(list(field, ['ok', 7])))).toThrow(/must be an array/)
    }
  })

  it('rejects malformed P2 fields field by field', () => {
    const withMark = (mark: unknown): unknown => ({ ...document_, marks: [mark] })
    const base = { id: 'x', kind: 'pen', color: '#000', points: [[0, 0]] }
    const withAnchor = (anchor: unknown): unknown => withMark({ ...base, anchor })
    expect(() => readAnnotationDocument(withAnchor('anchor'))).toThrow(/anchor must be an object/)
    expect(() => readAnnotationDocument(withAnchor({ tag: 'p', bbox: [0, 0, 1, 1], quote: 7 }))).toThrow(/quote must be a string/)
    expect(() => readAnnotationDocument(withAnchor({ tag: 'p', bbox: [0, 0, 1, 1], rects: 'none' }))).toThrow(/rects must be/)
    expect(() => readAnnotationDocument(withAnchor({ tag: 'p', bbox: [0, 0, 1, 1], rects: [] }))).toThrow(/rects must be/)
    expect(() => readAnnotationDocument(withAnchor({
      tag: 'p', bbox: [0, 0, 1, 1], rects: Array.from({ length: 17 }, () => [0, 0, 1, 1]),
    }))).toThrow(/rects must be/)
    expect(() => readAnnotationDocument(withAnchor({ tag: 'p', bbox: [0, 0, 1, 1], rects: [[0, 0, 1]] }))).toThrow(/rects must be/)
    for (const no of [0, -1, 1.5, '2']) {
      expect(() => readAnnotationDocument(withMark({ ...base, no }))).toThrow(/no must be a positive integer/)
    }
    expect(() => readAnnotationDocument(withMark({ ...base, intent: 'rewrite' }))).toThrow(/unknown intent/)
    expect(() => readAnnotationDocument(withMark({ ...base, intent: 1 }))).toThrow(/unknown intent/)
    expect(() => readAnnotationDocument(withMark({ ...base, status: 'done' }))).toThrow(/unknown status/)
    expect(() => readAnnotationDocument(withMark({ ...base, status: false }))).toThrow(/unknown status/)
    expect(() => readAnnotationDocument(withMark({ ...base, sentAt: 5 }))).toThrow(/sentAt must be a string/)
  })

  it('accepts and validates the v3 width, bend and auto fields and the new kinds', () => {
    const withMark = (mark: unknown): unknown => ({ ...document_, marks: [mark] })
    const base = { id: 'x', kind: 'arrow', color: '#000', points: [[0, 0], [1, 1]] }
    const valid = readAnnotationDocument(withMark({ ...base, w: 'bold', auto: true }))
    expect(valid.marks[0]).toMatchObject({ w: 'bold', auto: true })
    const bent = readAnnotationDocument(withMark({
      ...base, points: [[0, 0], [5, 5], [10, 0]], bend: 'curve',
    }))
    expect(bent.marks[0]?.bend).toBe('curve')
    for (const mark of [
      { id: 'h', kind: 'highlight', color: '#eab308', points: [[0, 0], [1, 1]], w: 'fine' },
      { id: 'k', kind: 'mask', color: '#e03131', points: [[0, 0], [10, 10]], w: 'mid' },
    ]) expect(readAnnotationDocument(withMark(mark)).marks[0]?.kind).toBe(mark.kind)
    expect(() => readAnnotationDocument(withMark({ ...base, w: 'huge' }))).toThrow(/unknown width/)
    expect(() => readAnnotationDocument(withMark({ ...base, w: 2 }))).toThrow(/unknown width/)
    expect(() => readAnnotationDocument(withMark({ ...base, bend: 'zigzag' }))).toThrow(/unknown bend/)
    expect(() => readAnnotationDocument(withMark({
      ...base, points: [[0, 0], [5, 5], [10, 0]], bend: 1,
    }))).toThrow(/unknown bend/)
    expect(() => readAnnotationDocument(withMark({ ...base, bend: 'poly' }))).toThrow(/bend requires an arrow with three points/)
    expect(() => readAnnotationDocument(withMark({
      ...base, kind: 'rect', bend: 'poly',
    }))).toThrow(/bend requires an arrow with three points/)
    expect(() => readAnnotationDocument(withMark({ ...base, auto: 'yes' }))).toThrow(/auto must be a boolean/)
    expect(() => readAnnotationDocument(withMark({ ...base, auto: 1 }))).toThrow(/auto must be a boolean/)
  })

  it('accepts anchor kinds and Office rendered facts, and caps stored font lists', () => {
    const withAnchor = (anchor: unknown): unknown => ({
      ...document_,
      marks: [{ id: 'x', kind: 'pen', color: '#000', points: [[0, 0]], anchor }],
    })
    expect(defined(readAnnotationDocument(withAnchor({ kind: 'text', tag: 'text', bbox: [0, 0, 1, 1], quote: '字' })).marks[0]).anchor)
      .toEqual({ kind: 'text', tag: 'text', bbox: [0, 0, 1, 1], quote: '字' })
    expect(defined(readAnnotationDocument(withAnchor({ kind: 'element', tag: 'p', bbox: [0, 0, 1, 1] })).marks[0]).anchor)
      .toEqual({ kind: 'element', tag: 'p', bbox: [0, 0, 1, 1] })

    const rendered = { via: 'officeKit', generation: 'g1', sha256: 'c'.repeat(64), missingFonts: Array.from({ length: 40 }, (_, i) => `font-${i}`) }
    const parsed = readAnnotationDocument({ ...paged(), figure: { ...paged().figure, rendered } })
    expect(parsed.figure.rendered?.via).toBe('officeKit')
    expect(parsed.figure.rendered?.missingFonts).toHaveLength(32)
  })

  it('rejects malformed anchor kinds and Office rendered facts', () => {
    const withAnchor = (anchor: unknown): unknown => ({
      ...document_,
      marks: [{ id: 'x', kind: 'pen', color: '#000', points: [[0, 0]], anchor }],
    })
    expect(() => readAnnotationDocument(withAnchor({ kind: 'shape', tag: 'p', bbox: [0, 0, 1, 1] }))).toThrow(/anchor has unknown kind/)
    expect(() => readAnnotationDocument(withAnchor({ kind: 7, tag: 'p', bbox: [0, 0, 1, 1] }))).toThrow(/anchor has unknown kind/)
    const withRendered = (value: unknown): unknown => ({ ...paged(), figure: { ...paged().figure, rendered: value } })
    expect(() => readAnnotationDocument(withRendered('none'))).toThrow(/rendered must be an object/)
    expect(() => readAnnotationDocument(withRendered({ via: 'other', generation: 'g', sha256: 's', missingFonts: [] }))).toThrow(/rendered has unknown converter/)
    expect(() => readAnnotationDocument(withRendered({ via: 'officeKit', generation: '', sha256: 's', missingFonts: [] }))).toThrow(/rendered needs a generation/)
    expect(() => readAnnotationDocument(withRendered({ via: 'officeKit', generation: 'g', sha256: '', missingFonts: [] }))).toThrow(/rendered needs a sha256/)
    expect(() => readAnnotationDocument(withRendered({ via: 'officeKit', generation: 'g', sha256: 's', missingFonts: 'none' }))).toThrow(/missingFonts must be/)
    expect(() => readAnnotationDocument(withRendered({ via: 'officeKit', generation: 'g', sha256: 's', missingFonts: [1] }))).toThrow(/missingFonts must be/)
  })

  it('keeps an anchor that names itself by nothing but its tag', () => {
    const parsed = readAnnotationDocument({
      ...document_,
      marks: [{ id: 'x', kind: 'pen', color: '#000', points: [[0, 0]], anchor: { tag: 'g', bbox: [0, 0, 1, 1] } }],
    })
    expect(defined(parsed.marks[0]).anchor).toEqual({ tag: 'g', bbox: [0, 0, 1, 1] })
  })

  it('carries the selector a rendered document is located by, capped at what we write', () => {
    const withAnchor = (anchor: unknown): unknown => ({
      ...document_,
      marks: [{ id: 'x', kind: 'pen', color: '#000', points: [[0, 0]], anchor }],
    })
    const parsed = readAnnotationDocument(withAnchor({
      tag: 'p', bbox: [0, 0, 10, 10], text: '第二段', selector: '#s > p:nth-of-type(2)',
    }))
    expect(defined(parsed.marks[0]).anchor).toEqual({
      tag: 'p', bbox: [0, 0, 10, 10], text: '第二段', selector: '#s > p:nth-of-type(2)',
    })
    // An anchor beyond this is not one this plugin wrote.
    const long = `#s > ${'div:nth-of-type(1) > '.repeat(40)}p`
    const capped = readAnnotationDocument(withAnchor({ tag: 'p', bbox: [0, 0, 10, 10], selector: long }))
    expect(defined(capped.marks[0]).anchor?.selector).toHaveLength(400)
    expect(long.startsWith(defined(capped.marks[0]).anchor?.selector ?? '')).toBe(true)
  })

  it('fills the timestamps a partial document omits and drops an empty summary', () => {
    const partial = { ...document_, createdAt: undefined, updatedAt: undefined, summary: '' }
    const parsed = readAnnotationDocument(partial)
    expect(parsed.summary).toBeUndefined()
    expect(Number.isNaN(Date.parse(parsed.createdAt))).toBe(false)
    expect(parsed.createdAt).toBe(parsed.updatedAt)
  })

  it('keeps the first-created timestamp when only the update time is missing', () => {
    const parsed = readAnnotationDocument({ ...document_, updatedAt: undefined })
    expect(parsed.createdAt).toBe('2026-01-01T00:00:00.000Z')
    expect(Number.isNaN(Date.parse(parsed.updatedAt))).toBe(false)
  })
})

describe('a figure that has pages', () => {
  it('keeps its page count and every mark page', () => {
    const parsed = readAnnotationDocument(JSON.parse(JSON.stringify(paged())) as unknown)
    expect(parsed.figure.pageCount).toBe(4)
    expect(parsed.figure.width).toBeUndefined()
    expect(parsed.marks.map(mark => mark.page)).toEqual([1, 3])
  })

  it('refuses a document that is half a surface and half a document', () => {
    // One size without the other leaves a reader guessing the coordinate space.
    expect(() => readAnnotationDocument({ ...document_, figure: { ...document_.figure, height: undefined } }))
      .toThrow(/both its width and its height, or neither/)
    // A document with pages has no single size, and a single surface has no pages.
    expect(() => readAnnotationDocument({ ...paged(), figure: { ...paged().figure, width: 595, height: 842 } }))
      .toThrow(/cannot carry width and height/)
    expect(() => readAnnotationDocument({
      ...document_,
      marks: [{ id: 'x', kind: 'pen', color: '#000', points: [[0, 0]], page: 1 }],
    })).toThrow(/names a page, but its figure is one surface/)
  })

  it('refuses a page count or a page number that is not a whole page', () => {
    for (const value of [0, -1, 1.5, '3', null]) {
      expect(() => readAnnotationDocument({ ...paged(), figure: { ...paged().figure, pageCount: value } }))
        .toThrow(/pageCount must be a positive integer/)
      expect(() => readAnnotationDocument({
        ...paged(),
        marks: [{ id: 'x', kind: 'pen', color: '#000', points: [[0, 0]], page: value }],
      })).toThrow(/page must be a positive integer/)
    }
  })

  it('refuses a mark that lands outside the document', () => {
    expect(() => readAnnotationDocument({
      ...paged(),
      marks: [{ id: 'x', kind: 'pen', color: '#000', points: [[0, 0]], page: 5 }],
    })).toThrow(/is on page 5 of a 4-page document/)
  })

  it('lists the pages that carry marks, in order', () => {
    expect(annotatedPages(paged())).toEqual([1, 3])
    expect(annotatedPages(paged({ pageCount: 9 }))).toEqual([1, 3])
    expect(annotatedPages(document_)).toEqual([])
  })

  it('names the file suffix one page contributes to a name', () => {
    expect(pageFileSuffix(undefined)).toBe('')
    expect(pageFileSuffix(3)).toBe('.p3')
  })

  it('says how many pages the document has, in both languages', () => {
    expect(describeFigureScope(document_.figure, 'zh')).toBe('')
    expect(describeFigureScope(paged().figure, 'zh')).toBe('共 4 页')
    expect(describeFigureScope(paged().figure, 'en')).toBe('4 pages')
    // A document the browser has not measured yet carries no page count at all.
    const unmeasured = { ...paged().figure }
    delete (unmeasured as { pageCount?: number }).pageCount
    expect(describeFigureScope(unmeasured, 'zh')).toBe('')
  })
})

describe('sidecar round trip', () => {
  let directory: string
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'dsh-annotator-')) })
  afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

  it('writes both files next to the figure and reads the marks back', async () => {
    const figure = join(directory, 'fig1.svg')
    await writeFile(figure, '<svg/>')
    const saved = await writeAnnotation(figure, document_, { kind: 'image', bytes: new Uint8Array([1, 2, 3]) })
    expect(saved.wroteReview).toBe(true)
    expect(saved.paths.annotation).toBe(join(directory, 'fig1.svg.annot.json'))
    expect(saved.paths.review).toBe(join(directory, 'fig1.svg.annotated.png'))
    expect(await readFile(saved.paths.review)).toEqual(Buffer.from([1, 2, 3]))
    expect((await readAnnotation(figure))?.summary).toBe('五处问题')
  })

  it('writes a document of pages into one sidecar, and its annotated copy beside it', async () => {
    const figure = join(directory, 'report.pdf')
    await writeFile(figure, '%PDF-1.7')
    const forFigure = paged({ path: figure })
    const saved = await writeAnnotation(figure, forFigure, { kind: 'pdf', bytes: new Uint8Array([0x25, 0x50]) })
    expect(saved.paths.annotation).toBe(join(directory, 'report.pdf.annot.json'))
    expect(saved.paths.review).toBe(join(directory, 'report.pdf.annotated.pdf'))
    expect(await readFile(saved.paths.review)).toEqual(Buffer.from([0x25, 0x50]))
    expect(await readAnnotation(figure)).toMatchObject({ figure: { pageCount: 4 }, marks: [{ page: 1 }, { page: 3 }] })
  })

  it('refuses a review artifact whose kind contradicts the figure itself', async () => {
    const figure = join(directory, 'report.pdf')
    await writeFile(figure, '%PDF-1.7')
    await expect(writeAnnotation(figure, paged({ path: figure }), { kind: 'image', bytes: new Uint8Array([1]) }))
      .rejects.toThrow(/a \.pdf review artifact cannot be written from image bytes/)
  })

  it('writes no review artifact when the browser exported none', async () => {
    const figure = join(directory, 'fig1.svg')
    await writeFile(figure, '<svg/>')
    const saved = await writeAnnotation(figure, document_)
    expect(saved.wroteReview).toBe(false)
    await expect(readFile(saved.paths.review)).rejects.toThrow()
  })

  it('answers null for a missing and for an unreadable sidecar', async () => {
    const figure = join(directory, 'fig2.svg')
    await writeFile(figure, '<svg/>')
    expect(await readAnnotation(figure)).toBeNull()
    await writeFile(join(directory, 'fig2.svg.annot.json'), '{ not json')
    expect(await readAnnotation(figure)).toBeNull()
  })

  it('ignores a sidecar too large to be one this plugin wrote', async () => {
    const figure = join(directory, 'fig3.svg')
    await writeFile(figure, '<svg/>')
    await writeFile(join(directory, 'fig3.svg.annot.json'), `{"pad":"${'x'.repeat(5 * 1024 * 1024)}"}`)
    expect(await readAnnotation(figure)).toBeNull()
  })
})

describe('digesting a figure', () => {
  let directory: string
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'dsh-annotator-digest-')) })
  afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

  it('hashes the whole file, past one read chunk', async () => {
    const figure = join(directory, 'big.pdf')
    // Several megabytes: many 64 KiB reads, assembled into one digest.
    const bytes = randomBytes(3 * 1024 * 1024)
    await writeFile(figure, bytes)
    expect(await fileDigest(figure)).toBe(createHash('sha256').update(bytes).digest('hex'))
  })

  it('rejects for a figure that cannot be read', async () => {
    await expect(fileDigest(join(directory, 'missing.pdf'))).rejects.toThrow('ENOENT')
  })
})

describe('the atomic replace behind a save', () => {
  let directory: string
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'dsh-annotator-atomic-'))
    // The backoff is asserted by the delays asked for, not waited out.
    vi.mocked(delay).mockImplementation(async () => undefined)
  })
  afterEach(async () => {
    vi.mocked(rename).mockReset()
    vi.mocked(rm).mockReset()
    vi.mocked(delay).mockReset()
    await rm(directory, { recursive: true, force: true })
  })

  /** Run `body` with the process reporting Windows, and put the platform back afterwards. */
  async function onWindows(body: () => Promise<void>): Promise<void> {
    const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    try {
      await body()
    } finally {
      if (descriptor !== undefined) Object.defineProperty(process, 'platform', descriptor)
    }
  }

  /** A filesystem failure carrying only a code. */
  function failure(code: string): NodeJS.ErrnoException {
    return Object.assign(new Error(`${code}: something held the file`), { code })
  }

  /** What a directory holds, sorted so a comparison does not depend on the filesystem. */
  async function entries(): Promise<string[]> {
    return [...await readdir(directory)].sort()
  }

  it('leaves no temporary sibling once both files are written', async () => {
    const figure = join(directory, 'fig1.svg')
    await writeFile(figure, '<svg/>')
    await writeAnnotation(figure, document_, { kind: 'image', bytes: new Uint8Array([1]) })
    expect(await entries()).toEqual(['fig1.svg', 'fig1.svg.annot.json', 'fig1.svg.annotated.png'])
  })

  it('retries a rename Windows only held up for a moment, backing off as it goes', async () => {
    await onWindows(async () => {
      const figure = join(directory, 'fig1.svg')
      await writeFile(figure, '<svg/>')
      vi.mocked(rename)
        .mockRejectedValueOnce(failure('EPERM'))
        .mockRejectedValueOnce(failure('EBUSY'))
      await writeAnnotation(figure, document_)
      expect(vi.mocked(delay).mock.calls.map(call => call[0])).toEqual([20, 40])
      expect((await readAnnotation(figure))?.summary).toBe('五处问题')
      expect(await entries()).toEqual(['fig1.svg', 'fig1.svg.annot.json'])
    })
  })

  it('gives up after the bounded retries, removes the sibling, and keeps the old sidecar', async () => {
    await onWindows(async () => {
      const figure = join(directory, 'fig1.svg')
      await writeFile(figure, '<svg/>')
      await writeAnnotation(figure, document_)
      vi.mocked(rename).mockReset()
      vi.mocked(rename).mockRejectedValue(failure('EPERM'))
      await expect(writeAnnotation(figure, { ...document_, summary: '改过了' })).rejects.toThrow('EPERM')
      expect(vi.mocked(delay).mock.calls.map(call => call[0])).toEqual([20, 40, 80, 160, 200, 200, 200, 200])
      expect((await readAnnotation(figure))?.summary).toBe('五处问题')
      expect(await entries()).toEqual(['fig1.svg', 'fig1.svg.annot.json'])
    })
  })

  it('does not retry a rename that would fail for good on any platform', async () => {
    await onWindows(async () => {
      const figure = join(directory, 'fig1.svg')
      await writeFile(figure, '<svg/>')
      vi.mocked(rename).mockRejectedValue(failure('EIO'))
      await expect(writeAnnotation(figure, document_)).rejects.toThrow('EIO')
      expect(vi.mocked(delay)).not.toHaveBeenCalled()
      expect(await entries()).toEqual(['fig1.svg'])
    })
  })

  it('does not retry a rename whose failure names no code at all', async () => {
    await onWindows(async () => {
      const figure = join(directory, 'fig1.svg')
      await writeFile(figure, '<svg/>')
      vi.mocked(rename).mockRejectedValue(new Error('renamed by someone else'))
      await expect(writeAnnotation(figure, document_)).rejects.toThrow('renamed by someone else')
      expect(vi.mocked(delay)).not.toHaveBeenCalled()
      expect(await entries()).toEqual(['fig1.svg'])
    })
  })

  it('does not treat a Windows-only code as transient on another platform', async () => {
    const figure = join(directory, 'fig1.svg')
    await writeFile(figure, '<svg/>')
    vi.mocked(rename).mockRejectedValue(failure('EPERM'))
    await expect(writeAnnotation(figure, document_)).rejects.toThrow('EPERM')
    expect(vi.mocked(delay)).not.toHaveBeenCalled()
    expect(await entries()).toEqual(['fig1.svg'])
  })

  it('reports the rename failure even when the sibling cannot be removed', async () => {
    const figure = join(directory, 'fig1.svg')
    await writeFile(figure, '<svg/>')
    vi.mocked(rename).mockRejectedValue(failure('EIO'))
    vi.mocked(rm).mockRejectedValue(failure('EACCES'))
    await expect(writeAnnotation(figure, document_)).rejects.toThrow('EIO')
    expect(vi.mocked(rm)).toHaveBeenCalledTimes(1)
  })

  it('reports a refused write and leaves the directory as it was', async () => {
    const figure = join(directory, 'fig1.svg')
    await writeFile(figure, '<svg/>')
    await chmod(directory, 0o500)
    try {
      await expect(writeAnnotation(figure, document_)).rejects.toThrow('EACCES')
    } finally {
      await chmod(directory, 0o700)
    }
    expect(await entries()).toEqual(['fig1.svg'])
  })
})

describe('the per-page sidecars an earlier version wrote', () => {
  let directory: string
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'dsh-annotator-pages-')) })
  afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

  /** Write one page of the earlier version's own shape: a base-name file with a page suffix. */
  const writeLegacyPage = async (figure: string, page: number, mark: AnnotationMark, spelling = ''): Promise<void> => {
    const name = `${figure.slice(figure.lastIndexOf('/') + 1)}${spelling}`
    await writeFile(join(directory, `${name}.p${page}.annot.json`), JSON.stringify({
      ...document_,
      figure: { ...document_.figure, path: figure },
      marks: [mark],
    }))
  }

  it('reads them as one document whose marks name their page', async () => {
    const figure = join(directory, 'report.pdf')
    await writeFile(figure, '%PDF-1.7')
    await writeLegacyPage(figure, 3, { id: 'later', kind: 'rect', color: '#1971c2', points: [[1, 1], [2, 2]], text: '第三页' })
    await writeLegacyPage(figure, 1, { id: 'first', kind: 'pen', color: '#2f9e44', points: [[3, 3], [4, 4]] })
    const merged = defined(await readAnnotation(figure))
    expect(merged.marks.map(mark => [mark.page, mark.id])).toEqual([[1, 'first'], [3, 'later']])
    // The per-page files never recorded the document's real length; the highest page
    // found stands in until the browser half saves the document again.
    expect(merged.figure.pageCount).toBe(3)
    expect(merged.summary).toBe('五处问题')
    // The unified name is what a save writes, so this read is a courtesy, not a state.
    expect(defined(await readAnnotation(figure)).figure.path).toBe(figure)
  })

  it('also reads the spelling an even earlier version used', async () => {
    const figure = join(directory, 'report.pdf')
    await writeFile(figure, '%PDF-1.7')
    await writeLegacyPage(figure, 2, { id: 'old', kind: 'pen', color: '#2f9e44', points: [[1, 1], [2, 2]] }, 'legacy')
    // `reportlegacy.p2.annot.json` belongs to a differently named figure, so nothing matches.
    expect(await readAnnotation(figure)).toBeNull()
    await writeFile(join(directory, 'report.p2.annot.json'), JSON.stringify({
      ...document_,
      figure: { ...document_.figure, path: figure },
      marks: [{ id: 'old', kind: 'pen', color: '#2f9e44', points: [[1, 1], [2, 2]] }],
    }))
    expect(defined(await readAnnotation(figure)).marks.map(mark => mark.page)).toEqual([2])
  })

  it('keeps the earliest creation and the latest update of the pages it merged', async () => {
    const figure = join(directory, 'report.pdf')
    await writeFile(figure, '%PDF-1.7')
    const page = async (number: number, createdAt: string, updatedAt: string): Promise<void> => {
      await writeFile(join(directory, `report.pdf.p${number}.annot.json`), JSON.stringify({
        ...document_,
        figure: { ...document_.figure, path: figure },
        createdAt,
        updatedAt,
        marks: [{ id: `m${number}`, kind: 'pen', color: '#2f9e44', points: [[1, 1], [2, 2]] }],
      }))
    }
    await page(1, '2026-05-02T00:00:00.000Z', '2026-05-02T00:00:00.000Z')
    await page(2, '2026-01-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z')
    const merged = defined(await readAnnotation(figure))
    expect(merged.createdAt).toBe('2026-01-01T00:00:00.000Z')
    expect(merged.updatedAt).toBe('2026-06-01T00:00:00.000Z')
  })

  it('leaves the merged pages alone once the document has one sidecar', async () => {
    const figure = join(directory, 'report.pdf')
    await writeFile(figure, '%PDF-1.7')
    await writeFile(join(directory, 'report.pdf.annot.json'), JSON.stringify({ ...paged({ path: figure }), summary: '统一文档' }))
    await writeLegacyPage(figure, 1, { id: 'stale', kind: 'pen', color: '#2f9e44', points: [[1, 1], [2, 2]] })
    expect((await readAnnotation(figure))?.summary).toBe('统一文档')
  })

  it('does not read per-page files for a figure that never had pages', async () => {
    const figure = join(directory, 'fig1.svg')
    await writeFile(figure, '<svg/>')
    await writeLegacyPage(figure, 1, { id: 'x', kind: 'pen', color: '#2f9e44', points: [[1, 1], [2, 2]] })
    expect(await readAnnotation(figure)).toBeNull()
  })

  it('answers null when every page file belongs to another figure', async () => {
    const figure = join(directory, 'report.pdf')
    await writeFile(figure, '%PDF-1.7')
    await writeFile(join(directory, 'report.pdf.p1.annot.json'), JSON.stringify({
      ...document_,
      figure: { ...document_.figure, path: join(directory, 'other.pdf') },
    }))
    expect(await readAnnotation(figure)).toBeNull()
  })

  it('answers null when the directory cannot be listed', async () => {
    // A figure in a directory that is not there is the same answer as a figure with
    // no annotation: nothing to show, not a failure to open the preview.
    expect(await readAnnotation(join(directory, 'missing', 'report.pdf'))).toBeNull()
  })
})

describe('a sidecar written beside one figure in a shared workbench', () => {
  let directory: string
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'dsh-annotator-shared-')) })
  afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

  /** A v2 document: the shape the sibling annotator writes into the same workbench. */
  const v2Document = (figurePath: string): unknown => ({
    version: ANNOTATION_VERSION_V2,
    target: {
      kind: 'figure-svg',
      path: figurePath,
      relativePath: 'figures/fig9.svg',
      mediaType: 'image/svg+xml',
      width: 400,
      height: 300,
      sha256: 'd'.repeat(64),
    },
    createdAt: '2026-02-01T00:00:00.000Z',
    updatedAt: '2026-02-02T00:00:00.000Z',
    marks: [{
      id: 's1',
      kind: 'arrow',
      color: '#e03131',
      points: [[300, 225], [100, 66]],
      text: '这个标号应指向滑套 34',
      targetFingerprint: `sha256:${'d'.repeat(64)}`,
      anchor: { tag: 'g', title: '102', id: 'node102', nodeId: '102', ref: '34', text: '导柱', bbox: [40, 40, 120, 60] },
    }],
    summary: 'v2 总体说明',
  })

  it('reads a v2 document back in its own shape', async () => {
    const figure = join(directory, 'fig9.svg')
    await writeFile(figure, '<svg/>')
    await writeFile(join(directory, 'fig9.svg.annot.json'), JSON.stringify(v2Document(figure)))
    const stored = defined(await readAnnotation(figure))
    expect(stored.figure.path).toBe(figure)
    expect(stored.figure.sha256).toBe('d'.repeat(64))
    expect(stored.summary).toBe('v2 总体说明')
    expect(stored.marks).toHaveLength(1)
    expect(defined(stored.marks[0]).text).toBe('这个标号应指向滑套 34')
    // The figure's path stands in for the address v2 does not carry, and the fields
    // this plugin does not model are dropped rather than carried along as noise.
    expect(stored.figure.address).toBe(figure)
    expect(defined(stored.marks[0]).anchor)
      .toEqual({ tag: 'g', title: '102', id: 'node102', text: '导柱', bbox: [40, 40, 120, 60] })
  })

  it('reads the marks file earlier versions named after the base name alone', async () => {
    const figure = join(directory, 'fig10.svg')
    await writeFile(figure, '<svg/>')
    const forFigure = { ...document_, figure: { ...document_.figure, path: figure } }
    await writeFile(join(directory, 'fig10.annot.json'), JSON.stringify(forFigure))
    expect((await readAnnotation(figure))?.summary).toBe('五处问题')
  })

  it('prefers the current name when both names hold a document', async () => {
    const figure = join(directory, 'fig11.svg')
    await writeFile(figure, '<svg/>')
    const forFigure = { ...document_, figure: { ...document_.figure, path: figure } }
    await writeFile(join(directory, 'fig11.svg.annot.json'), JSON.stringify({ ...forFigure, summary: '当前名' }))
    await writeFile(join(directory, 'fig11.annot.json'), JSON.stringify({ ...forFigure, summary: '旧名' }))
    expect((await readAnnotation(figure))?.summary).toBe('当前名')
  })

  it('refuses a legacy sidecar that belongs to a figure of the same base name', async () => {
    const svg = join(directory, 'fig12.svg')
    const png = join(directory, 'fig12.png')
    await writeFile(svg, '<svg/>')
    await writeFile(png, 'png')
    // One legacy name, two figures: the document itself says which one it annotates.
    await writeFile(
      join(directory, 'fig12.annot.json'),
      JSON.stringify({ ...document_, figure: { ...document_.figure, path: png } }),
    )
    expect(await readAnnotation(svg)).toBeNull()
    expect((await readAnnotation(png))?.summary).toBe('五处问题')
  })

  it('answers null for a document it cannot recognize', async () => {
    const figure = join(directory, 'fig13.svg')
    await writeFile(figure, '<svg/>')
    const sidecar = join(directory, 'fig13.svg.annot.json')
    const bodies = [
      JSON.stringify({ version: 9 }),
      JSON.stringify(7),
      JSON.stringify(null),
      JSON.stringify({ version: ANNOTATION_VERSION_V2, target: 'figure' }),
      JSON.stringify({ version: ANNOTATION_VERSION_V2, target: null }),
    ]
    for (const body of bodies) {
      await writeFile(sidecar, body)
      expect(await readAnnotation(figure)).toBeNull()
    }
  })
})

describe('model-facing summary', () => {
  it('describes every mark kind as a numbered block with its geometry and note', () => {
    expect(describeMark(defined(document_.marks[0]), 0, 'zh'))
      .toBe('① [修改] 箭头 (300,225) → (100,66) → 元素标题「102」\n- 锚定：元素标题「102」 · 元素文字「导柱」 · id=node102\n- 说明：这个标号应指向滑套 34')
    expect(describeMark(defined(document_.marks[1]), 1, 'zh'))
      .toBe('② [修改] 手绘线（3 点）\n- 说明：（未写说明）')
    expect(describeMark(defined(document_.marks[2]), 2, 'zh'))
      .toBe('③ [修改] 椭圆 (10,20)-(30,40)\n- 说明：轮廓多余')
    expect(describeMark(defined(document_.marks[4]), 4, 'zh'))
      .toBe('⑤ [修改] 文字 位于 (200,200)\n- 说明：图号应在正下方')
    expect(describeMarks(document_, 'en')[2]).toContain('ellipse (10,20)-(30,40)')
    expect(describeMarks(document_, 'en')[2]).toContain('- note: 轮廓多余')
    expect(describeMarks(document_, 'en')[1]).toContain('- note: (no note)')
  })

  it('names the page each mark of a document sits on', () => {
    const marks = describeMarks(paged(), 'zh')
    expect(marks[0]).toBe('① [修改] 第 1 页 矩形 (10,20)-(60,90)\n- 说明：（未写说明）')
    expect(marks[1]).toBe('② [修改] 第 3 页 箭头 (1,2) → (3,4)\n- 说明：第三页')
    expect(describeMarks(paged(), 'en')[1]).toContain('page 3 arrow')
    expect(describeMarks(paged(), 'en')[0]).toContain('- note: (no note)')
  })

  it('names the element a mark on a rendered document points at', () => {
    const mark: AnnotationMark = {
      id: 'h1',
      kind: 'rect',
      color: '#e03131',
      points: [[10, 20], [60, 90]],
      text: '这段要改',
      anchor: {
        tag: 'p',
        bbox: [0, 0, 1024, 200],
        id: 'lead',
        text: '第一段',
        selector: '#lead',
      },
    }
    // The selector is what a reader of the source resolves the mark by, so it
    // travels with every anchor that has one.
    expect(describeMark(mark, 0, 'zh'))
      .toBe('① [修改] 矩形 (10,20)-(60,90) → 元素文字「第一段」\n- 锚定：元素文字「第一段」 · id=lead · 选择器 #lead\n- 说明：这段要改')
    expect(describeMark(mark, 0, 'en')).toContain('selector #lead')
    expect(describeMark(mark, 0, 'en')).toContain('element text "第一段"')
    // An anchor with nothing but a tag still names the element it points at.
    const bare: AnnotationMark = { ...mark, anchor: { tag: 'p', bbox: [0, 0, 1, 1] } }
    expect(describeMark(bare, 0, 'zh')).toBe('① [修改] 矩形 (10,20)-(60,90) → <p>\n- 锚定：<p>\n- 说明：这段要改')
  })

  it('splits anchor facts for headings and full locator lines in both languages', () => {
    const anchor = { tag: 'g', title: '102', text: '导柱', id: 'n1', selector: '#n1', bbox: [0, 0, 1, 1] as const }
    expect(describeAnchorParts(anchor, 'zh')).toEqual(['元素标题「102」', '元素文字「导柱」', 'id=n1', '选择器 #n1'])
    expect(describeAnchorParts(anchor, 'en')).toEqual(['element title "102"', 'element text "导柱"', 'id=n1', 'selector #n1'])
    expect(describeAnchorParts({ tag: 'g', bbox: [0, 0, 1, 1] }, 'zh')).toEqual(['<g>'])
    expect(anchorHeadline(anchor, 'zh')).toBe('元素标题「102」')
    expect(anchorDetail(anchor, 'zh')).toBe('元素标题「102」 · 元素文字「导柱」 · id=n1 · 选择器 #n1')
    expect(anchorHeadline(anchor, 'en')).toBe('element title "102"')
    const quoted = { tag: 'p', quote: '第一句', rects: [[0, 0, 10, 10]] as const, bbox: [0, 0, 10, 10] as const }
    expect(describeAnchorParts(quoted, 'zh')).toEqual(['引文「第一句」'])
    expect(describeAnchorParts(quoted, 'en')).toEqual(['quote "第一句"'])
    expect(describeIntent('fix', 'zh')).toBe('修改')
    expect(describeIntent('suggest', 'zh')).toBe('建议')
    expect(describeIntent('question', 'zh')).toBe('疑问')
    expect(describeIntent('question', 'en')).toBe('question')
  })

  it('keeps sent and resolved state on older and newer marks', () => {
    const withState: AnnotationMark = { id: 'a', kind: 'rect', color: '#000', points: [[0, 0], [1, 1]], no: 4, intent: 'question', status: 'sent' }
    const resolved: AnnotationMark = { ...withState, id: 'b', status: 'resolved' }
    expect(describeMarks({ ...document_, marks: [withState, resolved] }, 'zh')).toHaveLength(1)
    expect(describeMarks({ ...document_, marks: [withState, resolved] }, 'zh')[0]).toContain('④ [疑问]')
    expect(describeMarkList([withState, resolved], 'en')).toBe('④ [question] rectangle (0,0)-(1,1)\n- note: (no note)')
  })

  it('numbers past ten without inventing symbols', () => {
    const many = Array.from({ length: 11 }, (_, index) => ({
      id: `m${index}`, kind: 'text' as const, color: '#000', points: [[index, index]] as const,
    }))
    expect(describeMark(defined(many[10]), 10, 'zh').startsWith('11.')).toBe(true)
  })

  it('describes highlights, masks and bent arrows in both languages', () => {
    const mark = (overrides: Partial<AnnotationMark>): AnnotationMark => ({
      id: 'v', kind: 'arrow', color: '#000', points: [[1, 2], [3, 4], [5, 6]], ...overrides,
    })
    expect(describeMark(mark({ kind: 'highlight', points: [[0, 0], [1, 1]] }), 0, 'zh'))
      .toBe('① [修改] 高亮（2 点）\n- 说明：（未写说明）')
    expect(describeMark(mark({ kind: 'highlight', points: [[0, 0]] }), 0, 'en'))
      .toBe('① [fix] highlight (1 points)\n- note: (no note)')
    expect(describeMark(mark({ kind: 'mask', points: [[1, 2], [7, 8]] }), 0, 'zh'))
      .toBe('① [修改] 遮挡 (1,2)-(7,8)\n- 说明：（未写说明）')
    expect(describeMark(mark({ kind: 'mask', points: [[1, 2], [7, 8]] }), 0, 'en'))
      .toBe('① [fix] mask (1,2)-(7,8)\n- note: (no note)')
    expect(describeMark(mark({ kind: 'mask', points: [[1, 2]] }), 0, 'zh')).toContain('遮挡\n')
    expect(describeMark(mark({ kind: 'mask', points: [] }), 0, 'en')).toContain('mask\n')
    expect(describeMark(mark({ bend: 'curve', points: [[1, 2], [3, 0], [5, 4]] }), 0, 'zh'))
      .toBe('① [修改] 箭头 (1,2) → (3,0) → (5,4)（曲线）\n- 说明：（未写说明）')
    expect(describeMark(mark({ bend: 'poly', points: [[1, 2], [3, 0], [5, 4]] }), 0, 'en'))
      .toBe('① [fix] arrow (1,2) → (3,0) → (5,4) (polyline)\n- note: (no note)')
    expect(describeMark(mark({ bend: 'curve', points: [[1, 2], [3, 0], [5, 4]] }), 0, 'en')).toContain('(curve)')
    expect(describeMark(mark({ bend: 'poly', points: [[1, 2], [3, 0], [5, 4]] }), 0, 'zh')).toContain('（折线）')
    // A stored bend on a two-point arrow is ignored; it still reads as a straight arrow.
    expect(describeMark(mark({ bend: 'poly', points: [[1, 2], [5, 4]] }), 0, 'zh'))
      .toBe('① [修改] 箭头 (1,2) → (5,4)\n- 说明：（未写说明）')
  })

  it('maps widths to their legacy default and kinds to native PDF object names', () => {
    expect(isMarkColor('#e5484d')).toBe(true)
    expect(isMarkColor('#000')).toBe(true)
    expect(isMarkColor('#abcd')).toBe(true)
    expect(isMarkColor('#aabbccdd')).toBe(true)
    expect(isMarkColor('red')).toBe(false)
    expect(isMarkColor('#12345')).toBe(false)
    expect(isMarkColor(7)).toBe(false)
    expect(markWidth({ id: 'a', kind: 'pen', color: '#000', points: [[0, 0]] })).toBe('mid')
    expect(markWidth({ id: 'a', kind: 'pen', color: '#000', points: [[0, 0]], w: 'fine' })).toBe('fine')
    expect(markWidth({ id: 'a', kind: 'pen', color: '#000', points: [[0, 0]], w: 'bold' })).toBe('bold')
    const named = (kind: MarkKind, extra: Partial<AnnotationMark> = {}): AnnotationMark =>
      ({ id: 'n', kind, color: '#000', points: [[0, 0], [1, 1]], ...extra })
    expect(nativeObjName(named('arrow'))).toBe('/Line（箭头外观流）')
    expect(nativeObjName(named('arrow', { bend: 'poly', points: [[0, 0], [5, 5], [10, 0]] }))).toBe('/Ink（箭头外观流）')
    expect(nativeObjName(named('arrow', { bend: 'curve', points: [[0, 0], [5, 5], [10, 0]] }))).toBe('/Ink（箭头外观流）')
    expect(nativeObjName(named('arrow', { bend: 'poly' }))).toBe('/Line（箭头外观流）')
    expect(nativeObjName(named('rect'))).toBe('/Square')
    expect(nativeObjName(named('ellipse'))).toBe('/Circle')
    expect(nativeObjName(named('pen'))).toBe('/Ink')
    expect(nativeObjName(named('text'))).toBe('/FreeText')
    expect(nativeObjName(named('highlight'))).toBe('/Ink（高亮外观流）')
    expect(nativeObjName(named('mask'))).toBe('/Square（实心填充）')
  })

  it('names a shape without geometry when the mark carries too few points', () => {
    // The wire format only requires one point, so a half-drawn shape is a state
    // the summary has to survive rather than a caller error.
    const one = (kind: MarkKind): AnnotationMark => ({ id: 'b', kind, color: '#000', points: [[1, 1]] })
    const none = (kind: MarkKind): AnnotationMark => ({ id: 'b', kind, color: '#000', points: [] })
    expect(describeMark(one('arrow'), 0, 'zh')).toBe('① [修改] 箭头\n- 说明：（未写说明）')
    expect(describeMark(one('rect'), 0, 'zh')).toBe('① [修改] 矩形\n- 说明：（未写说明）')
    expect(describeMark(one('ellipse'), 0, 'en')).toBe('① [fix] ellipse\n- note: (no note)')
    expect(describeMark(none('arrow'), 0, 'en')).toBe('① [fix] arrow\n- note: (no note)')
    expect(describeMark(none('rect'), 0, 'en')).toBe('① [fix] rectangle\n- note: (no note)')
    expect(describeMark(none('ellipse'), 0, 'zh')).toBe('① [修改] 椭圆\n- 说明：（未写说明）')
    expect(describeMark(none('text'), 0, 'zh')).toBe('① [修改] 文字\n- 说明：（未写说明）')
    expect(describeMark(none('text'), 0, 'en')).toBe('① [fix] text\n- note: (no note)')
  })

  it('names an anchor by whatever it knows: title, text, id, or just the tag', () => {
    const withAnchor = (anchor: AnnotationMark['anchor']): string =>
      describeMark({ id: 'a', kind: 'rect', color: '#000', points: [[0, 0], [1, 1]], ...(anchor === undefined ? {} : { anchor }) }, 0, 'zh')
    expect(withAnchor({ tag: 'g', bbox: [0, 0, 1, 1] })).toBe('① [修改] 矩形 (0,0)-(1,1) → <g>\n- 锚定：<g>\n- 说明：（未写说明）')
    expect(withAnchor({ tag: 'g', id: 'n1', bbox: [0, 0, 1, 1] })).toContain('- 锚定：id=n1')
    expect(withAnchor({ tag: 'text', text: '导柱', bbox: [0, 0, 1, 1] })).toContain('- 锚定：元素文字「导柱」')
    expect(withAnchor({ tag: 'g', title: '102', bbox: [0, 0, 1, 1] })).toContain('- 锚定：元素标题「102」')
    expect(withAnchor(undefined)).toBe('① [修改] 矩形 (0,0)-(1,1)\n- 说明：（未写说明）')
  })

  it('formats element diagnostics only when the reader opts in', () => {
    const diagnostics = {
      classes: ['lead', 'big'],
      styles: ['display: block', 'font-size: 14px'],
      hierarchy: ['body', 'section#s', 'p#lead.lead.big'],
    }
    const mark: AnnotationMark = {
      id: 'd1', kind: 'rect', color: '#e03131', points: [[0, 0], [10, 10]], text: '这里改',
      anchor: { tag: 'p', bbox: [0, 0, 10, 10], id: 'lead', diagnostics },
    }
    const anchor = defined(mark.anchor)
    const detail = '类 lead big · 样式 display: block; font-size: 14px · 层级 body > section#s > p#lead.lead.big'
    expect(describeDiagnostics(anchor, 'zh')).toBe(detail)
    expect(describeDiagnostics(anchor, 'en')).toBe('classes lead big · styles display: block; font-size: 14px · hierarchy body > section#s > p#lead.lead.big')
    expect(describeDiagnostics({ tag: 'p', bbox: [0, 0, 1, 1] }, 'zh')).toBeUndefined()
    expect(describeDiagnostics({ tag: 'p', bbox: [0, 0, 1, 1], diagnostics: { classes: [], styles: [], hierarchy: [] } }, 'zh')).toBeUndefined()
    expect(describeDiagnostics({ tag: 'p', bbox: [0, 0, 1, 1], diagnostics: { classes: ['a'], styles: [], hierarchy: [] } }, 'zh')).toBe('类 a')
    expect(describeDiagnostics({ tag: 'p', bbox: [0, 0, 1, 1], diagnostics: { classes: [], styles: ['display: block'], hierarchy: [] } }, 'en')).toBe('styles display: block')
    expect(describeDiagnostics({ tag: 'p', bbox: [0, 0, 1, 1], diagnostics: { classes: [], styles: [], hierarchy: ['body'] } }, 'zh')).toBe('层级 body')
    expect(describeDiagnostics({ tag: 'p', bbox: [0, 0, 1, 1], diagnostics: { classes: [], styles: [], hierarchy: ['body'] } }, 'en')).toBe('hierarchy body')
    expect(describeDiagnostics({ tag: 'p', bbox: [0, 0, 1, 1], diagnostics: { classes: [], styles: ['display: block'], hierarchy: [] } }, 'zh')).toBe('样式 display: block')
    expect(describeMark(mark, 0, 'zh')).not.toContain('诊断')
    expect(describeMark(mark, 0, 'zh', true))
      .toBe(`① [修改] 矩形 (0,0)-(10,10) → id=lead\n- 锚定：id=lead\n- 诊断：${detail}\n- 说明：这里改`)
    expect(describeMark(mark, 0, 'en', true)).toContain('- diagnostics: classes lead big')
    const plain: AnnotationMark = { ...mark, anchor: { tag: 'p', bbox: [0, 0, 10, 10] } }
    expect(describeMark(plain, 0, 'zh', true)).not.toContain('诊断')
    const unanchored: AnnotationMark = { id: 'u', kind: 'rect', color: '#000', points: [[0, 0], [1, 1]] }
    expect(describeMark(unanchored, 0, 'zh', true)).toBe('① [修改] 矩形 (0,0)-(1,1)\n- 说明：（未写说明）')
    expect(describeMarks({ ...document_, marks: [mark] }, 'zh', true)[0]).toContain('- 诊断：')
    expect(describeMarkList([mark], 'en', true)).toContain('- diagnostics: classes lead big')
  })

  it('joins a mark list for the copy action, and answers empty for no marks', () => {
    expect(describeMarkList(document_.marks.slice(0, 2), 'zh')).toBe(
      '① [修改] 箭头 (300,225) → (100,66) → 元素标题「102」\n- 锚定：元素标题「102」 · 元素文字「导柱」 · id=node102\n- 说明：这个标号应指向滑套 34\n\n② [修改] 手绘线（3 点）\n- 说明：（未写说明）',
    )
    expect(describeMarkList([], 'en')).toBe('')
  })
})
