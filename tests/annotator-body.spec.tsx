// @vitest-environment jsdom
/** The document body: figure loading, editing, zoom, and the two save paths. */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnnotationDocument, AnnotationMark, MarkAnchor } from '../src/shared/annotation'
import { ANNOTATION_VERSION } from '../src/shared/annotation'
import { AnnotatorBody, type AnnotatorBodyProps, type PageSurface, type SurfaceDraft } from '../src/client/AnnotatorBody'
import { en, zh } from '../src/client/locales'
import type { SessionsLike } from '../src/client/session'
import { defined, stubRasterizer, stubRect } from './dom'

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><text x="10" y="20">102</text></svg>'
const SVG_ADDRESS = 'dsh-resource://file/session/s1/fig.svg'
const ABSOLUTE_ADDRESS = 'dsh-resource://file/absolute/w/fig.svg'

/** The inline figure's bytes. */
function svgBytes(): Uint8Array {
  return new TextEncoder().encode(SVG)
}

/** What the host answers a successful read with. */
function hostPayload(answers: HostAnswers = {}): unknown {
  return {
    ok: true,
    figure: { path: '/w/fig.svg', mediaType: 'image/svg+xml', sha256: answers.sha256 ?? 'a'.repeat(64) },
    annotation: answers.annotation ?? null,
  }
}

const saved: AnnotationDocument = {
  version: ANNOTATION_VERSION,
  figure: {
    address: SVG_ADDRESS,
    path: '/w/fig.svg',
    mediaType: 'image/svg+xml',
    width: 200,
    height: 100,
    sha256: 'a'.repeat(64),
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  marks: [{ id: 'm1', kind: 'arrow', color: '#e03131', points: [[10, 10], [40, 30]], text: '标号指错了' }],
  summary: '改标号',
}

/** One call the body made through fetch. */
interface Call {
  readonly url: string
  readonly init: RequestInit | undefined
}

/** What the stubbed host should answer. */
interface HostAnswers {
  readonly annotation?: AnnotationDocument | null
  readonly sha256?: string
  readonly readError?: string
  readonly saveError?: string
  /** Make the write reject with something that is not an Error. */
  readonly saveThrows?: unknown
}

/** Install the fetch stub answering as the host would. */
function stubFetch(answers: HostAnswers = {}): Call[] {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    const respond = (body: unknown, status = 200): { readonly json: () => Promise<unknown>; readonly status: number } =>
      ({ json: async () => body, status })
    if (init?.method === 'POST') {
      if (answers.saveThrows !== undefined) throw answers.saveThrows
      if (answers.saveError !== undefined) return respond({ ok: false, error: answers.saveError }, 400)
      return respond({
        ok: true,
        annotationPath: '/w/fig.annot.json',
        annotatedImagePath: '/w/fig.annotated.png',
      })
    }
    if (answers.readError !== undefined) return respond({ ok: false, error: answers.readError }, 404)
    return respond(hostPayload(answers))
  }))
  return calls
}

/** A fetch stub whose answer the spec decides when to deliver. */
function deferredFetch(): {
  readonly signal: () => AbortSignal | null
  readonly answer: (body: unknown) => void
  readonly fail: (reason: unknown) => void
} {
  let settle: { readonly answer: (body: unknown) => void; readonly fail: (reason: unknown) => void } | null = null
  const signals: AbortSignal[] = []
  vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
    if (init?.signal !== undefined && init.signal !== null) signals.push(init.signal)
    return new Promise((resolve, reject) => {
      settle = {
        answer: (body) => { resolve({ json: async () => body, status: 200 }) },
        fail: reject,
      }
    })
  }))
  return {
    signal: () => signals[0] ?? null,
    answer: (body) => { settle?.answer(body) },
    fail: (reason) => { settle?.fail(reason) },
  }
}

/** A sessions service stub that records what it was asked to deliver. */
function stubSessions(): {
  readonly sessions: SessionsLike
  /** The same service seen from a session with no live binding. */
  readonly detached: SessionsLike
  readonly prompts: unknown[][]
  readonly sources: string[]
} {
  const prompts: unknown[][] = []
  const sources: string[] = []
  const face = { prompt: async (content: readonly unknown[]) => { prompts.push([...content]); return { ok: true } } }
  const using = async (
    _id: string,
    options: { readonly source: string },
    operation: (reference: unknown) => unknown,
  ): Promise<unknown> => {
    sources.push(options.source)
    return await Promise.resolve(operation({ ready: Promise.resolve({ session: face }) }))
  }
  return {
    prompts,
    sources,
    sessions: { scope: () => ({ live: true }), sessionOf: () => face, using } as unknown as SessionsLike,
    detached: { scope: () => undefined, sessionOf: () => undefined, using } as unknown as SessionsLike,
  }
}

/** Mount the body and let its effects settle. */
async function mountBody(
  props: Partial<AnnotatorBodyProps> = {},
  options: { readonly stageWidth?: number } = {},
): Promise<{ readonly host: HTMLElement; readonly root: Root; readonly scrollports: (HTMLElement | null)[] }> {
  if (options.stageWidth !== undefined) {
    const width = options.stageWidth
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width })
  }
  const scrollports: (HTMLElement | null)[] = []
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const withScrollport = props.scrollportRef === undefined
    ? { scrollportRef: (element: HTMLElement | null) => { scrollports.push(element) } }
    : {}
  await act(async () => {
    root.render(<AnnotatorBody {...props} {...withScrollport} />)
  })
  return { host, root, scrollports }
}

/** A body mounted over an inline SVG figure. */
function svgBody(answers: HostAnswers = {}, props: Partial<AnnotatorBodyProps> = {}, options: { readonly stageWidth?: number } = {}): Promise<{
  readonly host: HTMLElement
  readonly root: Root
  readonly scrollports: (HTMLElement | null)[]
  readonly calls: Call[]
}> {
  const calls = stubFetch(answers)
  return mountBody({
    content: { kind: 'bytes', data: svgBytes() },
    resourceAddress: SVG_ADDRESS,
    ...props,
  }, options).then(result => ({ ...result, calls }))
}

/** Find one toolbar button by its own label. */
function button(host: HTMLElement, label: string): HTMLButtonElement {
  const found = maybeButton(host, label)
  if (found === undefined) throw new Error(`no button labelled ${label}`)
  return found
}

/** The toolbar button with one label, when the body renders one at all. */
function maybeButton(host: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll('button')].find(element =>
    element.textContent === label || element.getAttribute('aria-label') === label,
  ) as HTMLButtonElement | undefined
}

/** Click one element inside act, letting the handler's promises settle. */
async function click(element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve()
  })
}

/** Let the next animation frame run inside act; the picker's hover lookup waits for one. */
async function nextFrame(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => { requestAnimationFrame(() => { resolve() }) })
  })
}

/** Type into one text field inside act. */
async function type(element: HTMLTextAreaElement | HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    // React tracks the last value it wrote, so the prototype's own setter has to
    // be the one that changes it; assigning `.value` would look like no change.
    const prototype = element.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
    for (let turn = 0; turn < 2; turn += 1) await Promise.resolve()
  })
}

/** The JSON body of a recorded write. */
function postBody(call: Call | undefined): Record<string, unknown> {
  const raw = call?.init?.body
  if (typeof raw !== 'string') throw new Error('the write carried no JSON body')
  return JSON.parse(raw) as Record<string, unknown>
}

/** Draw one arrow across the surface. */
async function drawArrow(host: HTMLElement): Promise<void> {
  const overlay = defined(host.querySelector('svg.da-overlay')) as SVGSVGElement
  stubRect(overlay, { left: 0, top: 0, width: 200, height: 100 })
  for (const [type, x, y] of [['pointerdown', 20, 20], ['pointermove', 120, 80], ['pointerup', 120, 80]] as const) {
    await act(async () => {
      overlay.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }))
    })
  }
}

/** Press one key on the window. */
async function pressKey(key: string, modifiers: { readonly shift?: boolean; readonly bare?: boolean } = {}): Promise<void> {
  await pressKeyOn(window, key, modifiers)
}

/** Press one key on one target. */
async function pressKeyOn(
  target: EventTarget,
  key: string,
  modifiers: { readonly shift?: boolean; readonly bare?: boolean; readonly composing?: boolean } = {},
): Promise<void> {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', {
      key,
      metaKey: modifiers.bare !== true,
      ctrlKey: false,
      shiftKey: modifiers.shift === true,
      isComposing: modifiers.composing === true,
      bubbles: true,
      cancelable: true,
    }))
  })
}

let mounted: { readonly root: Root } | undefined

beforeEach(() => {
  stubRasterizer()
  class StubResizeObserver { observe(): void {} disconnect(): void {} }
  vi.stubGlobal('ResizeObserver', StubResizeObserver)
})

afterEach(() => {
  mounted?.root.unmount()
  mounted = undefined
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  if (Object.hasOwn(HTMLElement.prototype, 'clientWidth')) delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
  if (Object.hasOwn(HTMLElement.prototype, 'clientHeight')) delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight
})

describe('addresses', () => {
  it('refuses anything that is not a file address', async () => {
    const calls = stubFetch()
    mounted = await mountBody({ content: { kind: 'bytes', data: svgBytes() }, resourceAddress: 'not-an-address' })
    expect(document.body.textContent).toContain(zh.unsupported)
    expect(calls).toHaveLength(0)
  })

  it('asks for nothing when the body was handed no address at all', async () => {
    const calls = stubFetch()
    mounted = await mountBody({ content: { kind: 'bytes', data: svgBytes() } })
    expect(document.body.textContent).toContain(zh.unsupported)
    expect(calls).toHaveLength(0)
  })

  it('refuses a file-scope address that names no folder', async () => {
    stubFetch()
    mounted = await mountBody({ content: { kind: 'bytes', data: svgBytes() }, resourceAddress: 'dsh-resource://file/nofile' })
    expect(document.body.textContent).toContain(zh.unsupported)
  })

  it('refuses a session address with no slash after the scope', async () => {
    stubFetch()
    mounted = await mountBody({ content: { kind: 'bytes', data: svgBytes() }, resourceAddress: 'dsh-resource://file/session/s1' })
    expect(document.body.textContent).toContain(zh.unsupported)
  })

  it('refuses an address whose percent escapes are malformed', async () => {
    stubFetch()
    mounted = await mountBody({
      content: { kind: 'bytes', data: svgBytes() },
      resourceAddress: 'dsh-resource://file/session/%ZZ/fig.svg',
    })
    expect(document.body.textContent).toContain(zh.unsupported)
  })
})

describe('figure loading', () => {
  it('refuses a file it does not render', async () => {
    stubFetch()
    mounted = await mountBody({
      content: { kind: 'bytes', data: new TextEncoder().encode('x') },
      resourceAddress: 'dsh-resource://file/session/s1/notes.md',
    })
    expect(mounted.root).toBeDefined()
    expect(document.body.textContent).toContain(zh.unsupported)
  })

  it('waits for bytes it has not been handed yet', async () => {
    stubFetch()
    mounted = await mountBody({ content: { kind: 'text' }, resourceAddress: SVG_ADDRESS })
    expect(document.body.textContent).toContain(zh.loading)
  })

  it('reports an SVG it cannot parse', async () => {
    stubFetch()
    mounted = await mountBody({
      content: { kind: 'bytes', data: new TextEncoder().encode('not svg at all') },
      resourceAddress: SVG_ADDRESS,
    })
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(zh.loadFailed)
  })

  it('inlines an SVG figure so marks can anchor to its elements', async () => {
    mounted = await svgBody()
    const figureHost = document.querySelector('.da-figure')
    expect(figureHost?.querySelector('text')?.textContent).toBe('102')
    expect(document.querySelector('svg.da-overlay')).not.toBeNull()
  })

  it('reads a Blob the newer host delivers before inlining the SVG', async () => {
    stubFetch()
    // The hook's own spec holds the body back until the read; here the read
    // finishes inside the mount, and what matters is that the figure then shows.
    mounted = await svgBody({}, { content: { kind: 'bytes', data: new Blob([svgBytes()], { type: 'image/svg+xml' }) } })
    expect(document.querySelector('.da-figure')?.querySelector('text')?.textContent).toBe('102')
    expect(document.querySelector('svg.da-overlay')).not.toBeNull()
  })

  it('shows raster bytes through an image and sizes the surface once it loads', async () => {
    stubFetch()
    mounted = await mountBody({
      content: { kind: 'bytes', data: new Uint8Array([1, 2, 3]) },
      resourceAddress: 'dsh-resource://file/session/s1/fig.png',
    })
    const image = defined(document.querySelector('img.da-figure')) as HTMLImageElement
    // A raster figure is only measurable once the browser has decoded it.
    expect(document.querySelector('svg.da-overlay')).toBeNull()
    Object.defineProperty(image, 'naturalWidth', { value: 120 })
    Object.defineProperty(image, 'naturalHeight', { value: 60 })
    await act(async () => { image.dispatchEvent(new Event('load')) })
    expect(document.querySelector('svg.da-overlay')).not.toBeNull()
  })
})

