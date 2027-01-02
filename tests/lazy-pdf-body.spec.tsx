// @vitest-environment jsdom
/** The lazy boundary: the chunk is fetched on demand, and copy resolves before it does. */
import { act, useEffect, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnnotatorBodyProps } from '../src/client/AnnotatorBody'
import { LazyPdfBody, type LazyPdfBodyProps } from '../src/client/LazyPdfBody'
import { en, zh } from '../src/client/locales'
// For its side effect: React only flushes updates from act() when the
// environment says the test is an act environment, and that flag is global.
import './dom'

/** The chunk, as the boundary's dynamic import names it. */
const CHUNK = '../src/client/pdf/pdf'

/** What the chunk's PDF opener was handed, one entry per open. */
const opened = vi.hoisted(() => ({ calls: [] as unknown[] }))

vi.mock('../src/client/pdf/runtime', () => ({
  // Same shape as the real opener: PDF.js takes bytes or a string, nothing else.
  openPdf: async (data: unknown) => {
    opened.calls.push(data)
    if (!(data instanceof Uint8Array)) throw new Error('Invalid PDF binary data: either TypedArray, string, or array-like object is expected in the data property.')
    return {
      pageCount: 1,
      size: async () => ({ width: 100, height: 100, transform: [1, 0, 0, -1, 0, 100] }),
      render: async () => ({ dataUrl: 'data:image/png;base64,p1', width: 100, height: 100, pixelWidth: 100, pixelHeight: 100 }),
      text: async () => [],
      destroy: async () => {},
    }
  },
}))

/** The annotator double the chunk receives through its props. */
function StubBody(props: AnnotatorBodyProps): ReactNode {
  useEffect(() => { props.onVisiblePages?.([1], 1) }, [props.onVisiblePages])
  return <span>{`stub pages ${props.pages?.map(page => page.dataUrl ?? 'none').join(',') ?? 'none'}`}</span>
}

/** Record the measure callback the body registers, then fire it. */
class StubResizeObserver {
  /**
   * @param callback - the measure callback the body registered.
   */
  constructor(callback: () => void) { this.callback = callback }
  private readonly callback: () => void
  /** Fire the measurement once, so the pane has a width. */
  observe(): void { this.callback() }
  /** Nothing to release. */
  disconnect(): void {}
}

let roots: Root[] = []

/** Render the lazy boundary without waiting for the chunk. */
function renderSync(props: Partial<LazyPdfBodyProps> = {}): { readonly host: HTMLElement; readonly root: Root } {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  // The defaults are the injected seats the slot would supply; a spec that
  // passes its own overrides them, including by leaving one out on purpose.
  const seats = {
    content: { kind: 'bytes', data: new Uint8Array([1]) },
    resourceAddress: 'dsh-resource://file/session/s1/report.pdf',
    AnnotatorBody: StubBody,
    seat: {
      load: async () => ({ path: '/w/report.pdf', mediaType: 'application/pdf', sha256: 'a'.repeat(64), annotation: null }),
      save: async () => ({ annotationPath: '/w/a.annot.json', reviewPath: null }),
      send: async () => [],
      drafts: {
        read: () => ({ state: 'none' }),
        write: () => true,
        clear: () => {},
      },
    },
    ...props,
  } as LazyPdfBodyProps
  act(() => {
    root.render(<LazyPdfBody {...seats} />)
  })
  return { host, root }
}

/**
 * The chunk this spec drives, imported once up front.
 *
 * What is under test is the boundary, not how long the transform of a megabyte of
 * inlined PDF.js takes: awaiting this in `settle` means the first check waits for
 * the module, and every later one finds it in the cache.
 */
const chunkLoaded = import('../src/client/pdf/pdf')

/** Let the chunk arrive and the page render. */
async function settle(): Promise<void> {
  await chunkLoaded
  for (let turn = 0; turn < 12; turn += 1) {
    await act(async () => {
      await new Promise(resolve => { setTimeout(resolve, 0) })
    })
  }
}

beforeEach(() => {
  roots = []
  opened.calls = []
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 })
  vi.stubGlobal('ResizeObserver', StubResizeObserver)
})

