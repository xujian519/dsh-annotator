/** Draft storage: validation, storage failures, and hash-bound recovery. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnnotationMark } from '../src/shared/annotation'
import {
  DRAFT_KEY_PREFIX,
  clearDraft,
  createDraft,
  draftKey,
  draftSignature,
  localDraftStorage,
  parseDraft,
  readDraft,
  writeDraft,
  type DraftStorage,
} from '../src/client/draft-storage'

const SHA = 'a'.repeat(64)

function mark(overrides: Partial<AnnotationMark> = {}): AnnotationMark {
  return {
    id: 'm1',
    kind: 'rect',
    color: '#e5484d',
    points: [[1, 2], [30, 40]],
    ...overrides,
  }
}

function record(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1,
    sha256: SHA,
    marks: [mark()],
    summary: '',
    savedAt: '2026-12-28T00:00:00.000Z',
    ...overrides,
  }
}

function rawWithMark(patch: Record<string, unknown>): string {
  return JSON.stringify(record({ marks: [{ ...mark(), ...patch }] }))
}

function memoryStorage(): DraftStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value) },
    removeItem: (key) => { map.delete(key) },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('draft keys and signatures', () => {
  it('builds one key per document under the versioned prefix', () => {
    expect(draftKey('dsh-resource://file/session/s1/a.png')).toBe(`${DRAFT_KEY_PREFIX}dsh-resource://file/session/s1/a.png`)
    expect(draftKey('')).toBe(DRAFT_KEY_PREFIX)
  })

  it('signs the summary and the marks together', () => {
    expect(draftSignature([mark()], 'note')).toBe(JSON.stringify(['note', [mark()]]))
    expect(draftSignature([], '')).not.toBe(draftSignature([mark()], ''))
  })

  it('stamps new records with the current time and keeps the page only when given', () => {
    const before = Date.now()
    const plain = createDraft(SHA, [mark()], 'note')
    const paged = createDraft(SHA, [mark({ page: 2 })], 'note', 2)
    expect(plain.v).toBe(1)
    expect(plain).toMatchObject({ sha256: SHA, summary: 'note', marks: [mark()] })
    expect(plain.page).toBeUndefined()
    expect(Date.parse(plain.savedAt)).toBeGreaterThanOrEqual(before)
    expect(paged.page).toBe(2)
  })
})

describe('parsing stored drafts', () => {
  it('accepts a valid record with every optional field and fills older defaults', () => {
    const full = mark({
      kind: 'arrow',
      points: [[0, 0], [10, 20], [30, 0]],
      bend: 'curve',
      w: 'bold',
      auto: true,
      text: 'go',
      no: 3,
      intent: 'question',
      status: 'sent',
      page: 2,
      anchor: { tag: 'div', bbox: [1, 2, 30, 40] },
    })
    const parsed = parseDraft(JSON.stringify(record({ marks: [full], page: 2 })))
    expect(parsed).not.toBeNull()
    expect(parsed?.page).toBe(2)
    expect(parsed?.marks[0]).toEqual({ ...full, no: 3, intent: 'question', status: 'sent' })

    const minimal = parseDraft(JSON.stringify(record()))
    expect(minimal?.marks[0]).toEqual({ ...mark(), no: 1, intent: 'fix', status: 'open' })
    expect(minimal?.page).toBeUndefined()
  })

  it.each([
    ['malformed JSON', '{'],
    ['a non-record value', 'null'],
    ['an array', '[]'],
    ['another version', JSON.stringify(record({ v: 2 }))],
    ['a non-string hash', JSON.stringify(record({ sha256: 7 }))],
    ['an empty hash', JSON.stringify(record({ sha256: '' }))],
    ['a non-string summary', JSON.stringify(record({ summary: 7 }))],
    ['a missing timestamp', JSON.stringify({ ...record(), savedAt: undefined })],
    ['a non-string timestamp', JSON.stringify(record({ savedAt: 7 }))],
    ['an empty timestamp', JSON.stringify(record({ savedAt: '' }))],
    ['non-array marks', JSON.stringify(record({ marks: 'none' }))],
    ['a non-record mark', JSON.stringify(record({ marks: [null] }))],
    ['a non-string id', rawWithMark({ id: 1 })],
    ['an empty id', rawWithMark({ id: '' })],
    ['a non-string kind', rawWithMark({ kind: 1 })],
    ['an unknown kind', rawWithMark({ kind: 'star' })],
    ['a non-string color', rawWithMark({ color: 1 })],
    ['an empty color', rawWithMark({ color: '' })],
    ['a non-hex color', rawWithMark({ color: 'red' })],
    ['an injected color', rawWithMark({ color: '#fff"/><image/>' })],
    ['non-array points', rawWithMark({ points: 'x' })],
    ['zero points', rawWithMark({ points: [] })],
    ['a malformed point', rawWithMark({ points: [[1, 2], [3]] })],
    ['a non-numeric point coordinate', rawWithMark({ points: [[1, '2']] })],
    ['a non-string text', rawWithMark({ text: 1 })],
    ['a fractional page', rawWithMark({ page: 1.5 })],
    ['a zero page', rawWithMark({ page: 0 })],
    ['a string mark number', rawWithMark({ no: '1' })],
    ['a zero mark number', rawWithMark({ no: 0 })],
    ['a non-string intent', rawWithMark({ intent: 1 })],
    ['an unknown intent', rawWithMark({ intent: 'maybe' })],
    ['a non-string status', rawWithMark({ status: 1 })],
    ['an unknown status', rawWithMark({ status: 'done' })],
    ['a non-string width', rawWithMark({ w: 1 })],
    ['an unknown width', rawWithMark({ w: 'huge' })],
    ['a non-boolean auto flag', rawWithMark({ auto: 'yes' })],
    ['a non-string sentAt', rawWithMark({ sentAt: 1 })],
    ['a non-string bend', rawWithMark({ bend: 1, kind: 'arrow', points: [[0, 0], [1, 1], [2, 0]] })],
    ['an unknown bend', rawWithMark({ bend: 'zigzag', kind: 'arrow', points: [[0, 0], [1, 1], [2, 0]] })],
    ['a bend on a two-point arrow', rawWithMark({ bend: 'poly', kind: 'arrow', points: [[0, 0], [1, 1]] })],
    ['a bend on a non-arrow', rawWithMark({ bend: 'poly', kind: 'rect', points: [[0, 0], [1, 1], [2, 0]] })],
    ['a non-record anchor', rawWithMark({ anchor: 'top' })],
    ['an anchor without a tag', rawWithMark({ anchor: { bbox: [1, 2, 3, 4] } })],
    ['an anchor with a short box', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3] } })],
    ['an anchor with an unknown kind', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], kind: 'face' } })],
    ['an anchor with a non-string id', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], id: 1 } })],
    ['an anchor with a non-string title', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], title: 1 } })],
    ['an anchor with a non-string text', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], text: 1 } })],
    ['an anchor with a non-string selector', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], selector: 1 } })],
    ['an anchor with a non-string quote', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], quote: 1 } })],
    ['an anchor with non-array rects', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], rects: 'x' } })],
    ['an anchor with empty rects', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], rects: [] } })],
    ['an anchor with too many rects', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], rects: Array.from({ length: 17 }, () => [1, 2, 3, 4]) } })],
    ['an anchor with a malformed rect', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], rects: [[1, 2, 3]] } })],
    ['an anchor with non-record diagnostics', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], diagnostics: 'x' } })],
    ['an anchor with non-list classes', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], diagnostics: { classes: 'a', styles: [], hierarchy: [] } } })],
    ['an anchor with a non-string style', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], diagnostics: { classes: [], styles: [1], hierarchy: [] } } })],
    ['an anchor with too many hierarchy entries', rawWithMark({ anchor: { tag: 'div', bbox: [1, 2, 3, 4], diagnostics: { classes: [], styles: [], hierarchy: Array.from({ length: 17 }, () => 'div') } } })],
    ['an invalid top-level page', JSON.stringify(record({ page: '2' }))],
  ])('rejects %s', (_name, raw) => {
    expect(parseDraft(raw)).toBeNull()
  })

  it('accepts a complete anchor with optional strings, rects and diagnostics', () => {
    const anchor = {
      kind: 'text', tag: 'div', id: 'a', title: 't', text: 'x', selector: '#a',
      quote: 'q', bbox: [1, 2, 3, 4], rects: [[1, 2, 3, 4]],
      diagnostics: { classes: ['a'], styles: ['display: block'], hierarchy: ['body', 'div'] },
    }
    const parsed = parseDraft(rawWithMark({ anchor }))
    expect(parsed?.marks[0]?.anchor).toEqual(anchor)
  })

  it('rejects a non-finite coordinate', () => {
    const raw = JSON.stringify(record()).replace('[[1,2],[30,40]]', '[[1,2],[30,1e999]]')
    expect(parseDraft(raw)).toBeNull()
  })
})

describe('local storage access', () => {
  it('reaches the browser storage when present, and null when it is missing or denied', () => {
    expect(localDraftStorage()).toBeNull()
    const storage = memoryStorage()
    vi.stubGlobal('localStorage', storage)
    expect(localDraftStorage()).toBe(storage)
    vi.stubGlobal('localStorage', undefined)
    expect(localDraftStorage()).toBeNull()
    vi.unstubAllGlobals()

    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: () => { throw new Error('denied') },
    })
    expect(localDraftStorage()).toBeNull()
    if (original !== undefined) Object.defineProperty(globalThis, 'localStorage', original)
  })
})

describe('reading, writing and clearing drafts', () => {
  it('reports unavailable storage without throwing', () => {
    expect(readDraft('addr', SHA, null)).toEqual({ state: 'unavailable' })
    expect(writeDraft('addr', createDraft(SHA, [], ''), null)).toBe(false)
    expect(() => { clearDraft('addr', null) }).not.toThrow()
  })

  it('reports unavailable when storage throws on read', () => {
    const throwing: DraftStorage = {
      getItem: () => { throw new Error('denied') },
      setItem: () => {},
      removeItem: () => {},
    }
    expect(readDraft('addr', SHA, throwing)).toEqual({ state: 'unavailable' })
  })

  it('returns none when nothing is stored', () => {
    expect(readDraft('addr', SHA, memoryStorage())).toEqual({ state: 'none' })
  })

  it('returns a matching draft normalized', () => {
    const storage = memoryStorage()
    const draft = createDraft(SHA, [mark()], 'note', 2)
    expect(writeDraft('addr', draft, storage)).toBe(true)
    const outcome = readDraft('addr', SHA, storage)
    expect(outcome.state).toBe('match')
    if (outcome.state === 'match') {
      expect(outcome.draft.marks[0]?.no).toBe(1)
      expect(outcome.draft.page).toBe(2)
    }
  })

  it('discards a corrupt record and removes it from storage', () => {
    const storage = memoryStorage()
    storage.setItem(draftKey('addr'), '{not json')
    expect(readDraft('addr', SHA, storage)).toEqual({ state: 'invalid' })
    expect(storage.map.has(draftKey('addr'))).toBe(false)
  })

  it('discards a draft drawn on another file hash and removes it', () => {
    const storage = memoryStorage()
    writeDraft('addr', createDraft('b'.repeat(64), [mark()], ''), storage)
    expect(readDraft('addr', SHA, storage)).toEqual({ state: 'stale' })
    expect(storage.map.has(draftKey('addr'))).toBe(false)
  })

  it('returns false and leaves storage intact when a write is refused', () => {
    const refusing: DraftStorage = {
      getItem: () => null,
      setItem: () => { throw new Error('quota') },
      removeItem: () => {},
    }
    expect(writeDraft('addr', createDraft(SHA, [mark()], ''), refusing)).toBe(false)
  })

  it('clears a draft and ignores a storage that refuses removal', () => {
    const storage = memoryStorage()
    writeDraft('addr', createDraft(SHA, [mark()], ''), storage)
    clearDraft('addr', storage)
    expect(storage.map.has(draftKey('addr'))).toBe(false)

    const refusing: DraftStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => { throw new Error('denied') },
    }
    expect(() => { clearDraft('addr', refusing) }).not.toThrow()
  })
})