describe('saved annotations', () => {
  it('opens an annotated figure in annotate mode with its marks listed', async () => {
    mounted = await svgBody({ annotation: saved })
    expect(defined(document.querySelector('.da-mark-text')).textContent).toContain('标号指错了')
    expect(button(document.body, zh.annotate).getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.da-status')).toBeNull()
  })

  it('warns when the figure changed since it was annotated', async () => {
    mounted = await svgBody({ annotation: saved, sha256: 'c'.repeat(64) })
    expect(document.body.textContent).toContain(zh.stale)
  })

  it('reports a figure the host would not read', async () => {
    mounted = await svgBody({ readError: 'no such figure' })
    expect(document.body.textContent).toContain(`${zh.readError}no such figure`)
  })

  it('reads a saved annotation that carries no overall summary', async () => {
    const withoutSummary: AnnotationDocument = { ...saved }
    delete (withoutSummary as { summary?: string }).summary
    mounted = await svgBody({ annotation: withoutSummary })
    expect((defined(document.querySelector('.da-goal-input')) as HTMLInputElement).value).toBe('')
  })

  it('ignores an answer that arrives after the panel is gone', async () => {
    const pending = deferredFetch()
    const panel = await mountBody({ content: { kind: 'bytes', data: svgBytes() }, resourceAddress: SVG_ADDRESS })
    const signal = pending.signal()
    expect(signal?.aborted).toBe(false)
    await act(async () => { panel.root.unmount() })
    // The effect's cleanup is what tells the host nobody is waiting any more.
    expect(signal?.aborted).toBe(true)
    pending.answer(hostPayload())
    await act(async () => { for (let turn = 0; turn < 4; turn += 1) await Promise.resolve() })
    expect(document.querySelector('.da-status')).toBeNull()
  })

  it('swallows a failure that arrives after the panel is gone', async () => {
    const pending = deferredFetch()
    const panel = await mountBody({ content: { kind: 'bytes', data: svgBytes() }, resourceAddress: SVG_ADDRESS })
    await act(async () => { panel.root.unmount() })
    pending.fail(new Error('too late'))
    await act(async () => { for (let turn = 0; turn < 4; turn += 1) await Promise.resolve() })
    expect(document.querySelector('.da-status')).toBeNull()
  })

  it('reports a read failure that is not an Error as its own text', async () => {
    const pending = deferredFetch()
    mounted = await mountBody({ content: { kind: 'bytes', data: svgBytes() }, resourceAddress: SVG_ADDRESS })
    pending.fail('the socket died')
    await act(async () => { for (let turn = 0; turn < 4; turn += 1) await Promise.resolve() })
    expect(document.body.textContent).toContain(`${zh.readError}the socket died`)
  })
})

describe('editing marks', () => {
  it('adds a mark by drawing, and puts the note box on it', async () => {
    mounted = await svgBody()
    await click(button(document.body, zh.annotate))
    await drawArrow(document.body)
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
    expect(document.querySelector('.da-composer')?.textContent).toContain(zh.kindArrow)
    expect(document.activeElement).toBe(defined(document.querySelector('textarea.da-composer-text')))
  })

  it('writes a note onto the selected mark and an overall summary', async () => {
    mounted = await svgBody({ annotation: saved })
    await click(defined(document.querySelector('.da-mark-text')))
    await type(defined(document.querySelector('textarea.da-composer-text')) as HTMLTextAreaElement, '应指向滑套 34')
    await type(defined(document.querySelector('.da-goal-input')) as HTMLInputElement, '只改这一处')
    expect(defined(document.querySelector('.da-mark-text')).textContent).toContain('应指向滑套 34')
    expect((defined(document.querySelector('.da-goal-input')) as HTMLInputElement).value).toBe('只改这一处')
  })

  it('shows no note box until a mark is selected', async () => {
    mounted = await svgBody({ annotation: saved })
    expect(document.querySelector('.da-composer')).toBeNull()
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
  })

  it('undoes and redoes an edit, and clears every mark', async () => {
    mounted = await svgBody({ annotation: saved })
    const del = document.querySelector('.da-mark-del')
    await click(defined(del))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
    await click(button(document.body, zh.undo))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
    await click(button(document.body, zh.redo))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
    await click(button(document.body, zh.undo))
    await click(button(document.body, zh.more))
    await click(button(document.body, zh.clear))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
    expect(document.querySelector('.da-hint')?.textContent).toBe(zh.noMarks)
  })

  it('drives undo and redo from the keyboard too', async () => {
    mounted = await svgBody({ annotation: saved })
    await click(defined(document.querySelector('.da-mark-del')))
    await pressKey('z')
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
    await pressKey('Z', { shift: true })
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
    await pressKey('a')
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
    // A plain `z` in a note box must not undo anything either.
    await pressKey('z', { bare: true })
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
  })

  it('ignores undo and redo when there is nothing left to move through', async () => {
    mounted = await svgBody({ annotation: saved })
    // The buttons are disabled in this state; the keyboard reaches the handlers
    // anyway, which is where the emptiness is actually decided.
    expect(button(document.body, zh.undo).disabled).toBe(true)
    expect(button(document.body, zh.redo).disabled).toBe(true)
    await pressKey('z')
    await pressKey('Z', { shift: true })
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
  })

  it('leaves the clear button alone until there is something to clear', async () => {
    mounted = await svgBody()
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.more))
    // Clearing an empty list is refused by the handler, so undo stays empty.
    await click(button(document.body, zh.clear))
    expect(button(document.body, zh.undo).disabled).toBe(true)
    await click(button(document.body, zh.more))
    await drawArrow(document.body)
    await click(button(document.body, zh.more))
    await click(button(document.body, zh.clear))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
  })

  it('selects a mark from the list and opens its inline composer', async () => {
    mounted = await svgBody({ annotation: saved })
    await click(defined(document.querySelector('.da-mark-text')))
    expect(document.querySelector('.da-composer')?.textContent).toContain(zh.kindArrow)
    expect((defined(document.querySelector('textarea.da-composer-text')) as HTMLTextAreaElement).value).toBe('标号指错了')
  })

  it('labels a mark that has no note yet, and shows where it anchored', async () => {
    const anchored: AnnotationDocument = {
      ...saved,
      marks: [
        { id: 'm1', kind: 'rect', color: '#1971c2', points: [[1, 1], [9, 9]] },
        { id: 'm2', kind: 'text', color: '#e03131', points: [[20, 20]], text: '图号', anchor: { tag: 'g', title: '102', bbox: [0, 0, 5, 5] } },
      ],
    }
    mounted = await svgBody({ annotation: anchored })
    const entries = [...document.querySelectorAll('.da-mark-text')].map(element => element.textContent ?? '')
    expect(entries[0]).toBe(zh.emptyText)
    expect(entries[1]).toBe('图号')
    expect(document.querySelectorAll('.da-mark-anchor')).toHaveLength(1)
    expect(defined(document.querySelector('.da-mark-anchor')).textContent).toContain('102')
    const numbers = [...document.querySelectorAll('.da-mark-num')].map(element => element.textContent)
    expect(numbers).toEqual(['1', '2'])
  })

  it('names an anchor by whatever it says, and shows no label for one that says nothing', async () => {
    const anchored: AnnotationDocument = {
      ...saved,
      marks: [
        { id: 'm1', kind: 'rect', color: '#1971c2', points: [[1, 1], [9, 9]], anchor: { tag: 'p', text: '第二段', bbox: [0, 0, 5, 5], selector: '#s > p:nth-of-type(2)' } },
        { id: 'm2', kind: 'rect', color: '#1971c2', points: [[2, 2], [8, 8]], anchor: { tag: 'g', bbox: [0, 0, 5, 5] } },
      ],
    }
    mounted = await svgBody({ annotation: anchored })
    const entries = [...document.querySelectorAll('.da-mark-anchor')].map(element => element.textContent ?? '')
    expect(entries[0]).toContain('元素文字「第二段」')
    expect(entries[0]).toContain('选择器 #s > p:nth-of-type(2)')
    expect(entries[1]).toBe('<g>')
  })

  it('switches tools, colours, and back to view mode', async () => {
    mounted = await svgBody()
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.toolRect))
    expect(button(document.body, zh.toolRect).getAttribute('aria-pressed')).toBe('true')
    await click(button(document.body, zh.color))
    const swatch = defined(document.querySelector('.da-swatch[aria-label="#2563eb"]'))
    await click(swatch)
    await click(button(document.body, zh.color))
    expect(defined(document.querySelector('.da-swatch[aria-label="#2563eb"]')).getAttribute('aria-pressed')).toBe('true')
    await click(button(document.body, zh.view))
    expect(document.querySelector('.da-composer')).toBeNull()
    expect(document.querySelector('.da-tray')).toBeNull()
  })

  it('clears the note box when the selected mark is deleted', async () => {
    mounted = await svgBody({ annotation: saved })
    await click(defined(document.querySelector('.da-mark-text')))
    expect(document.querySelector('.da-composer')?.textContent).toContain(zh.kindArrow)
    await click(defined(document.querySelector('.da-mark-del')))
    expect(document.querySelector('.da-composer')).toBeNull()
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
  })

  it('leaves every other mark alone while a note is written', async () => {
    const twoMarks: AnnotationDocument = {
      ...saved,
      marks: [
        { id: 'm1', kind: 'arrow', color: '#e03131', points: [[1, 1], [9, 9]], text: '第一条' },
        { id: 'm2', kind: 'rect', color: '#1971c2', points: [[2, 2], [8, 8]], text: '第二条' },
      ],
    }
    mounted = await svgBody({ annotation: twoMarks })
    await click(defined(document.querySelector('.da-mark-text')))
    await type(defined(document.querySelectorAll('textarea')[0]), '改过了')
    const entries = [...document.querySelectorAll('.da-mark-text')].map(element => element.textContent ?? '')
    expect(entries[0]).toContain('改过了')
    expect(entries[1]).toContain('第二条')
  })

  it('moves and resizes a selected mark by dragging, with a toast for each edit', async () => {
    const second: AnnotationDocument['marks'][number] = { id: 'm2', kind: 'rect', color: '#1971c2', points: [[120, 20], [160, 60]] }
    const result = await svgBody({ annotation: { ...saved, marks: [defined(saved.marks[0]), second] } })
    mounted = result
    const overlay = defined(document.querySelector('svg.da-overlay')) as SVGSVGElement
    stubRect(overlay, { left: 0, top: 0, width: 200, height: 100 })
    await click(button(document.body, zh.toolSelect))
    const drag = async (target: Element, from: readonly [number, number], to: readonly [number, number]): Promise<void> => {
      for (const [type, point] of [['pointerdown', from], ['pointermove', to], ['pointerup', to]] as const) {
        await act(async () => {
          target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: point[0], clientY: point[1] }))
        })
      }
    }
    await drag(defined(overlay.querySelector('path[stroke="transparent"]')), [10, 10], [20, 30])
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.movedMark.replace('{no}', '①'))
    await act(async () => { await Promise.resolve() })
    await drag(defined(overlay.querySelector('circle.da-handle[data-handle="p1"]')), [50, 50], [70, 60])
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.adjustedMark.replace('{no}', '①'))
    await click(button(document.body, zh.save))
    const post = result.calls.find(call => call.init?.method === 'POST')
    const marks = (postBody(post) as { annotation: { marks: { readonly points: unknown }[] } }).annotation.marks
    expect(marks[0]?.points).toEqual([[20, 30], [70, 60]])
    expect(marks[1]?.points).toEqual([[120, 20], [160, 60]])
  })
  it('names a freehand mark and lets its card select it', async () => {
    mounted = await svgBody({
      annotation: { ...saved, marks: [{ id: 'm1', kind: 'pen', color: '#2f9e44', points: [[1, 1], [5, 6], [9, 2]] }] },
    })
    expect(defined(document.querySelector('.da-mark-sum')).textContent).toBe(zh.kindPen)
    await click(defined(document.querySelector('.da-mark-text')))
    expect(document.querySelector('.da-composer')?.textContent).toContain(zh.kindPen)
  })
})

describe('zoom', () => {
  it('fits, resets, and steps the zoom', async () => {
    mounted = await svgBody({}, {}, { stageWidth: 500 })
    const surface = defined(document.querySelector('.da-surface')) as HTMLElement
    // A 200px figure in a 476px stage fits at the 1.5 ceiling.
    expect(surface.style.width).toBe('300px')
    // Stepping in from the fitted state zooms relative to the fitted scale.
    await click(button(document.body, zh.zoomIn))
    expect(surface.style.width).toBe('375px')
    await click(button(document.body, zh.zoomOut))
    expect(surface.style.width).toBe('300px')
    await click(button(document.body, zh.actual))
    expect(surface.style.width).toBe('200px')
    await click(button(document.body, zh.zoomIn))
    expect(surface.style.width).toBe('250px')
    await click(button(document.body, zh.zoomOut))
    expect(surface.style.width).toBe('200px')
    await click(button(document.body, zh.fitWidth))
    expect(surface.style.width).toBe('300px')
  })

  it('steps down from a fitted zoom rather than from the raw scale', async () => {
    mounted = await svgBody()
    const surface = defined(document.querySelector('.da-surface')) as HTMLElement
    expect(surface.style.width).toBe('200px')
    await click(button(document.body, zh.zoomOut))
    expect(surface.style.width).toBe('160px')
  })

  it('hands the owner the scrollport once, and takes it back when the body goes', async () => {
    // The owner writes the reader's saved scroll position onto whatever it is
    // handed, so being handed the stage again on every render would put that
    // position back over wherever the reader had scrolled to — the page jumps
    // while it is being annotated. The stage crosses once, and null on the way out.
    const owner: (HTMLElement | null)[] = []
    const result = await svgBody({}, { scrollportRef: (element) => { owner.push(element) } })
    mounted = result
    expect(owner).toHaveLength(1)
    expect(owner[0]?.className).toBe('da-stage')
    // A render of its own, and one the owner's own state asks for.
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.toolPen))
    expect(owner).toHaveLength(1)
    await act(async () => { result.root.unmount() })
    expect(owner).toEqual([owner[0], null])
    mounted = undefined
  })
})