afterEach(() => {
  for (const root of roots) root.unmount()
  roots = []
  // A spec that made the chunk fail to load must not leave that standing.
  vi.doUnmock(CHUNK)
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
})

describe('the lazy PDF body', () => {
  it('shows the loading copy, then renders the chunk', async () => {
    const { host } = renderSync({ localeId: 'zh' })
    expect(host.textContent).toContain(zh.pdfRendering)
    await settle()
    expect(host.textContent).toContain('stub pages data:image/png;base64,p1')
  })

  it('shows a retry when the chunk fails to arrive, and loads it on retry', async () => {
    // A chunk script that never arrives (a dropped connection, a host that
    // restarted) must be a visible state with a way out, not a throw at the shell.
    vi.doMock(CHUNK, () => { throw new Error('chunk script failed to load') })
    const { host } = renderSync({ localeId: 'zh' })
    await settle()
    expect(host.textContent).toContain(zh.pdfRendererFailed)
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
    expect(host.textContent).not.toContain('stub pages')
    // The retry asks again, and this time the chunk arrives — but not at once, so the
    // loading copy is what is on screen in between on every platform: a chunk that is
    // already in the module cache can settle inside the very act() that delivered
    // the click (it does so on Linux CI, and did not on macOS).
    vi.doMock(CHUNK, async () => {
      await new Promise(resolve => { setTimeout(resolve, 30) })
      return vi.importActual<typeof import('../src/client/pdf/pdf')>(CHUNK)
    })
    const retry = host.querySelector<HTMLButtonElement>('button.da-btn')
    if (retry === null) throw new Error('the failure state rendered no retry')
    expect(retry.textContent).toBe(zh.pdfRendererRetry)
    await act(async () => { retry.click() })
    expect(host.textContent).toContain(zh.pdfRendering)
    expect(host.textContent).not.toContain(zh.pdfRendererFailed)
    await act(async () => { await new Promise(resolve => { setTimeout(resolve, 60) }) })
    await settle()
    expect(host.textContent).toContain('stub pages data:image/png;base64,p1')
    expect(host.querySelector('.da-chunk-failed')).toBeNull()
  })

  it('does not touch a body that unmounted before the chunk arrived', async () => {
    // Both ways the import can settle: the chunk comes, or it fails.
    const gone = renderSync({ localeId: 'zh' })
    act(() => { gone.root.unmount() })
    roots = []
    vi.doMock(CHUNK, () => { throw new Error('chunk script failed to load') })
    const refused = renderSync({ localeId: 'zh' })
    act(() => { refused.root.unmount() })
    roots = []
    await settle()
    expect(gone.host.textContent).toBe('')
    expect(refused.host.textContent).toBe('')
  })

  it('hands the chunk native bytes, whether the host delivered bytes or a Blob', async () => {
    // DSH Patent 0.2 delivers bytes; they reach the opener as they are.
    renderSync({ localeId: 'zh' })
    await settle()
    expect(opened.calls).toEqual([new Uint8Array([1])])
    opened.calls = []
    // DSH 0.4.1 delivers a Blob; the boundary reads it first, because PDF.js
    // refuses anything that is not bytes and the chunk must not know why.
    const { host } = renderSync({ localeId: 'zh', content: { kind: 'bytes', data: new Blob([new Uint8Array([1])]) } })
    expect(host.textContent).toContain(zh.pdfRendering)
    expect(opened.calls).toEqual([])
    await settle()
    expect(opened.calls).toEqual([new Uint8Array([1])])
    expect(host.textContent).toContain('stub pages data:image/png;base64,p1')
  })

  it('uses the bound translator when the shell supplies one', async () => {
    const seen: string[] = []
    const { host } = renderSync({
      localeId: 'en',
      t: (key: string) => { seen.push(key); return `bound:${key}` },
    })
    expect(host.textContent).toContain('bound:pdfRendering')
    expect(seen).toContain('pdfRendering')
  })

  it('falls back to English copy when no translator is bound', async () => {
    const { host } = renderSync({ localeId: 'en-US' })
    expect(host.textContent).toContain(en.pdfRendering)
  })

  it('falls back to the product language when the locale service reports none', async () => {
    const { host } = renderSync({})
    expect(host.textContent).toContain(zh.pdfRendering)
  })
})