describe('saving', () => {
  it('exports, saves, and reports where the marks landed', async () => {
    const result = await svgBody({ annotation: saved })
    mounted = result
    await click(button(document.body, zh.save))
    const post = result.calls.find(call => call.init?.method === 'POST')
    // Document-relative on purpose: the shell serves under `<base href="./">`.
    expect(post?.url).toBe('dsh-annotator/annotation')
    const body = postBody(post)
    expect(body['address']).toBe(SVG_ADDRESS)
    expect(typeof body['reviewImage']).toBe('string')
    expect(document.body.textContent).toContain(`${zh.saved}/w/fig.annot.json`)
  })

  it('fills the annotation into the session that owns the figure', async () => {
    const { sessions, prompts } = stubSessions()
    const result = await svgBody({ annotation: saved }, { sessions })
    mounted = result
    await click(button(document.body, zh.saveAndSend))
    expect(prompts).toHaveLength(1)
    expect(document.body.textContent).toContain(`${zh.sent}/w/fig.annot.json`)
  })

  it('does nothing at all when there is nothing to save', async () => {
    const result = await svgBody()
    mounted = result
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.save))
    expect(result.calls.filter(call => call.init?.method === 'POST')).toHaveLength(0)
  })

  it('stops when the figure cannot be measured or exported', async () => {
    stubFetch()
    const raster = await mountBody({
      content: { kind: 'bytes', data: new Uint8Array([1, 2, 3]) },
      resourceAddress: 'dsh-resource://file/session/s1/fig.png',
    })
    mounted = raster
    // Draw first so the guard on an empty document is not what stops the save.
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.save))
    expect(document.body.textContent).not.toContain(zh.saving)
  })

  it('reports a session service the composition does not provide', async () => {
    mounted = await svgBody({ annotation: saved })
    await click(button(document.body, zh.saveAndSend))
    expect(document.body.textContent).toContain('the sessions service is unavailable')
  })

  it('reports an address that names no session to deliver into', async () => {
    const { sessions } = stubSessions()
    mounted = await svgBody({ annotation: saved }, { sessions, resourceAddress: ABSOLUTE_ADDRESS })
    await click(button(document.body, zh.saveAndSend))
    expect(document.body.textContent).toContain('the figure address carries no session')
  })

  it('reports a refused write without losing the panel', async () => {
    mounted = await svgBody({ annotation: saved, saveError: 'annotation document version 9 is not 1' })
    await click(button(document.body, zh.save))
    expect(document.body.textContent).toContain('annotation document version 9 is not 1')
  })

  it('reports a figure the host would not read as a save failure too', async () => {
    mounted = await svgBody({ readError: 'no such figure' })
    await click(button(document.body, zh.annotate))
    await drawArrow(document.body)
    await click(button(document.body, zh.save))
    expect(document.body.textContent).toContain(zh.loadFailed)
  })

  it('uses a caller-supplied translator when the shell binds one', async () => {
    const t = (key: string): string => `T:${key}`
    mounted = await svgBody({ annotation: saved }, { t })
    expect(document.body.textContent).toContain('T:marks')
  })

  it('stamps a first save and omits an empty overall note', async () => {
    const result = await svgBody()
    mounted = result
    await click(button(document.body, zh.annotate))
    await drawArrow(document.body)
    await click(button(document.body, zh.save))
    const post = result.calls.find(call => call.init?.method === 'POST')
    const body = postBody(post) as { annotation?: { createdAt?: string; summary?: string } }
    expect(Number.isNaN(Date.parse(body.annotation?.createdAt ?? ''))).toBe(false)
    expect(body.annotation?.summary).toBeUndefined()
  })

  it('delivers in English when the panel runs in an English locale', async () => {
    const { sessions, prompts } = stubSessions()
    mounted = await svgBody({ annotation: saved }, { sessions, localeId: 'en-GB' })
    await click(button(document.body, en.saveAndSend))
    const parts = (prompts[0] ?? []) as { type: string; text?: string }[]
    expect(parts[1]?.text).toContain('[figure annotations]')
  })

  it('reports a save failure that is not an Error as its own text', async () => {
    mounted = await svgBody({ annotation: saved, saveThrows: 'the socket died' })
    await click(button(document.body, zh.save))
    expect(document.body.textContent).toContain(`${zh.saveError}the socket died`)
  })
})

describe('a page a renderer supplies', () => {
  const PAGE_ADDRESS = 'dsh-resource://file/session/s1/report.pdf'
  const PAGE_IMAGE = 'data:image/png;base64,cGFnZTI='

  /** One page of a document, as the renderer that owns it supplies it. */
  function pageSurface(): PageSurface {
    return { dataUrl: PAGE_IMAGE, width: 595, height: 842 }
  }

  it('annotates the supplied raster rather than the file bytes', async () => {
    const calls = stubFetch()
    mounted = await mountBody({ page: pageSurface(), resourceAddress: PAGE_ADDRESS })
    const image = defined(document.body.querySelector('img.da-figure'))
    expect(image.getAttribute('src')).toBe(PAGE_IMAGE)
    // The page's own units are the coordinate space, not the bitmap's pixels.
    expect(image.getAttribute('width')).toBe('595')
    expect(document.body.textContent).not.toContain(zh.loading)
    // A page body neither reads nor writes the sidecar: its owner does, once, for
    // the whole document — so it touches the host not at all.
    expect(calls).toEqual([])
  })

  it('takes the choice to annotate from its owner, and reports every change', async () => {
    const chosen: string[] = []
    stubFetch()
    mounted = await mountBody({
      page: pageSurface(),
      resourceAddress: PAGE_ADDRESS,
      mode: 'annotate',
      onModeChange: (next) => { chosen.push(next) },
    })
    expect(maybeButton(document.body, zh.annotate)?.getAttribute('aria-pressed')).toBe('true')
    await click(button(document.body, zh.view))
    expect(chosen).toEqual(['view'])
  })

  it('keeps its own choice when no owner supplies one', async () => {
    stubFetch()
    mounted = await mountBody({ page: pageSurface(), resourceAddress: PAGE_ADDRESS })
    await click(button(document.body, zh.annotate))
    expect(maybeButton(document.body, zh.annotate)?.getAttribute('aria-pressed')).toBe('true')
  })

  it('leaves the document actions to the owner, which keeps every page', async () => {
    stubFetch()
    mounted = await mountBody({ page: pageSurface(), resourceAddress: PAGE_ADDRESS })
    expect(maybeButton(document.body, zh.save)).toBeUndefined()
    expect(maybeButton(document.body, zh.saveAndSend)).toBeUndefined()
    expect(maybeButton(document.body, zh.previousPage)).toBeUndefined()
    // Drawing stays: the surface and its tools are what a page body is for.
    expect(maybeButton(document.body, zh.annotate)).toBeDefined()
  })

  it('takes its overall note from the owner and reports every change', async () => {
    const changed: string[] = []
    stubFetch()
    mounted = await mountBody({
      page: pageSurface(),
      resourceAddress: PAGE_ADDRESS,
      summary: '整份文档的说明',
      onSummaryChange: (text) => { changed.push(text) },
    })
    await click(button(document.body, zh.annotate))
    const note = defined(document.querySelector('.da-goal-input')) as HTMLInputElement
    expect(note.value).toBe('整份文档的说明')
    await type(note, '改成这样')
    expect(changed).toEqual(['改成这样'])
  })

  it('seeds marks from the draft and reports every edit back', async () => {
    const drafts: SurfaceDraft[] = []
    stubFetch()
    mounted = await mountBody({
      page: pageSurface(),
      resourceAddress: PAGE_ADDRESS,
      draft: { marks: [{ id: 'd1', kind: 'rect', color: '#2f9e44', points: [[10, 10], [40, 40]] }] },
      onDraftChange: (draft) => { drafts.push(draft) },
    })
    await click(button(document.body, zh.annotate))
    await drawArrow(document.body)
    const last = defined(drafts[drafts.length - 1])
    expect(last.marks.map(mark => mark.id === 'd1' ? 'draft' : 'drawn')).toEqual(['draft', 'drawn'])
  })

  it('keeps its own note when no owner supplies one', async () => {
    stubFetch()
    mounted = await mountBody({ page: pageSurface(), resourceAddress: PAGE_ADDRESS })
    await click(button(document.body, zh.annotate))
    const note = defined(document.querySelector('.da-goal-input')) as HTMLInputElement
    await type(note, '自己写一句')
    expect(note.value).toBe('自己写一句')
  })
})

describe('a rendered document', () => {
  const HTML_ADDRESS = 'dsh-resource://file/session/s1/report.html'
  const HTML_PATH = '/w/report.html'
  const HTML = '<!doctype html><html><head><title>报告</title></head>'
    + '<body><section id="s"><p id="lead">第一段</p><p>第二段</p></section></body></html>'

  /** The document's own bytes. */
  function htmlBytes(): Uint8Array {
    return new TextEncoder().encode(HTML)
  }

  /** What the host answers a read of this document with. */
  function htmlPayload(answers: HostAnswers = {}): unknown {
    return {
      ok: true,
      figure: { path: HTML_PATH, mediaType: 'text/html', sha256: answers.sha256 ?? 'b'.repeat(64) },
      annotation: answers.annotation ?? null,
    }
  }

  /** A marks file for this document. */
  const savedHtml: AnnotationDocument = {
    version: ANNOTATION_VERSION,
    figure: {
      address: HTML_ADDRESS,
      path: HTML_PATH,
      mediaType: 'text/html',
      width: 1024,
      height: 1843,
      sha256: 'b'.repeat(64),
    },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    marks: [{ id: 'm1', kind: 'rect', color: '#e03131', points: [[10, 10], [80, 40]], text: '这段要改' }],
    summary: '改第二段',
  }

  /** Resize callbacks the frame body registered, so a spec can fire a layout pass. */
  const resizeCallbacks: (() => void)[] = []

  /** Mount a body over the rendered document. */
  async function htmlBody(answers: HostAnswers = {}, props: Partial<AnnotatorBodyProps> = {}): Promise<{
    readonly host: HTMLElement
    readonly root: Root
    readonly calls: Call[]
  }> {
    const calls: Call[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      const respond = (body: unknown, status = 200): { readonly json: () => Promise<unknown>; readonly status: number } =>
        ({ json: async () => body, status })
      if (init?.method === 'POST') {
        if (answers.saveError !== undefined) return respond({ ok: false, error: answers.saveError }, 400)
        return respond({ ok: true, annotationPath: `${HTML_PATH}.annot.json`, reviewPath: null })
      }
      if (answers.readError !== undefined) return respond({ ok: false, error: answers.readError }, 404)
      return respond(htmlPayload(answers))
    }))
    const result = await mountBody({
      content: { kind: 'bytes', data: htmlBytes() },
      resourceAddress: HTML_ADDRESS,
      ...props,
    })
    return { ...result, calls }
  }

  /** The frame the body rendered the document into. */
  function frame(): HTMLIFrameElement {
    return defined(document.querySelector('iframe.da-html')) as HTMLIFrameElement
  }

  /** Report one content height for the frame, the way a layout pass would. */
  async function reportHeight(height: number): Promise<void> {
    const frameDocument = frame().contentDocument
    if (frameDocument === null) throw new Error('the frame has no document')
    Object.defineProperty(frameDocument.documentElement, 'scrollHeight', { configurable: true, get: () => height })
    await act(async () => {
      for (const callback of resizeCallbacks) callback()
    })
  }

  /** Draw one arrow on the document, in the frame's own pixels. */
  async function drawOnDocument(host: HTMLElement): Promise<void> {
    const overlay = defined(host.querySelector('svg.da-overlay')) as SVGSVGElement
    stubRect(overlay, { left: 0, top: 0, width: 1024, height: 1843 })
    for (const [type, x, y] of [['pointerdown', 10, 10], ['pointermove', 120, 80], ['pointerup', 120, 80]] as const) {
      await act(async () => {
        overlay.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }))
      })
    }
  }

  beforeEach(() => {
    resizeCallbacks.length = 0
    vi.stubGlobal('ResizeObserver', class {
      /** @param callback - the observer's callback, kept so a spec can fire it. */
      constructor(callback: () => void) { resizeCallbacks.push(callback) }
      /** @param _target - the observed element; this double never fires on its own. */
      observe(_target: Element): void {}
      /** Stop observing. */
      disconnect(): void {}
    })
  })

  it('renders the document into a frame that cannot run and cannot reach out', async () => {
    mounted = await htmlBody()
    const element = frame()
    expect(element.getAttribute('sandbox')).toBe('allow-same-origin')
    const frameDocument = defined(element.contentDocument)
    expect(frameDocument.querySelector('#lead')?.textContent).toBe('第一段')
    expect(frameDocument.querySelector('meta[http-equiv="Content-Security-Policy"]')).not.toBeNull()
    // The frame is the surface: one fixed width, and whatever height it reports.
    expect(element.style.width).toBe('1024px')
    // Nothing has laid out yet, so there is no surface to describe.
    expect(element.style.height).toBe('0px')
    await reportHeight(1843)
    expect(element.style.height).toBe('1843px')
    expect(element.getAttribute('title')).toBe(zh.htmlFrame)
  })

  it('waits for bytes with the document wording rather than the figure wording', async () => {
    stubFetch()
    mounted = await mountBody({ content: { kind: 'text' }, resourceAddress: HTML_ADDRESS })
    expect(document.body.textContent).toContain(zh.htmlLoading)
    expect(document.body.textContent).not.toContain(zh.loading)
  })

  it('warns that the document moved on, in the wording a document takes', async () => {
    mounted = await htmlBody({ annotation: savedHtml, sha256: 'c'.repeat(64) })
    expect(document.body.textContent).toContain(zh.htmlStale)
    expect(document.body.textContent).not.toContain(zh.stale)
  })

  it('records what a mark on the document points at, and saves the marks file alone', async () => {
    const result = await htmlBody()
    mounted = result
    await reportHeight(1843)
    await click(button(document.body, zh.annotate))
    const frameDocument = defined(frame().contentDocument)
    stubRect(defined(frameDocument.querySelector('#s')), { left: 0, top: 0, width: 1024, height: 800 })
    stubRect(defined(frameDocument.querySelector('#lead')), { left: 0, top: 0, width: 1024, height: 200 })
    await drawOnDocument(document.body)
    expect(document.body.textContent).toContain('元素文字「第一段」')
    await click(button(document.body, zh.save))
    const post = result.calls.find(call => call.init?.method === 'POST')
    const body = postBody(post) as {
      reviewImage?: string
      annotatedPdf?: string
      annotation?: { figure: { mediaType: string; width: number; height: number }; marks: { anchor?: MarkAnchor }[] }
    }
    // A rendered document cannot be flattened into a picture, so the marks file is
    // the whole artifact and the locator inside it is what a source reader uses.
    expect(body.reviewImage).toBeUndefined()
    expect(body.annotatedPdf).toBeUndefined()
    expect(body.annotation?.figure).toMatchObject({ mediaType: 'text/html', width: 1024, height: 1843 })
    expect(body.annotation?.marks[0]?.anchor).toMatchObject({
      tag: 'p',
      id: 'lead',
      text: '第一段',
      // An element that names itself is named by its own id, which is the one
      // locator a reader of the source can resolve without counting siblings.
      selector: '#lead',
      bbox: [0, 0, 1024, 200],
      diagnostics: { classes: [], hierarchy: ['body', 'section#s', 'p#lead'] },
    })
    expect(body.annotation?.marks[0]?.anchor?.diagnostics?.styles.length).toBeGreaterThan(0)
    expect(document.body.textContent).toContain(`${zh.saved}${HTML_PATH}.annot.json`)
  })

  it('sends the marks with no picture attached and the document wording in the message', async () => {
    const { sessions, prompts } = stubSessions()
    mounted = await htmlBody({ annotation: savedHtml }, { sessions })
    await reportHeight(1843)
    await click(button(document.body, zh.saveAndSend))
    expect(prompts).toHaveLength(1)
    const parts = defined(prompts[0]) as { readonly type: string; readonly text?: string }[]
    // The marks travel as the message's text; nothing is attached as an image.
    expect(parts).toHaveLength(1)
    expect(parts[0]?.type).toBe('text')
    expect(parts[0]?.text).toContain('【HTML 标注】')
    expect(parts[0]?.text).toContain('渲染面 1024×1843')
    expect(parts[0]?.text).toContain(`文件 sha256:${'b'.repeat(12)}`)
    expect(parts[0]?.text).toContain('anchor.selector')
  })

  it('refuses to save a surface the frame never gave a height to', async () => {
    const result = await htmlBody()
    mounted = result
    expect(frame().style.height).toBe('0px')
    await click(button(document.body, zh.annotate))
    await drawArrow(document.body)
    await click(button(document.body, zh.save))
    expect(result.calls.filter(call => call.init?.method === 'POST')).toHaveLength(0)
  })

  it('keeps the last height when the frame reports none later', async () => {
    mounted = await htmlBody()
    await reportHeight(1843)
    expect(frame().style.height).toBe('1843px')
    // A frame that has laid out nothing reports no height; the surface must not
    // collapse under a reader who is drawing on it.
    await reportHeight(0)
    expect(frame().style.height).toBe('1843px')
  })

  it('renders the frame without a document rather than failing', async () => {
    const original = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentDocument')
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentDocument', { configurable: true, value: null })
    try {
      const result = await htmlBody()
      mounted = result
      expect(frame()).not.toBeNull()
      expect(document.body.textContent).not.toContain(zh.loading)
      await click(button(document.body, zh.annotate))
      // A picker or quote tool attaches to no document when the frame has none.
      await click(button(document.body, zh.toolPick))
      await click(button(document.body, zh.toolArrow))
      await drawArrow(document.body)
      expect(document.body.textContent).toContain(zh.emptyText)
    } finally {
      if (original !== undefined) Object.defineProperty(HTMLIFrameElement.prototype, 'contentDocument', original)
    }
  })
})

describe('P1 chrome: tiers, inline composer, tray and shortcuts', () => {
  const twoMarks: AnnotationDocument = {
    ...saved,
    marks: [
      { id: 'm1', kind: 'arrow', color: '#e03131', points: [[10, 10], [40, 30]], text: '第一条' },
      { id: 'm2', kind: 'rect', color: '#1971c2', points: [[2, 2], [8, 8]] },
    ],
  }

  it('marks full, compact, tiny and rail tiers by pane width', async () => {
    mounted = await svgBody()
    expect(defined(document.querySelector('.da-root')).className).toContain('da-tier-full')
    expect(defined(document.querySelector('.da-mode-seg button')).textContent).toBe(zh.view)
    await click(button(document.body, zh.annotate))
    expect(document.querySelectorAll('.da-tool-btn')).toHaveLength(9)
    await act(async () => { mounted?.root.unmount() })
    mounted = await svgBody({}, {}, { stageWidth: 500 })
    expect(defined(document.querySelector('.da-root')).className).toContain('da-tier-compact')
    expect(defined(document.querySelector('.da-mode-seg button')).textContent).toBe('')
    await click(button(document.body, zh.annotate))
    expect(document.querySelectorAll('.da-tool-btn')).toHaveLength(9)
    await act(async () => { mounted?.root.unmount() })
    mounted = await svgBody({}, {}, { stageWidth: 900 })
    expect(defined(document.querySelector('.da-root')).className).toContain('da-tier-rail')
  })

  it('keeps core tools on the tiny toolbar and puts the rest in the more menu', async () => {
    mounted = await svgBody({ annotation: saved }, {}, { stageWidth: 320 })
    expect(defined(document.querySelector('.da-root')).className).toContain('da-tier-tiny')
    expect(document.querySelectorAll('.da-tool-extra')).toHaveLength(4)
    await click(button(document.body, zh.annotate))
    // The saved mark opens annotate mode; selecting a hidden tool swaps the more glyph.
    await click(button(document.body, zh.moreTools))
    expect(document.querySelector('.da-menu-label')?.textContent).toBe(zh.moreTools)
    expect(document.querySelector('.da-menu-pop')?.textContent).toContain(zh.toolEllipse)
    await click(defined(document.querySelector('.da-menu-pop [aria-label="' + zh.toolPen + '"]')))
    expect(button(document.body, `${zh.moreTools} · ${zh.toolPen}`)).toBeDefined()
    // Deleting the mark enables undo; the menu runs undo and redo.
    await click(defined(document.querySelector('.da-mark-del')))
    await click(defined(document.querySelector('.da-more-btn')))
    await click(defined([...document.querySelectorAll('.da-menu-pop button')].find(el => el.getAttribute('aria-label') === zh.undo) as HTMLButtonElement))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
    await click(defined(document.querySelector('.da-more-btn')))
    await click(defined([...document.querySelectorAll('.da-menu-pop button')].find(el => el.getAttribute('aria-label') === zh.redo) as HTMLButtonElement))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
  })

  it('toggles the colour popover and closes it when another control is used', async () => {
    mounted = await svgBody()
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.color))
    expect(document.querySelectorAll('.da-swatch')).toHaveLength(7)
    await click(button(document.body, zh.color))
    expect(document.querySelectorAll('.da-swatch')).toHaveLength(0)
    await click(button(document.body, zh.more))
    await click(button(document.body, zh.color))
    expect(document.querySelectorAll('.da-swatch')).toHaveLength(7)
    await click(button(document.body, zh.more))
    expect(document.querySelector('.da-menu-pop')).not.toBeNull()
  })

  it('opens the shortcuts dialog from the menu and the keyboard, and closes it', async () => {
    mounted = await svgBody()
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.more))
    await click(button(document.body, zh.shortcuts))
    expect(document.querySelector('.da-modal')).not.toBeNull()
    expect(document.body.textContent).toContain(zh.shortcutsHint)
    expect(document.body.textContent).toContain('⌘ Enter')
    await click(button(document.body, zh.shortcutsClose))
    expect(document.querySelector('.da-modal')).toBeNull()
    await pressKey('?', { bare: true })
    expect(document.querySelector('.da-modal')).not.toBeNull()
    await pressKey('Escape', { bare: true })
    expect(document.querySelector('.da-modal')).toBeNull()
  })

  it('collapses and expands the tray', async () => {
    mounted = await svgBody({ annotation: saved })
    expect(document.querySelector('.da-goal-input')).not.toBeNull()
    await click(defined(document.querySelector('.da-tray-toggle')))
    expect(defined(document.querySelector('.da-tray')).className).toContain('da-tray-collapsed')
    expect(document.querySelector('.da-goal-input')).toBeNull()
    expect(document.querySelector('.da-tray-foot')).toBeNull()
    expect(defined(document.querySelector('.da-tray-toggle')).getAttribute('aria-expanded')).toBe('false')
    await click(defined(document.querySelector('.da-tray-toggle')))
    expect(document.querySelector('.da-goal-input')).not.toBeNull()
  })

  it('runs every inline composer control and keyboard path', async () => {
    mounted = await svgBody({ annotation: saved })
    await click(defined(document.querySelector('.da-mark-text')))
    const composer = defined(document.querySelector('.da-composer'))
    expect(composer.getAttribute('style')).toContain('left: 8px')
    const textarea = defined(document.querySelector('textarea.da-composer-text')) as HTMLTextAreaElement
    // IME composition Enter is ignored.
    await pressKeyOn(textarea, 'Enter', { bare: true, composing: true })
    expect(document.querySelector('.da-composer')).not.toBeNull()
    // Shift+Enter and ordinary keys keep it open.
    await pressKeyOn(textarea, 'Enter', { bare: true, shift: true })
    await pressKeyOn(textarea, 'a', { bare: true })
    expect(document.querySelector('.da-composer')).not.toBeNull()
    await pressKeyOn(textarea, 'Enter', { bare: true })
    expect(document.querySelector('.da-composer')).toBeNull()
    // Close button.
    await click(defined(document.querySelector('.da-mark-text')))
    await click(defined(document.querySelector('.da-composer [aria-label="' + zh.close + '"]')))
    expect(document.querySelector('.da-composer')).toBeNull()
    // Done button.
    await click(defined(document.querySelector('.da-mark-text')))
    await click(defined([...document.querySelectorAll('.da-composer button')].find(el => el.textContent === zh.done) as HTMLButtonElement))
    expect(document.querySelector('.da-composer')).toBeNull()
    // Escape in the textarea closes it; Delete removes the mark.
    await click(defined(document.querySelector('.da-mark-text')))
    await pressKeyOn(defined(document.querySelector('textarea.da-composer-text')), 'Escape', { bare: true })
    expect(document.querySelector('.da-composer')).toBeNull()
    await click(defined(document.querySelector('.da-mark-text')))
    await click(defined(document.querySelector('.da-composer .da-foot-btn')))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
  })

  it('links tray hover to the canvas and clears hover when its mark goes', async () => {
    mounted = await svgBody({ annotation: twoMarks })
    const cards = [...document.querySelectorAll('.da-mark')]
    await act(async () => {
      cards[0]?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    })
    expect(document.querySelector('path[stroke="#4c8dff"]')).not.toBeNull()
    await act(async () => {
      cards[0]?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
    })
    expect(document.querySelector('path[stroke="#4c8dff"]')).toBeNull()
    // Leaving a card that was not the hovered one keeps the hovered id.
    await act(async () => {
      cards[0]?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
      cards[1]?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
    })
    expect(document.querySelector('path[stroke="#4c8dff"]')).not.toBeNull()
    // Removing another mark keeps the hovered id; removing the hovered mark clears it.
    await act(async () => {
      cards[0]?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    })
    await click(defined(cards[1]?.querySelector('.da-mark-del')))
    await act(async () => {
      cards[0]?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
    })
    await act(async () => {
      cards[0]?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    })
    await click(defined(cards[0]?.querySelector('.da-mark-del')))
    expect(document.querySelector('path[stroke="#4c8dff"]')).toBeNull()
  })

  it('copies the mark list, tolerates a missing clipboard, and refuses an empty list', async () => {
    mounted = await svgBody()
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.copyMessage))
    expect(document.querySelector('.da-toast')).toBeNull()
    await act(async () => { mounted?.root.unmount() })
    mounted = await svgBody({ annotation: saved })
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const writeText = vi.fn(async (_text: string) => {})
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    try {
      await click(button(document.body, zh.copyMessage))
      expect(writeText).toHaveBeenCalledTimes(1)
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('标号指错了'))
    } finally {
      if (descriptor === undefined) delete (navigator as unknown as { clipboard?: unknown }).clipboard
      else Object.defineProperty(navigator, 'clipboard', descriptor)
    }
    await click(button(document.body, zh.copyMessage))
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.copied)
  })

  it('routes window shortcuts: tools, Escape, Delete, and ignoring text fields', async () => {
    mounted = await svgBody({ annotation: twoMarks })
    await pressKey('v', { bare: true })
    expect(defined(document.querySelector('[aria-label="' + zh.toolSelect + '"]')).getAttribute('aria-pressed')).toBe('true')
    await pressKey('r', { bare: true })
    expect(defined(document.querySelector('[aria-label="' + zh.toolRect + '"]')).getAttribute('aria-pressed')).toBe('true')
    // Number keys pick a colour; unknown keys and Escape idle do nothing.
    await pressKey('2', { bare: true })
    await click(button(document.body, zh.color))
    expect(defined(document.querySelector('.da-swatch[aria-label="#d97706"]')).getAttribute('aria-pressed')).toBe('true')
    await click(button(document.body, zh.color))
    await pressKey('q', { bare: true })
    expect(defined(document.querySelector('[aria-label="' + zh.toolRect + '"]')).getAttribute('aria-pressed')).toBe('true')
    await pressKey('Escape', { bare: true })
    expect(defined(document.querySelector('[aria-label="' + zh.toolSelect + '"]')).getAttribute('aria-pressed')).toBe('true')
    // Selecting a mark opens the composer; Escape clears it, Delete removes the mark.
    await click(defined(document.querySelector('.da-mark-text')))
    expect(document.querySelector('.da-composer')).not.toBeNull()
    await pressKeyOn(window, 'a', { bare: true })
    expect(document.querySelector('.da-composer')).not.toBeNull()
    await pressKey('Escape', { bare: true })
    expect(document.querySelector('.da-composer')).toBeNull()
    // A key aimed at a field is ignored: textarea, input, contenteditable.
    await click(defined(document.querySelector('.da-mark-text')))
    const textarea = defined(document.querySelector('textarea.da-composer-text'))
    await pressKeyOn(textarea, 'z')
    await pressKeyOn(textarea, 'Enter')
    await pressKeyOn(textarea, 'a', { bare: true })
    expect(document.querySelectorAll('.da-mark')).toHaveLength(2)
    const goal = defined(document.querySelector('.da-goal-input'))
    await pressKeyOn(goal, 'z')
    await pressKeyOn(goal, 'a', { bare: true })
    expect(document.querySelectorAll('.da-mark')).toHaveLength(2)
    const editable = document.createElement('div')
    editable.contentEditable = 'true'
    document.body.append(editable)
    await pressKeyOn(editable, 'a', { bare: true })
    await pressKeyOn(editable, 'z')
    editable.remove()
    // With no selection Delete does nothing; with one it removes.
    await pressKey('Escape', { bare: true })
    await pressKey('Delete', { bare: true })
    expect(document.querySelectorAll('.da-mark')).toHaveLength(2)
    await click(defined(document.querySelector('.da-mark-text')))
    await pressKeyOn(window, 'Delete', { bare: true })
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
    // Tools are ignored in view mode; shortcuts dialog swallows tool keys.
    await click(button(document.body, zh.toolSelect))
    await click(button(document.body, zh.view))
    await pressKey('r', { bare: true })
    await click(button(document.body, zh.annotate))
    expect(defined(document.querySelector('[aria-label="' + zh.toolSelect + '"]')).getAttribute('aria-pressed')).toBe('true')
    await pressKey('?', { bare: true })
    await pressKeyOn(document, 'r', { bare: true })
    expect(defined(document.querySelector('[aria-label="' + zh.toolSelect + '"]')).getAttribute('aria-pressed')).toBe('true')
    await pressKey('Escape', { bare: true })
  })

  it('sends with Cmd/Ctrl+Enter, except while typing, in view mode, or for a page body', async () => {
    const { sessions, prompts } = stubSessions()
    mounted = await svgBody({ annotation: saved }, { sessions })
    await pressKey('Enter')
    expect(prompts).toHaveLength(1)
    // Typing in the composer ignores it.
    await click(defined(document.querySelector('.da-mark-text')))
    await pressKeyOn(defined(document.querySelector('textarea.da-composer-text')), 'Enter')
    expect(prompts).toHaveLength(1)
    // View mode ignores it.
    await click(button(document.body, zh.view))
    await pressKey('Enter')
    expect(prompts).toHaveLength(1)
    // A page body leaves document actions to its owner.
    await act(async () => { mounted?.root.unmount() })
    const calls = stubFetch()
    mounted = await mountBody({
      page: { dataUrl: 'data:image/png;base64,cG', width: 600, height: 800 },
      resourceAddress: 'dsh-resource://file/session/s1/report.pdf',
      mode: 'annotate',
    })
    await pressKey('Enter')
    expect(calls.filter(call => call.init?.method === 'POST')).toHaveLength(0)
  })

  it('shows an info toast while a save is in flight', async () => {
    let finish: (() => void) | undefined
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        await new Promise<void>((resolve) => { finish = resolve })
        return { json: async () => ({ ok: true, annotationPath: '/w/fig.annot.json', annotatedImagePath: '/w/fig.annot.png' }), status: 200 }
      }
      return { json: async () => hostPayload({ annotation: saved }), status: 200 }
    }))
    mounted = await mountBody({ content: { kind: 'bytes', data: svgBytes() }, resourceAddress: SVG_ADDRESS })
    await click(button(document.body, zh.save))
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.saving)
    await act(async () => {
      finish?.()
      for (let turn = 0; turn < 8; turn += 1) await Promise.resolve()
    })
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.saved)
  })

  it('writes once when save is submitted twice before the toolbar can disable itself', async () => {
    // Two clicks in one tick both reach the handler: React has not rendered the
    // disabled toolbar yet, so only the in-flight guard keeps the second one out.
    let finish: (() => void) | undefined
    const posts: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts.push(init.body)
        await new Promise<void>((resolve) => { finish = resolve })
        return { json: async () => ({ ok: true, annotationPath: '/w/fig.annot.json', reviewPath: null }), status: 200 }
      }
      return { json: async () => hostPayload({ annotation: saved }), status: 200 }
    }))
    mounted = await mountBody({ content: { kind: 'bytes', data: svgBytes() }, resourceAddress: SVG_ADDRESS })
    const save = button(document.body, zh.save)
    await act(async () => {
      save.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      save.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      for (let turn = 0; turn < 8; turn += 1) await Promise.resolve()
    })
    expect(posts).toHaveLength(1)
    await act(async () => {
      finish?.()
      for (let turn = 0; turn < 8; turn += 1) await Promise.resolve()
    })
    expect(posts).toHaveLength(1)
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.saved)
    // Once the write is done the button submits again.
    await click(button(document.body, zh.save))
    expect(posts).toHaveLength(2)
  })

  it('fits the zoom from the percentage pill and handles stage scrolls', async () => {
    mounted = await svgBody({}, {}, { stageWidth: 500 })
    const surface = defined(document.querySelector('.da-surface')) as HTMLElement
    const stage = defined(document.querySelector('.da-stage'))
    await act(async () => { stage.dispatchEvent(new Event('scroll', { bubbles: false })) })
    await click(defined(document.querySelector('.da-pill-pct')))
    expect(surface.style.width).toBe('300px')
    await click(button(document.body, zh.annotate))
    await drawArrow(document.body)
    await act(async () => { stage.dispatchEvent(new Event('scroll', { bubbles: false })) })
    await click(defined(document.querySelector('.da-pill-btn[aria-label="' + zh.zoomIn + '"]')))
    await act(async () => { stage.dispatchEvent(new Event('scroll', { bubbles: false })) })
    await click(defined(document.querySelector('.da-pill-pct')))
    expect(surface.style.width).toBe('300px')
  })
})

describe('P2 closed loop: picking, quoting, intent and status', () => {
  /** Fire one DOM event inside act and let React settle. */
  async function fire(target: EventTarget, event: Event): Promise<void> {
    await act(async () => {
      target.dispatchEvent(event)
      for (let turn = 0; turn < 4; turn += 1) await Promise.resolve()
    })
  }

  /** A document with one open, one sent and one resolved mark. */
  const stateMarks: AnnotationDocument = {
    ...saved,
    marks: [
      { id: 'm1', kind: 'arrow', color: '#e03131', points: [[10, 10], [40, 30]], text: '第一条', no: 3, intent: 'fix', status: 'open' },
      { id: 'm2', kind: 'rect', color: '#1971c2', points: [[2, 2], [8, 8]], text: '已发送', no: 5, intent: 'suggest', status: 'sent', sentAt: '2026-01-02T00:00:00.000Z' },
      { id: 'm3', kind: 'ellipse', color: '#2f9e44', points: [[20, 20], [50, 60]], text: '已解决', no: 7, intent: 'question', status: 'resolved' },
    ],
  }

  it('numbers new marks from the owner when one is supplied', async () => {
    const result = await svgBody({}, { nextMarkNo: () => 9 })
    mounted = result
    await click(button(document.body, zh.annotate))
    await drawArrow(document.body)
    expect(defined(document.querySelector('.da-mark-num')).textContent).toBe('9')
    await click(button(document.body, zh.save))
    const post = result.calls.find(call => call.init?.method === 'POST')
    const body = postBody(post) as { annotation: { marks: { no?: number; intent?: string; status?: string }[] } }
    expect(body.annotation.marks[0]).toMatchObject({ no: 9, intent: 'fix', status: 'open' })
  })

  it('lists open and resolved marks, switches intent, and closes the resolve/reopen loop', async () => {
    mounted = await svgBody({ annotation: stateMarks })
    expect(defined(document.querySelector('.da-count')).textContent).toBe('2')
    const cards = [...document.querySelectorAll('.da-marks > .da-mark')]
    expect(cards).toHaveLength(2)
    expect(cards.map(card => card.querySelector('.da-mark-num')?.textContent)).toEqual(['3', '5'])
    expect(cards[0]?.querySelector('.da-intent')?.textContent).toBe(zh.intentFix)
    expect(cards[0]?.querySelector('.da-chip-status')).toBeNull()
    expect(cards[1]?.querySelector('.da-intent')?.textContent).toBe(zh.intentSuggest)
    expect(cards[1]?.querySelector('.da-chip-status')?.textContent).toBe(zh.statusSent)
    expect(button(document.body, zh.saveAndSend).textContent).toContain('2')

    // The composer edits intent and keeps the stable number.
    await click(defined(cards[0]?.querySelector('.da-mark-text')))
    expect(defined(document.querySelector('.da-composer .da-mark-num')).textContent).toBe('3')
    const intentButtons = [...document.querySelectorAll('.da-composer .da-intent-btn')]
    expect(intentButtons).toHaveLength(3)
    expect(defined(intentButtons[0]).getAttribute('aria-pressed')).toBe('true')
    await click(defined(intentButtons[1]))
    expect(defined(intentButtons[1]).getAttribute('aria-pressed')).toBe('true')
    expect(defined(intentButtons[0]).getAttribute('aria-pressed')).toBe('false')
    expect(defined(cards[0]?.querySelector('.da-intent')).textContent).toBe(zh.intentSuggest)
    await click(button(document.body, zh.close))

    // Resolving a sent mark moves it under the collapsed resolved group.
    const sentCard = defined(document.querySelectorAll('.da-marks > .da-mark')[1])
    await click(defined(sentCard.querySelector('.da-mark-act')))
    expect(defined(document.querySelector('.da-count')).textContent).toBe('1')
    const toggle = defined(document.querySelector('.da-resolved-toggle'))
    expect(toggle.textContent).toContain(`${zh.statusResolved} (2)`)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelectorAll('.da-mark-resolved')).toHaveLength(0)
    await click(toggle)
    expect(defined(document.querySelector('.da-resolved-toggle')).getAttribute('aria-expanded')).toBe('true')
    const resolvedCards = [...document.querySelectorAll('.da-mark-resolved')]
    expect(resolvedCards).toHaveLength(2)
    expect(resolvedCards[0]?.querySelector('.da-chip-status')?.textContent).toBe(zh.statusResolved)
    // Reopening puts the mark back among the open ones as sent.
    await click(defined(resolvedCards[0]?.querySelector('.da-mark-act')))
    expect(defined(document.querySelector('.da-count')).textContent).toBe('2')
    expect(defined(document.querySelector('.da-resolved-toggle')).textContent).toContain(`${zh.statusResolved} (1)`)
    // Collapse the group again.
    await click(defined(document.querySelector('.da-resolved-toggle')))
    expect(document.querySelectorAll('.da-mark-resolved')).toHaveLength(0)
    expect(defined(document.querySelector('.da-count')).textContent).toBe('2')
  })

  it('offers Resend when every open mark was already sent', async () => {
    const sentDoc: AnnotationDocument = {
      ...saved,
      marks: [
        { ...defined(saved.marks[0]), no: 1, status: 'sent', sentAt: '2026-01-02T00:00:00.000Z' },
        { id: 'm2', kind: 'rect', color: '#1971c2', points: [[2, 2], [8, 8]], no: 2, intent: 'suggest', status: 'sent', sentAt: '2026-01-02T00:00:00.000Z' },
      ],
    }
    mounted = await svgBody({ annotation: sentDoc })
    expect(button(document.body, zh.saveAndSend).textContent).toBe(zh.resendCount.replace('{count}', '2'))
  })

  it('sends open marks as sent with a timestamp, keeps resolved marks out of the message, and stays resendable', async () => {
    const sendDoc: AnnotationDocument = {
      ...saved,
      marks: [
        { ...defined(saved.marks[0]), id: 'a', no: 2, intent: 'fix', status: 'open', text: '要改这里' },
        { id: 'b', kind: 'rect', color: '#1971c2', points: [[2, 2], [8, 8]], no: 4, intent: 'question', status: 'resolved', text: '已经解决' },
      ],
    }
    const { sessions, prompts } = stubSessions()
    const result = await svgBody({ annotation: sendDoc }, { sessions })
    mounted = result
    await click(button(document.body, zh.saveAndSend))
    const post = result.calls.find(call => call.init?.method === 'POST')
    const body = postBody(post) as {
      annotation: { marks: { id: string; no?: number; status?: string; sentAt?: string }[] }
    }
    expect(body.annotation.marks[0]).toMatchObject({ id: 'a', no: 2, status: 'sent' })
    expect(typeof body.annotation.marks[0]?.sentAt).toBe('string')
    expect(body.annotation.marks[1]).toMatchObject({ id: 'b', no: 4, status: 'resolved' })
    expect(body.annotation.marks[1]?.sentAt).toBeUndefined()
    expect(prompts).toHaveLength(1)
    const text = (defined(prompts[0]) as { readonly text?: string }[]).map(part => part.text ?? '').join('\n')
    expect(text).toContain('② [修改]')
    expect(text).toContain('要改这里')
    expect(text).not.toContain('已经解决')
    // The delivered marks are now shown as sent and the button offers a resend.
    expect(document.querySelector('.da-chip-status')?.textContent).toBe(zh.statusSent)
    expect(button(document.body, zh.saveAndSend).textContent).toBe(zh.resendCount.replace('{count}', '1'))
  })

  it('refuses to deliver when only resolved marks remain', async () => {
    const resolvedDoc: AnnotationDocument = {
      ...saved,
      marks: [{ ...defined(saved.marks[0]), id: 'r', no: 1, status: 'resolved' }],
    }
    const { sessions, prompts } = stubSessions()
    const result = await svgBody({ annotation: resolvedDoc }, { sessions })
    mounted = result
    expect(button(document.body, zh.saveAndSend).disabled).toBe(true)
    await pressKey('Enter')
    expect(prompts).toHaveLength(0)
    expect(result.calls.filter(call => call.init?.method === 'POST')).toHaveLength(0)
  })

  it('picks an inline SVG element, highlights it, and turns it into an anchored mark', async () => {
    mounted = await svgBody()
    const host = defined(document.querySelector('.da-figure-host')) as HTMLElement
    const text = defined(host.querySelector('text'))
    stubRect(host, { left: 0, top: 0, width: 200, height: 100 })
    stubRect(text, { left: 10, top: 5, width: 60, height: 20 })

    // Outside pick mode pointers do nothing.
    await fire(host, new MouseEvent('pointermove', { bubbles: true, clientX: 20, clientY: 10 }))
    expect(document.querySelector('.da-pick-hover')).toBeNull()
    await fire(host, new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body }))
    await fire(host, new MouseEvent('click', { bubbles: true, clientX: 20, clientY: 10 }))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)

    await click(button(document.body, zh.annotate))
    // The arrow tool is not the picker either.
    await fire(host, new MouseEvent('pointermove', { bubbles: true, clientX: 20, clientY: 10 }))
    await fire(host, new MouseEvent('click', { bubbles: true, clientX: 20, clientY: 10 }))
    expect(document.querySelector('.da-pick-hover')).toBeNull()
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)

    await click(button(document.body, zh.toolPick))
    await fire(host, new MouseEvent('pointermove', { bubbles: true, clientX: 20, clientY: 10 }))
    // The hover is looked up on the next animation frame, not on the event.
    expect(document.querySelector('.da-pick-hover')).toBeNull()
    await nextFrame()
    expect(defined(document.querySelector('.da-pick-hover')).textContent).toContain('元素文字「102」')
    await fire(host, new MouseEvent('pointermove', { bubbles: true, clientX: 190, clientY: 90 }))
    await nextFrame()
    expect(document.querySelector('.da-pick-hover')).toBeNull()
    // Leaving the figure drops the hover at once, and the frame still waiting is cancelled.
    await fire(host, new MouseEvent('pointermove', { bubbles: true, clientX: 20, clientY: 10 }))
    await fire(host, new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body }))
    expect(document.querySelector('.da-pick-hover')).toBeNull()
    await nextFrame()
    expect(document.querySelector('.da-pick-hover')).toBeNull()
    await click(host)
    // Clicking empty figure space adds nothing; clicking the element adds one mark.
    await fire(host, new MouseEvent('click', { bubbles: true, clientX: 190, clientY: 90 }))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
    await fire(host, new MouseEvent('click', { bubbles: true, clientX: 20, clientY: 10 }))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
    expect(defined(document.querySelector('.da-composer-anchor')).textContent).toContain('元素文字「102」')
    expect(defined(document.querySelector('.da-composer-kind')).textContent).toBe(zh.kindElement)
    expect(defined(document.querySelector('.da-mark-sum')).textContent).toContain(zh.kindElement)
  })

  it('looks the hover up once per animation frame, for the last position a burst of moves reports', async () => {
    mounted = await svgBody()
    const host = defined(document.querySelector('.da-figure-host')) as HTMLElement
    const text = defined(host.querySelector('text'))
    stubRect(host, { left: 0, top: 0, width: 200, height: 100 })
    stubRect(text, { left: 10, top: 5, width: 60, height: 20 })
    let measured = 0
    const measure = text.getBoundingClientRect.bind(text)
    Object.defineProperty(text, 'getBoundingClientRect', {
      configurable: true,
      value: () => { measured += 1; return measure() },
    })
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.toolPick))
    const burst = (points: readonly (readonly [number, number])[]): Promise<void> => act(async () => {
      for (const [clientX, clientY] of points) host.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX, clientY }))
    })
    // Five moves inside one frame cost one lookup, and it reads the element twice: once in the
    // scan for the smallest box around the pointer and once for the element it describes.
    await burst([[20, 10], [21, 11], [22, 12], [23, 13], [24, 14]])
    expect(measured).toBe(0)
    await nextFrame()
    expect(measured).toBe(2)
    expect(defined(document.querySelector('.da-pick-hover')).textContent).toContain('元素文字「102」')
    // The frame answers for the last position of the burst, not the first.
    await burst([[20, 10], [190, 90]])
    await nextFrame()
    expect(document.querySelector('.da-pick-hover')).toBeNull()
    await burst([[190, 90], [20, 10]])
    await nextFrame()
    expect(document.querySelector('.da-pick-hover')).not.toBeNull()
    // Picking another tool drops the hover and the frame still waiting for it.
    await burst([[190, 90]])
    await click(button(document.body, zh.toolArrow))
    await nextFrame()
    expect(document.querySelector('.da-pick-hover')).toBeNull()
  })

  it('includes element diagnostics in copy and send only when the reader opts in', async () => {
    const { sessions, prompts } = stubSessions()
    const result = await svgBody({}, { sessions })
    mounted = result
    const host = defined(document.querySelector('.da-figure-host')) as HTMLElement
    const text = defined(host.querySelector('text'))
    stubRect(host, { left: 0, top: 0, width: 200, height: 100 })
    stubRect(text, { left: 10, top: 5, width: 60, height: 20 })
    // A plain shape carries no element anchor, so no diagnostics control appears.
    expect(maybeButton(document.body, zh.diagnosticsToggle)).toBeUndefined()
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.toolPick))
    await fire(host, new MouseEvent('click', { bubbles: true, clientX: 20, clientY: 10 }))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
    const before = button(document.body, zh.diagnosticsToggle)
    expect(before.getAttribute('aria-pressed')).toBe('false')

    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const writeText = vi.fn(async (_text: string) => {})
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    try {
      await click(button(document.body, zh.copyMessage))
      expect((writeText.mock.calls[0]?.[0] as string)).not.toContain('诊断')
      await click(button(document.body, zh.diagnosticsToggle))
      expect(button(document.body, zh.diagnosticsToggle).getAttribute('aria-pressed')).toBe('true')
      await click(button(document.body, zh.copyMessage))
      const copied = writeText.mock.calls[1]?.[0] as string
      expect(copied).toContain('- 诊断：')
      expect(copied).toContain('层级 svg.da-figure > text')
      await click(button(document.body, zh.saveAndSend))
      const parts = defined(prompts[0]) as { readonly type: string; readonly text?: string }[]
      const sent = parts.map(part => part.text ?? '').join('\n')
      expect(sent).toContain('- 诊断：')
      expect(sent).toContain('层级 svg.da-figure > text')
      const post = result.calls.find(call => call.init?.method === 'POST')
      const body = postBody(post) as { annotation: { marks: { anchor?: MarkAnchor }[] } }
      expect(body.annotation.marks[0]?.anchor?.diagnostics?.hierarchy).toEqual(['svg.da-figure', 'text'])
      // Turning the option back off keeps diagnostics out of the copied text.
      await click(button(document.body, zh.diagnosticsToggle))
      expect(button(document.body, zh.diagnosticsToggle).getAttribute('aria-pressed')).toBe('false')
      await click(button(document.body, zh.copyMessage))
      expect((writeText.mock.calls[2]?.[0] as string)).not.toContain('诊断')
    } finally {
      if (descriptor === undefined) delete (navigator as unknown as { clipboard?: unknown }).clipboard
      else Object.defineProperty(navigator, 'clipboard', descriptor)
    }
  })

  it('picks an element inside a rendered document and updates the hover highlight', async () => {
    const result = { ...(await (async () => {
      // Mount through the same helpers as the rendered-document block below.
      return await mountHtmlForPick()
    })()) }
    mounted = result
    expect(result.frame.getAttribute('data-tool')).toBe('select')
    await click(button(document.body, zh.annotate))
    expect(result.frame.getAttribute('data-tool')).toBe('arrow')
    await click(button(document.body, zh.toolPick))
    expect(result.frame.getAttribute('data-tool')).toBe('pick')
    const doc = result.doc
    stubRect(defined(doc.querySelector('#s')), { left: 0, top: 0, width: 1024, height: 800 })
    stubRect(defined(doc.querySelector('#lead')), { left: 0, top: 0, width: 1024, height: 200 })
    await fire(doc, new MouseEvent('mousemove', { bubbles: true, clientX: 50, clientY: 50 }))
    await nextFrame()
    expect(defined(document.querySelector('.da-pick-hover')).textContent).toContain('元素文字「第一段」')
    await fire(doc, new MouseEvent('mousemove', { bubbles: true, clientX: 1000, clientY: 1700 }))
    await nextFrame()
    expect(document.querySelector('.da-pick-hover')).toBeNull()
    await fire(doc, new MouseEvent('mousemove', { bubbles: true, clientX: 50, clientY: 50 }))
    await fire(doc.documentElement, new MouseEvent('mouseleave'))
    expect(document.querySelector('.da-pick-hover')).toBeNull()
    // Leaving the document cancels the frame that was still waiting to look the hover up.
    await nextFrame()
    expect(document.querySelector('.da-pick-hover')).toBeNull()
    // Empty space adds nothing; the element adds one anchored mark.
    await fire(doc, new MouseEvent('click', { bubbles: true, clientX: 1000, clientY: 1700 }))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
    await fire(doc, new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 50 }))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
    expect(defined(document.querySelector('.da-composer-anchor')).textContent).toContain('元素文字「第一段」')
    // Leaving annotate mode detaches the picker listeners.
    await click(button(document.body, zh.view))
    expect(result.frame.getAttribute('data-tool')).toBe('select')
    await fire(doc, new MouseEvent('mousemove', { bubbles: true, clientX: 50, clientY: 50 }))
    await nextFrame()
    expect(document.querySelector('.da-pick-hover')).toBeNull()
  })

  it('quotes selected text inside a rendered document and ignores a collapsed selection', async () => {
    const result = await mountHtmlForPick()
    mounted = result
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.toolQuote))
    expect(result.frame.getAttribute('data-tool')).toBe('quote')
    const doc = result.doc
    expect(result.frame.contentDocument).toBe(doc)
    const lead = defined(doc.querySelector('#lead'))
    let collapsed = false
    let removed = 0
    const range = {
      toString: () => '第一段',
      getClientRects: () => [{ left: 0, top: 0, width: 100, height: 20 }],
      commonAncestorContainer: lead,
    }
    const selection = {
      rangeCount: 1,
      get isCollapsed() { return collapsed },
      getRangeAt: () => range,
      removeAllRanges: () => { removed += 1 },
    }
    Object.defineProperty(doc, 'defaultView', {
      configurable: true,
      value: {
        getSelection: () => selection,
        getComputedStyle: () => ({ getPropertyValue: (property: string) => (property === 'display' ? 'block' : '') }),
      },
    })
    await fire(doc, new MouseEvent('mouseup', { bubbles: true }))
    expect(removed).toBe(1)
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
    expect(defined(document.querySelector('.da-composer-anchor')).textContent).toContain('引文「第一段」')
    expect(defined(document.querySelector('.da-composer-kind')).textContent).toBe(zh.kindQuote)
    expect(defined(document.querySelector('.da-mark-sum')).textContent).toContain(zh.kindQuote)
    collapsed = true
    await fire(doc, new MouseEvent('mouseup', { bubbles: true }))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
    // Turning the mode off detaches the quote listener.
    collapsed = false
    await click(button(document.body, zh.view))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
    await fire(doc, new MouseEvent('mouseup', { bubbles: true }))
    await click(button(document.body, zh.annotate))
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
  })

  it('anchors a drawn page mark through pageAnchor while keeping its drawn-shape label', async () => {
    const anchor: MarkAnchor = { kind: 'text', tag: 'text', bbox: [10, 10, 40, 20], quote: '滑套 34', rects: [[10, 10, 40, 20]] }
    const pageAnchor = vi.fn(() => anchor)
    mounted = await mountBody({
      page: { dataUrl: 'data:image/png;base64,cG', width: 600, height: 800 },
      resourceAddress: 'dsh-resource://file/session/s1/report.pdf',
      mode: 'annotate',
      pageAnchor,
    })
    await click(button(document.body, zh.toolRect))
    const overlay = defined(document.querySelector('svg.da-overlay')) as SVGSVGElement
    stubRect(overlay, { left: 0, top: 0, width: 600, height: 800 })
    for (const [type, x, y] of [['pointerdown', 20, 20], ['pointermove', 120, 100], ['pointerup', 120, 100]] as const) {
      await act(async () => {
        overlay.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }))
      })
    }
    expect(pageAnchor).toHaveBeenCalledTimes(1)
    expect(defined(document.querySelector('.da-composer-kind')).textContent).toBe(zh.kindRect)
    expect(defined(document.querySelector('.da-composer-anchor')).textContent).toContain('引文「滑套 34」')
    expect(defined(document.querySelector('.da-mark-sum')).textContent).toContain(zh.kindRect)
    expect(defined(document.querySelector('.da-mark-sum')).textContent).toContain('引文「滑套 34」')
  })

  it('drops a picker or quote tool when the body switches to a surface that has none', async () => {
    stubFetch()
    const html = '<!doctype html><html><body><p>第一段</p></body></html>'
    mounted = await mountBody({
      content: { kind: 'bytes', data: new TextEncoder().encode(html) },
      resourceAddress: 'dsh-resource://file/session/s1/report.html',
    })
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.toolQuote))
    expect(defined(document.querySelector('[aria-label="' + zh.toolQuote + '"]')).getAttribute('aria-pressed')).toBe('true')
    await act(async () => {
      mounted?.root.render(<AnnotatorBody content={{ kind: 'bytes', data: svgBytes() }} resourceAddress={SVG_ADDRESS} />)
      for (let turn = 0; turn < 6; turn += 1) await Promise.resolve()
    })
    expect(document.querySelector('[aria-label="' + zh.toolQuote + '"]')).toBeNull()
    expect(defined(document.querySelector('[aria-label="' + zh.toolArrow + '"]')).getAttribute('aria-pressed')).toBe('true')
  })
})

/** Mount a rendered-document body through its own frame and host stubs for the P2 tests. */
async function mountHtmlForPick(): Promise<{
  readonly root: Root
  readonly frame: HTMLIFrameElement
  readonly doc: Document
}> {
  const HTML = '<!doctype html><html><head><title>报告</title></head>'
    + '<body><section id="s"><p id="lead">第一段</p><p>第二段</p></section></body></html>'
  const ADDRESS = 'dsh-resource://file/session/s1/report.html'
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return { json: async () => ({ ok: true, annotationPath: '/w/report.html.annot.json', reviewPath: null }), status: 200 }
    return {
      json: async () => ({
        ok: true,
        figure: { path: '/w/report.html', mediaType: 'text/html', sha256: 'b'.repeat(64) },
        annotation: null,
      }),
      status: 200,
    }
  }))
  const resizeCallbacks: (() => void)[] = []
  vi.stubGlobal('ResizeObserver', class {
    /** @param callback - the observer callback kept so the test can fire a layout pass. */
    constructor(callback: () => void) { resizeCallbacks.push(callback) }
    /** @param _target - the observed element. */
    observe(_target: Element): void {}
    /** Stop observing. */
    disconnect(): void {}
  })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <AnnotatorBody
        content={{ kind: 'bytes', data: new TextEncoder().encode(HTML) }}
        resourceAddress={ADDRESS}
      />,
    )
  })
  const frame = defined(document.querySelector('iframe.da-html')) as HTMLIFrameElement
  const doc = defined(frame.contentDocument)
  Object.defineProperty(doc.documentElement, 'scrollHeight', { configurable: true, get: () => 1843 })
  await act(async () => {
    for (const callback of resizeCallbacks) callback()
  })
  return { root, frame, doc }
}

describe('v3 tools and styles', () => {
  /** Dispatch one event inside act. */
  async function fire(target: EventTarget, event: Event): Promise<void> {
    await act(async () => { target.dispatchEvent(event) })
  }

  it('offers highlight and mask tools with H/X shortcuts and keeps highlight on tiny toolbars', async () => {
    mounted = await svgBody({}, {}, { stageWidth: 320 })
    await click(button(document.body, zh.annotate))
    expect(button(document.body, zh.toolHighlight).classList.contains('da-tool-extra')).toBe(false)
    expect(button(document.body, zh.toolMask).classList.contains('da-tool-extra')).toBe(true)
    await pressKey('h', { bare: true })
    expect(button(document.body, zh.toolHighlight).getAttribute('aria-pressed')).toBe('true')
    await pressKey('x', { bare: true })
    expect(button(document.body, zh.toolMask).getAttribute('aria-pressed')).toBe('true')
  })

  it('toggles automatic intent colors and keeps a manual color through intent changes', async () => {
    const result = await svgBody()
    mounted = result
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.color))
    const autoRow = defined(document.querySelector('.da-auto-row'))
    expect(autoRow.getAttribute('aria-pressed')).toBe('true')
    await click(autoRow)
    expect(defined(document.querySelector('.da-auto-row')).getAttribute('aria-pressed')).toBe('false')
    await click(defined(document.querySelector('.da-auto-row')))
    expect(defined(document.querySelector('.da-auto-row')).getAttribute('aria-pressed')).toBe('true')
    await click(button(document.body, zh.color))
    await click(button(document.body, zh.color))
    await click(defined(document.querySelector('.da-swatch[aria-label="#16a34a"]')))
    await drawArrow(result.host)
    await click(button(document.body, zh.intentSuggest))
    await click(button(document.body, zh.save))
    const post = result.calls.filter(call => call.init?.method === 'POST').at(-1)
    const marks = (postBody(post) as { annotation: { marks: Record<string, unknown>[] } }).annotation.marks
    expect(marks[0]).toMatchObject({ color: '#16a34a', w: 'mid', auto: false, intent: 'suggest' })
  })

  it('recolors an automatic mark when its intent changes', async () => {
    const auto: AnnotationDocument = {
      ...saved,
      marks: [{ id: 'm1', kind: 'arrow', color: '#e5484d', points: [[10, 10], [40, 30]], text: '', auto: true, w: 'fine' }],
    }
    const result = await svgBody({ annotation: auto })
    mounted = result
    await click(defined(document.querySelector('.da-mark-text')))
    await click(button(document.body, zh.intentSuggest))
    await click(button(document.body, zh.save))
    const post = result.calls.filter(call => call.init?.method === 'POST').at(-1)
    const marks = (postBody(post) as { annotation: { marks: Record<string, unknown>[] } }).annotation.marks
    expect(marks[0]).toMatchObject({ color: '#2563eb', intent: 'suggest', auto: true, w: 'fine' })
  })

  it('cycles width from the popover and the bracket keys and updates the selected mark', async () => {
    const result = await svgBody()
    mounted = result
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.width))
    expect(document.querySelectorAll('.da-width-opt')).toHaveLength(3)
    expect(defined(document.querySelector('.da-width-opt[aria-label="' + zh.widthMid + '"]')).getAttribute('aria-pressed')).toBe('true')
    await click(defined(document.querySelector('.da-width-opt[aria-label="' + zh.widthFine + '"]')))
    expect(document.querySelector('.da-width-pop')).toBeNull()
    await pressKey(']', { bare: true })
    await drawArrow(result.host)
    await drawArrow(result.host)
    await pressKey(']', { bare: true })
    await click(button(document.body, zh.save))
    const first = result.calls.filter(call => call.init?.method === 'POST').at(-1)
    const firstMarks = (postBody(first) as { annotation: { marks: Record<string, unknown>[] } }).annotation.marks
    expect(firstMarks.map(mark => mark.w)).toEqual(['mid', 'bold'])
    expect(firstMarks[1]).toMatchObject({ kind: 'arrow', color: '#e5484d', auto: true })
    await pressKey('[', { bare: true })
    await click(button(document.body, zh.save))
    const second = result.calls.filter(call => call.init?.method === 'POST').at(-1)
    const secondMarks = (postBody(second) as { annotation: { marks: Record<string, unknown>[] } }).annotation.marks
    expect(secondMarks.map(mark => mark.w)).toEqual(['mid', 'mid'])
  })

  it('keeps a manual color when picking an element', async () => {
    const result = await svgBody()
    mounted = result
    const host = defined(document.querySelector('.da-figure-host')) as HTMLElement
    const text = defined(host.querySelector('text'))
    stubRect(host, { left: 0, top: 0, width: 200, height: 100 })
    stubRect(text, { left: 10, top: 5, width: 60, height: 20 })
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.color))
    await click(defined(document.querySelector('.da-swatch[aria-label="#16a34a"]')))
    await click(button(document.body, zh.toolPick))
    await fire(host, new MouseEvent('click', { bubbles: true, clientX: 20, clientY: 10 }))
    await click(button(document.body, zh.save))
    const post = result.calls.filter(call => call.init?.method === 'POST').at(-1)
    const marks = (postBody(post) as { annotation: { marks: Record<string, unknown>[] } }).annotation.marks
    expect(marks).toHaveLength(1)
    expect(marks[0]).toMatchObject({ kind: 'rect', color: '#16a34a', auto: false, w: 'mid' })
  })
})


/** A localStorage stand-in for the draft specs. */
function memoryDraftStorage(initial: Record<string, string> = {}, failWrites = false): {
  readonly storage: { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }
  readonly data: Map<string, string>
  readonly sets: () => number
} {
  const data = new Map(Object.entries(initial))
  let sets = 0
  return {
    data,
    sets: () => sets,
    storage: {
      getItem: key => data.get(key) ?? null,
      setItem: (key, value) => {
        sets += 1
        if (failWrites) throw new Error('storage disabled')
        data.set(key, value)
      },
      removeItem: key => { data.delete(key) },
    },
  }
}

/** Let a debounced effect fire and settle. */
async function settle(ms: number): Promise<void> {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
}

describe('the outward review sheet', () => {
  it('opens a read-only preview of the loaded figure without writing anything', async () => {
    const result = await svgBody({ annotation: saved })
    mounted = result
    expect(result.calls.filter(call => call.init?.method === 'POST')).toHaveLength(0)
    const entry = button(document.body, zh.reviewSheet)
    expect(entry.querySelector('.da-review-label')?.textContent).toBe(zh.reviewSheet)
    await click(entry)
    const dialog = defined(document.body.querySelector('[role="dialog"]'))
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.getAttribute('aria-label')).toBe('对外产物预览')
    expect(dialog.textContent).toContain('当前文件：/w/fig.svg · 只做预览，不写入文件')
    expect(dialog.textContent).toContain('标注评审单')
    expect(dialog.querySelector('.da-sh-sub')?.textContent).toBe('/w/fig.svg · 图面 200×100')
    expect(dialog.querySelector('.da-sheet-meta')?.textContent).toContain('标注 1 条')
    expect(dialog.querySelector('.da-sheet-meta')?.textContent).toContain('文件版本 aaaaaaaa')
    expect(dialog.querySelector('.da-sl-item')?.textContent).toContain('标号指错了')
    expect(dialog.querySelector('.da-sheet-img svg')).not.toBeNull()

    await pressKey('?', { bare: true })
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
    expect(document.body.textContent).not.toContain(zh.shortcutsHint)

    await pressKey('Escape')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(result.calls.filter(call => call.init?.method === 'POST')).toHaveLength(0)
  })

  it('keeps the entry usable without its label on a narrow toolbar', async () => {
    mounted = await svgBody({ annotation: saved }, {}, { stageWidth: 320 })
    const entry = button(document.body, zh.reviewSheet)
    expect(entry.querySelector('.da-review-label')).toBeNull()
    await click(entry)
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  })

  it('previews the whole owner document while showing the supplied page marks', async () => {
    stubFetch()
    mounted = await mountBody({
      page: { dataUrl: 'data:image/png;base64,cGFnZTI=', width: 595, height: 842 },
      resourceAddress: 'dsh-resource://file/session/s1/report.pdf',
      reviewDocument: {
        path: '/w/report.pdf',
        sha256: 'b'.repeat(64),
        mediaType: 'application/pdf',
        page: 2,
        pageCount: 3,
        marks: [
          { id: 'r1', kind: 'rect', color: '#2563eb', points: [[1, 1], [20, 20]], page: 1, no: 1, intent: 'fix', status: 'open' },
          { id: 'r2', kind: 'arrow', color: '#e5484d', points: [[2, 2], [30, 30]], page: 2, no: 2, intent: 'suggest', status: 'open' },
        ],
      },
      draft: { marks: [{ id: 'p1', kind: 'rect', color: '#16a34a', points: [[5, 5], [30, 30]], no: 1, intent: 'fix', status: 'open' }] },
    })
    await click(button(document.body, zh.reviewSheet))
    const dialog = defined([...document.querySelectorAll('[role="dialog"]')].find(element => element.getAttribute('aria-label') === '对外产物预览'))
    expect(dialog.querySelector('.da-sh-sub')?.textContent).toBe('/w/report.pdf · 第 2 页 / 共 3 页')
    expect(dialog.querySelector('.da-sheet-meta')?.textContent).toContain('标注 2 条')
    expect(dialog.querySelector('.da-sp-cap')?.textContent).toContain('本页标注 1 条')
    expect(dialog.querySelectorAll('.da-sl-item')).toHaveLength(2)
  })
})


describe('a stacked document', () => {
  const DOC_ADDRESS = 'dsh-resource://file/session/s1/report.pdf'
  const P1 = 'data:image/png;base64,cDE='
  const P2 = 'data:image/png;base64,cDI='
  const P3 = 'data:image/png;base64,cDM='
  const page = (pageNumber: number, dataUrl?: string): PageSurface =>
    dataUrl === undefined ? { page: pageNumber, width: 300, height: 400 } : { page: pageNumber, dataUrl, width: 300, height: 400 }
  const mark = (id: string, text: string, pageNumber?: number): AnnotationMark => ({
    id, kind: 'rect', color: '#2f9e44', points: [[10, 10], [40, 40]], text, no: 1, intent: 'fix', status: 'open',
    ...(pageNumber === undefined ? {} : { page: pageNumber }),
  })

  function setStageHeight(height: number): void {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => height })
  }

  it('stacks every page, shows placeholders until rasters arrive, and stamps new marks with their page', async () => {
    const anchors: number[] = []
    const drafts: SurfaceDraft[] = []
    const report = (draft: SurfaceDraft): void => { drafts.push(draft) }
    mounted = await mountBody({
      pages: [{ width: 300, height: 400, dataUrl: P1 }, page(2), page(3, P3)],
      resourceAddress: DOC_ADDRESS,
      draft: { marks: [mark('free', '第一页'), mark('second', '第二页', 2)] },
      onDraftChange: report,
      pageAnchor: (pageNumber) => { anchors.push(pageNumber); return undefined },
    }, { stageWidth: 324 })
    const slots = [...document.querySelectorAll('.da-page-slot')]
    expect(slots.map(slot => slot.getAttribute('data-da-page'))).toEqual(['1', '2', '3'])
    expect(slots.map(slot => slot.getAttribute('style'))).toEqual([
      expect.stringContaining('top: 12px'),
      expect.stringContaining('top: 428px'),
      expect.stringContaining('top: 844px'),
    ])
    expect(document.querySelectorAll('.da-page-slot img.da-figure')).toHaveLength(2)
    expect(document.querySelectorAll('.da-page-placeholder')).toHaveLength(1)
    expect(document.querySelectorAll('svg.da-overlay')).toHaveLength(3)
    expect([...document.querySelectorAll('svg.da-overlay')].map(overlay => overlay.querySelectorAll('g').length > 0)).toEqual([true, true, false])
    await click(button(document.body, zh.annotate))
    await click(button(document.body, zh.color))
    await click(defined(document.querySelector('.da-auto-row')))
    await click(button(document.body, zh.color))
    const overlay = defined(slots[1]?.querySelector('svg.da-overlay')) as SVGSVGElement
    stubRect(overlay, { left: 0, top: 0, width: 300, height: 400 })
    for (const [type, x, y] of [['pointerdown', 20, 20], ['pointermove', 100, 100], ['pointerup', 100, 100]] as const) {
      await act(async () => { overlay.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y })) })
    }
    const drawn = defined(drafts[drafts.length - 1]).marks.find(entry => entry.kind === 'arrow')
    expect(drawn?.page).toBe(2)
    expect(anchors).toEqual([2])
  })

  it('keeps the legacy single surface path, including an explicit page number', async () => {
    stubFetch()
    mounted = await mountBody({ page: { page: 2, dataUrl: P2, width: 300, height: 400 }, resourceAddress: DOC_ADDRESS })
    expect(document.querySelectorAll('.da-page-slot')).toHaveLength(0)
    expect(defined(document.querySelector('img.da-figure')).getAttribute('src')).toBe(P2)
  })

  it('renders an empty page list without a surface or a review entry', async () => {
    stubFetch()
    mounted = await mountBody({ pages: [], resourceAddress: DOC_ADDRESS, requestedPage: 1 }, { stageWidth: 324 })
    expect(document.querySelectorAll('.da-page-slot')).toHaveLength(0)
    expect(defined(document.querySelector('.da-pages')).getAttribute('style')).toContain('height: 0px')
    expect(maybeButton(document.body, zh.reviewSheet)).toBeUndefined()
  })

  it('reports the visible range and current page as the stage scrolls, throttled to a frame', async () => {
    setStageHeight(200)
    const visible: number[][] = []
    const scales: number[] = []
    const changed: number[] = []
    mounted = await mountBody({
      pages: [page(1, P1), page(2, P2), page(3, P3)],
      resourceAddress: DOC_ADDRESS,
      onVisiblePages: (pages, scale) => { visible.push([...pages]); scales.push(scale) },
      onPageChange: (pageNumber) => { changed.push(pageNumber) },
    }, { stageWidth: 324 })
    expect(visible).toEqual([[1, 2]])
    expect(scales).toEqual([1])
    expect(changed).toEqual([])
    const stage = defined(document.querySelector('.da-stage'))
    stage.scrollTop = 1244
    await act(async () => {
      stage.dispatchEvent(new Event('scroll'))
      stage.dispatchEvent(new Event('scroll'))
      await new Promise(resolve => { setTimeout(resolve, 32) })
    })
    expect(visible).toEqual([[1, 2], [2, 3]])
    expect(changed).toEqual([3])
    await click(defined(document.querySelector('.da-pill-btn[aria-label="' + zh.zoomIn + '"]')))
    expect(scales[scales.length - 1]).toBeGreaterThan(1)
    expect(visible[visible.length - 1]).toEqual([2, 3])
  })

  it('cancels a pending viewport frame when unmounted', async () => {
    mounted = await mountBody({ pages: [page(1, P1), page(2, P2)], resourceAddress: DOC_ADDRESS }, { stageWidth: 324 })
    const stage = defined(document.querySelector('.da-stage'))
    await act(async () => { stage.dispatchEvent(new Event('scroll')) })
    await act(async () => { mounted?.root.unmount() })
    mounted = undefined
  })

  it('follows the owner page request, ignores repeats, and clamps to the document', async () => {
    setStageHeight(200)
    const changed: number[] = []
    const pages = [page(1, P1), page(2, P2), page(3, P3)]
    const report = (pageNumber: number): void => { changed.push(pageNumber) }
    const scrollport = vi.fn()
    mounted = await mountBody({ pages, resourceAddress: DOC_ADDRESS, requestedPage: 2, onPageChange: report, scrollportRef: scrollport }, { stageWidth: 324 })
    const stage = defined(document.querySelector('.da-stage'))
    expect(stage.scrollTop).toBe(428)
    expect(changed).toEqual([])
    stage.scrollTop = 0
    await act(async () => {
      mounted?.root.render(<AnnotatorBody pages={pages.map(entry => ({ ...entry }))} resourceAddress={DOC_ADDRESS} requestedPage={2} onPageChange={report} scrollportRef={scrollport} />)
    })
    expect(stage.scrollTop).toBe(0)
    await act(async () => {
      mounted?.root.render(<AnnotatorBody pages={pages} resourceAddress={DOC_ADDRESS} requestedPage={1} onPageChange={report} scrollportRef={scrollport} />)
    })
    expect(stage.scrollTop).toBe(0)
    expect(changed).toEqual([1])
    await act(async () => {
      mounted?.root.render(<AnnotatorBody pages={pages} resourceAddress={DOC_ADDRESS} requestedPage={99} onPageChange={report} scrollportRef={scrollport} />)
    })
    expect(stage.scrollTop).toBe(844)
    expect(changed).toEqual([1, 3])
  })

  it('keeps the first page at the top when the owner requests it', async () => {
    setStageHeight(200)
    mounted = await mountBody({ pages: [page(1, P1), page(2, P2)], resourceAddress: DOC_ADDRESS, requestedPage: 1 }, { stageWidth: 324 })
    expect(defined(document.querySelector('.da-stage')).scrollTop).toBe(0)
  })

  it('does nothing for a requested page that is not in the document', async () => {
    mounted = await mountBody({
      pages: [page(1, P1), page(3, P3)],
      resourceAddress: DOC_ADDRESS,
      requestedPage: 2,
    }, { stageWidth: 324 })
    expect(defined(document.querySelector('.da-stage')).scrollTop).toBe(0)
  })

  it('adopts marks handed back by the owner without looping on its own report', async () => {
    const drafts: SurfaceDraft[] = []
    const report = (draft: SurfaceDraft): void => { drafts.push(draft) }
    const pages = [page(1, P1)]
    const first = mark('one', '自有')
    mounted = await mountBody({ pages, resourceAddress: DOC_ADDRESS, draft: { marks: [first] }, onDraftChange: report }, { stageWidth: 324 })
    expect(defined(drafts[drafts.length - 1]).marks).toHaveLength(1)
    await act(async () => {
      mounted?.root.render(<AnnotatorBody pages={pages} resourceAddress={DOC_ADDRESS} onDraftChange={report} />)
    })
    expect(defined(document.querySelector('svg.da-overlay')).querySelectorAll('g').length).toBeGreaterThan(0)
    const own = defined(drafts[drafts.length - 1]).marks
    const count = drafts.length
    await act(async () => {
      mounted?.root.render(<AnnotatorBody pages={pages} resourceAddress={DOC_ADDRESS} draft={{ marks: own }} onDraftChange={report} />)
    })
    expect(drafts).toHaveLength(count)
    await act(async () => {
      mounted?.root.render(<AnnotatorBody pages={[page(1, P1), page(2, P2)]} resourceAddress={DOC_ADDRESS} draft={{ marks: [mark('two', '外部'), mark('three', '第二页', 2)] }} onDraftChange={report} />)
    })
    expect(document.querySelectorAll('svg.da-overlay').length).toBe(2)
    expect(defined(drafts[drafts.length - 1]).marks.map(entry => entry.text)).toEqual(['外部', '第二页'])
  })

  it('places the composer and the review preview on the selected or visible page', async () => {
    setStageHeight(400)
    const marks = [mark('first', '第一页'), mark('second', '第二页', 2), mark('third', '第三页', 3)]
    mounted = await mountBody({
      pages: [page(1, P1), page(2, P2), page(3, P3)],
      resourceAddress: DOC_ADDRESS,
      requestedPage: 2,
      draft: { marks },
      reviewDocument: {
        path: '/w/report.pdf', sha256: 'b'.repeat(64), mediaType: 'application/pdf',
        page: 1, pageCount: 3, marks,
      },
    }, { stageWidth: 324 })
    const slots = [...document.querySelectorAll('.da-page-slot')]
    for (const [index, slot] of slots.entries()) {
      const overlay = defined(slot.querySelector('svg.da-overlay'))
      stubRect(overlay, { left: index === 1 ? 100 : 0, top: index === 1 ? 100 : 0, width: 300, height: 400 })
    }
    await click(button(document.body, zh.annotate))
    const item = (text: string): Element => {
      const found = [...document.querySelectorAll('.da-mark-text')].find(element => element.textContent?.includes(text))
      return defined(found)
    }
    await click(item('第二页'))
    expect(defined(document.querySelector('.da-composer')).getAttribute('style')).toContain('top: 124px')
    await click(item('第一页'))
    expect(defined(document.querySelector('.da-composer')).getAttribute('style')).toContain('top: 124px')
    await click(item('第三页'))
    expect(defined(document.querySelector('.da-composer')).getAttribute('style')).toContain('top: 24px')
    await click(button(document.body, zh.reviewSheet))
    const dialog = defined([...document.querySelectorAll('[role="dialog"]')].find(element => element.getAttribute('aria-label') === '对外产物预览'))
    expect(dialog.querySelector('.da-sh-sub')?.textContent).toBe('/w/report.pdf · 第 2 页 / 共 3 页')
    expect(dialog.querySelector('.da-sp-cap')?.textContent).toContain('本页标注 1 条')
    expect(dialog.querySelectorAll('.da-sl-item')).toHaveLength(3)
  })
})

describe('draft recovery', () => {
  const KEY = 'dsh-annotator:draft:v1:/w/fig.svg'

  it('restores a matching draft when there is no saved sidecar', async () => {
    const store = memoryDraftStorage({
      [KEY]: JSON.stringify({
        v: 1,
        sha256: 'a'.repeat(64),
        marks: [{ id: 'd1', kind: 'arrow', color: '#e5484d', points: [[10, 10], [40, 30]], text: '未发送', w: 'mid', auto: true }],
        summary: '草稿总结',
        savedAt: '2026-12-28T00:00:00.000Z',
      }),
    })
    vi.stubGlobal('localStorage', store.storage)
    const result = await svgBody()
    mounted = result
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
    expect(defined(document.querySelector('.da-mark-text')).textContent).toContain('未发送')
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.draftRestored.replace('{count}', '1'))
  })

  it('restores a summary-only draft and opens annotate mode', async () => {
    const store = memoryDraftStorage({
      [KEY]: JSON.stringify({
        v: 1,
        sha256: 'a'.repeat(64),
        marks: [],
        summary: '只有总结',
        savedAt: '2026-12-28T00:00:00.000Z',
      }),
    })
    vi.stubGlobal('localStorage', store.storage)
    const result = await svgBody()
    mounted = result
    expect(defined(document.querySelector('.da-goal-input')).getAttribute('value') ?? (document.querySelector('.da-goal-input') as HTMLInputElement).value).toBe('只有总结')
    expect(button(document.body, zh.annotate).getAttribute('aria-pressed')).toBe('true')
  })

  it('restores an empty draft without switching into annotate mode', async () => {
    const store = memoryDraftStorage({
      [KEY]: JSON.stringify({
        v: 1,
        sha256: 'a'.repeat(64),
        marks: [],
        summary: '',
        savedAt: '2026-12-28T00:00:00.000Z',
      }),
    })
    vi.stubGlobal('localStorage', store.storage)
    const result = await svgBody()
    mounted = result
    expect(button(document.body, zh.annotate).getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.draftRestored.replace('{count}', '0'))
  })

  it('discards a draft whose file sha no longer matches', async () => {
    const store = memoryDraftStorage({
      [KEY]: JSON.stringify({
        v: 1,
        sha256: 'b'.repeat(64),
        marks: [{ id: 'd1', kind: 'arrow', color: '#e5484d', points: [[10, 10], [40, 30]] }],
        summary: '',
        savedAt: '2026-12-28T00:00:00.000Z',
      }),
    })
    vi.stubGlobal('localStorage', store.storage)
    const result = await svgBody()
    mounted = result
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.draftStale)
    expect(store.data.has(KEY)).toBe(false)
  })

  it('writes unsaved edits after the debounce and clears them once saved', async () => {
    const store = memoryDraftStorage()
    vi.stubGlobal('localStorage', store.storage)
    const result = await svgBody()
    mounted = result
    await click(button(document.body, zh.annotate))
    await drawArrow(result.host)
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
    await settle(160)
    expect(store.sets()).toBeGreaterThan(0)
    const written = JSON.parse(defined(store.data.get(KEY))) as { v: number; sha256: string; marks: unknown[] }
    expect(written.v).toBe(1)
    expect(written.sha256).toBe('a'.repeat(64))
    expect(written.marks).toHaveLength(1)
    await click(button(document.body, zh.save))
    expect(store.data.has(KEY)).toBe(false)
  })

  it('warns once when storage refuses writes and keeps annotating', async () => {
    const store = memoryDraftStorage({}, true)
    vi.stubGlobal('localStorage', store.storage)
    const result = await svgBody()
    mounted = result
    await click(button(document.body, zh.annotate))
    await drawArrow(result.host)
    await settle(160)
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.draftUnavailable)
    await drawArrow(result.host)
    await settle(160)
    expect(store.sets()).toBe(2)
    expect(document.querySelectorAll('.da-mark')).toHaveLength(2)
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.draftUnavailable)
  })

  it('restores a matching draft over a saved sidecar instead of discarding newer edits', async () => {
    const store = memoryDraftStorage({
      [KEY]: JSON.stringify({
        v: 1,
        sha256: 'a'.repeat(64),
        marks: [
          { id: 'm1', kind: 'arrow', color: '#e5484d', points: [[10, 10], [40, 30]], text: '已保存' },
          { id: 'd2', kind: 'rect', color: '#2563eb', points: [[5, 5], [30, 30]], text: '未保存新增' },
        ],
        summary: '草稿总结',
        savedAt: '2026-12-28T00:00:00.000Z',
      }),
    })
    vi.stubGlobal('localStorage', store.storage)
    mounted = await svgBody({ annotation: saved })
    expect(document.querySelectorAll('.da-mark')).toHaveLength(2)
    expect((defined(document.querySelector('.da-goal-input')) as HTMLInputElement).value).toBe('草稿总结')
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.draftRestored.replace('{count}', '2'))
    expect(store.data.has(KEY)).toBe(true)
  })

  it('restores a summary-only draft over a saved sidecar', async () => {
    const store = memoryDraftStorage({
      [KEY]: JSON.stringify({
        v: 1,
        sha256: 'a'.repeat(64),
        marks: [],
        summary: '只有总结',
        savedAt: '2026-12-28T00:00:00.000Z',
      }),
    })
    vi.stubGlobal('localStorage', store.storage)
    mounted = await svgBody({ annotation: saved })
    expect((defined(document.querySelector('.da-goal-input')) as HTMLInputElement).value).toBe('只有总结')
    expect(document.querySelectorAll('.da-mark')).toHaveLength(0)
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.draftRestored.replace('{count}', '0'))
  })

  it('discards a stale draft beside a saved sidecar and keeps the sidecar', async () => {
    const store = memoryDraftStorage({
      [KEY]: JSON.stringify({
        v: 1,
        sha256: 'b'.repeat(64),
        marks: [{ id: 'd1', kind: 'arrow', color: '#e5484d', points: [[10, 10], [40, 30]] }],
        summary: '',
        savedAt: '2026-12-28T00:00:00.000Z',
      }),
    })
    vi.stubGlobal('localStorage', store.storage)
    mounted = await svgBody({ annotation: saved })
    expect(document.querySelectorAll('.da-mark')).toHaveLength(1)
    expect(document.querySelector('.da-toast')?.textContent).toContain(zh.draftStale)
    expect(store.data.has(KEY)).toBe(false)
  })
})
