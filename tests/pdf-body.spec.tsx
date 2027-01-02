// @vitest-environment jsdom
/** The PDF body: one document, its pages stacked, and one save for all of it. */
import { act, useEffect, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnnotationDocument, AnnotationMark } from '../src/shared/annotation'
import type { AnnotatorBodyProps } from '../src/client/AnnotatorBody'
import type { DocumentSeat, PagedAnnotationInput, PageImage } from '../src/client/document-seat'
import type { DraftRead } from '../src/client/draft-storage'
import type { PdfBodyProps } from '../src/client/pdf/PdfBody'
import { PdfBody } from '../src/client/pdf/pdf'
import { zh } from '../src/client/locales'
import { defined } from './dom'

/** What the runtime double answers, per spec. */
const runtime = vi.hoisted(() => ({
  pages: 3,
  size: { width: 600, height: 800 } as { width: number; height: number; transform: readonly number[] },
  openFails: null as unknown,
  sizeFails: null as unknown,
  renderFails: null as unknown,
  destroyed: 0,
  rendered: [] as { readonly page: number; readonly scale: number }[],
  deferOpen: false,
  deferSize: false,
  deferRender: false,
  settleOpen: null as null | (() => void),
  sizeGate: null as null | Promise<void>,
  settleSize: null as null | (() => void),
  pendingRenders: [] as (() => void)[],
  texts: {} as Record<number, readonly { readonly text: string; readonly rect: readonly [number, number, number, number] }[]>,
  textFails: null as unknown,
}))

vi.mock('../src/client/pdf/runtime', () => ({
  openPdf: async () => {
    if (runtime.deferOpen) await new Promise<void>((resolve) => { runtime.settleOpen = resolve })
    if (runtime.openFails !== null) throw runtime.openFails
    return {
      pageCount: runtime.pages,
      size: async (page: number) => {
        if (runtime.deferSize) {
          runtime.sizeGate ??= new Promise<void>((resolve) => { runtime.settleSize = resolve })
          await runtime.sizeGate
        }
        if (runtime.sizeFails !== null) throw runtime.sizeFails
        return { ...runtime.size, transform: [1, 0, 0, -1, 0, page] }
      },
      render: async (page: number, scale: number) => {
        if (runtime.deferRender) await new Promise<void>((resolve) => { runtime.pendingRenders.push(resolve) })
        runtime.rendered.push({ page, scale })
        if (runtime.renderFails !== null) throw runtime.renderFails
        return {
          dataUrl: `data:image/png;base64,page${page}`,
          width: runtime.size.width,
          height: runtime.size.height,
          pixelWidth: runtime.size.width,
          pixelHeight: runtime.size.height,
        }
      },
      text: async (page: number) => {
        if (runtime.textFails !== null) throw runtime.textFails
        return runtime.texts[page] ?? []
      },
      destroy: async () => { runtime.destroyed += 1 },
    }
  },
}))

/** The writer double: the real one parses the document, which a two-byte fixture is not. */
const writer = vi.hoisted(() => ({ calls: [] as { readonly page: number; readonly transform: readonly number[]; readonly marks: readonly AnnotationMark[] }[][] }))

vi.mock('../src/client/pdf/annotate', () => ({
  annotatePdf: async (_bytes: Uint8Array, pages: { readonly page: number; readonly transform: readonly number[]; readonly marks: readonly AnnotationMark[] }[]) => {
    writer.calls.push(pages.map(page => ({ ...page })))
    return new TextEncoder().encode('%PDF-1.7 annotated')
  },
}))

/** What one seat stub recorded, and how it should behave. */
const seatState = vi.hoisted(() => ({
  loaded: null as { path: string; mediaType: string; sha256: string; annotation: AnnotationDocument | null } | null,
  loadFails: null as unknown,
  saveFails: null as unknown,
  /** A promise the seat waits on before it records a save, so a save can be held in flight. */
  saveGate: null as Promise<void> | null,
  sendFails: null as unknown,
  warnings: [] as readonly string[],
  saved: { annotationPath: '/w/report.pdf.annot.json', reviewPath: '/w/report.pdf.annotated.pdf' } as { annotationPath: string; reviewPath: string | null },
  loads: [] as string[],
  saves: [] as { readonly address: string; readonly input: PagedAnnotationInput; readonly bytes: Uint8Array }[],
  sends: [] as {
    readonly input: PagedAnnotationInput
    readonly images: readonly PageImage[]
    readonly bytes: Uint8Array
  }[],
}))

/** What the draft seat was asked to do, and what it answers. */
const draftState = vi.hoisted(() => ({
  reads: [] as { readonly address: string; readonly sha256: string }[],
  writes: [] as { readonly address: string; readonly sha256: string; readonly marks: readonly AnnotationMark[]; readonly summary: string; readonly page?: number }[],
  clears: [] as string[],
  result: null as DraftRead | null,
  writeResult: true,
}))

/** The seat the entry half would inject. */
function stubSeat(): DocumentSeat {
  return {
    load: async (address) => {
      seatState.loads.push(address)
      if (seatState.loadFails !== null) throw seatState.loadFails
      return seatState.loaded ?? { path: '/w/report.pdf', mediaType: 'application/pdf', sha256: 'a'.repeat(64), annotation: null }
    },
    save: async (address, input, bytes) => {
      if (seatState.saveFails !== null) throw seatState.saveFails
      if (seatState.saveGate !== null) await seatState.saveGate
      seatState.saves.push({ address, input, bytes })
      return seatState.saved
    },
    send: async (input, saved, images, bytes) => {
      if (seatState.sendFails !== null) throw seatState.sendFails
      seatState.sends.push({ input, images, bytes })
      return [...seatState.warnings, ...(saved.reviewPath === null ? [] : [])]
    },
    drafts: {
      read: (address, sha256) => {
        draftState.reads.push({ address, sha256 })
        return draftState.result ?? { state: 'none' }
      },
      write: (address, sha256, marks, summary, page) => {
        draftState.writes.push({ address, sha256, marks, summary, ...(page === undefined ? {} : { page }) })
        return draftState.writeResult
      },
      clear: (address) => { draftState.clears.push(address) },
    },
  }
}

/** Every props object the annotator body was rendered with, in order. */
const surfaces: AnnotatorBodyProps[] = []
/** Every `onDraftChange` identity the body was handed, in render order. */
const callbacks: (AnnotatorBodyProps['onDraftChange'])[] = []
let roots: Root[] = []

/** The number of spans on screen, so a render loop is visible as a count. */
let renders = 0
/** The scale the annotator double reports as the current display scale. */
let stubScale = 1
/** Whether the annotator double reports its visible pages on page changes. */
let stubReportViewport = true

/**
 * The annotator double: it records what the document handed it, reports its
 * draft from an effect keyed on that callback — the shape the real body has, and
 * the one that turns an unstable callback into a render loop — and reports the
 * page of the visible slot.
 */
function StubBody(props: AnnotatorBodyProps): ReactNode {
  surfaces.push(props)
  callbacks.push(props.onDraftChange)
  renders += 1
  const pageCount = props.pages?.length ?? 0
  useEffect(() => {
    props.onDraftChange?.({ marks: props.draft?.marks ?? [] })
  }, [props.onDraftChange])
  useEffect(() => {
    if (!stubReportViewport) return
    const visible = pageCount === 0 ? [] : [props.requestedPage ?? 1]
    props.onVisiblePages?.(visible, stubScale)
  }, [props.onVisiblePages, props.requestedPage, pageCount])
  return <span>{`pages ${pageCount} ready ${props.pages?.filter(page => page.dataUrl !== undefined).length ?? 0} marks ${props.draft?.marks.length ?? 0}`}</span>
}

/** The props the annotator body is currently rendered with. */
function currentProps(): AnnotatorBodyProps {
  return defined(surfaces[surfaces.length - 1])
}

/** Localized copy for the fallback dictionary. */
function copy(key: string, vars?: Record<string, number | string>): string {
  const text = (zh as Record<string, string>)[key] ?? key
  return vars === undefined
    ? text
    : text.replace(/\{(\w+)\}/gu, (placeholder, name: string) => String(vars[name] ?? placeholder))
}

/** The props one mounted body is rendered with, with only the spec's own spelled out. */
function bodyProps(props: Partial<PdfBodyProps> = {}): PdfBodyProps {
  return {
    content: { kind: 'bytes', data: new Uint8Array([1, 2]) },
    resourceAddress: 'dsh-resource://file/session/s1/report.pdf',
    AnnotatorBody: StubBody,
    seat: stubSeat(),
    t: copy,
    ...props,
  } as PdfBodyProps
}

/** Mount one PDF body and let its chain of effects settle. */
async function mount(props: Partial<PdfBodyProps> = {}): Promise<{ readonly host: HTMLElement; readonly root: Root }> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => { root.render(<PdfBody {...bodyProps(props)} />) })
  await settle()
  return { host, root }
}

/** Render one more prop set into a body that is already mounted. */
async function rerender(root: Root, props: Partial<PdfBodyProps>): Promise<void> {
  await act(async () => { root.render(<PdfBody {...bodyProps(props)} />) })
  await settle()
}

/** Let every promise the body is waiting on run. */
async function settle(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 24; turn += 1) await Promise.resolve()
  })
}

/** Release every deferred render, including jobs queued behind them. */
async function releaseRenders(): Promise<void> {
  for (let round = 0; round < 12; round += 1) {
    await settle()
    const pending = runtime.pendingRenders.splice(0)
    if (pending.length === 0) return
    await act(async () => {
      for (const resolve of pending) resolve()
      for (let turn = 0; turn < 24; turn += 1) await Promise.resolve()
    })
  }
}

/** One toolbar button by its own label. */
function button(host: HTMLElement, label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find(element => element.textContent === label)
  if (found === undefined) throw new Error(`no button labelled ${label}`)
  return found as HTMLButtonElement
}

/** Click one button, letting the handler's promises settle. */
async function click(element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    for (let turn = 0; turn < 24; turn += 1) await Promise.resolve()
  })
  await settle()
}

/** Report one page's marks the way the page body does. */
async function edit(marks: readonly AnnotationMark[]): Promise<void> {
  await act(async () => { currentProps().onDraftChange?.({ marks }) })
  await settle()
}

/** Report the visible pages the way the annotator body does. */
async function showPages(pages: readonly number[], scale: number = stubScale): Promise<void> {
  await act(async () => { currentProps().onVisiblePages?.(pages, scale) })
  await settle()
}

/** One mark on one page. */
function mark(id: string, page: number): AnnotationMark {
  return { id, kind: 'rect', color: '#1971c2', points: [[10, 20], [60, 90]], page }
}

beforeEach(() => {
  surfaces.length = 0
  callbacks.length = 0
  renders = 0
  roots = []
  stubScale = 1
  stubReportViewport = true
  runtime.pages = 3
  runtime.size = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }
  runtime.openFails = null
  runtime.sizeFails = null
  runtime.renderFails = null
  runtime.destroyed = 0
  runtime.rendered = []
  runtime.deferOpen = false
  runtime.deferSize = false
  runtime.deferRender = false
  runtime.settleOpen = null
  runtime.sizeGate = null
  runtime.settleSize = null
  runtime.pendingRenders = []
  runtime.texts = {}
  runtime.textFails = null
  writer.calls = []
  seatState.loaded = null
  seatState.loadFails = null
  seatState.saveFails = null
  seatState.saveGate = null
  seatState.sendFails = null
  seatState.warnings = []
  seatState.saved = { annotationPath: '/w/report.pdf.annot.json', reviewPath: '/w/report.pdf.annotated.pdf' }
  seatState.loads = []
  seatState.saves = []
  seatState.sends = []
  draftState.reads = []
  draftState.writes = []
  draftState.clears = []
  draftState.result = null
  draftState.writeResult = true
})

afterEach(() => {
  for (const root of roots) root.unmount()
  roots = []
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('opening a PDF', () => {
  it('measures every page and hands the annotator body the whole document', async () => {
    await mount()
    const props = currentProps()
    expect(props.page).toBeUndefined()
    expect(props.pages).toEqual([
      { page: 1, width: 600, height: 800, dataUrl: 'data:image/png;base64,page1' },
      { page: 2, width: 600, height: 800 },
      { page: 3, width: 600, height: 800 },
    ])
    expect(props.requestedPage).toBe(1)
    // The bytes belong to the PDF half; the annotator body annotates the pages.
    expect(props.content).toBeUndefined()
    expect(props.resourceAddress).toBe('dsh-resource://file/session/s1/report.pdf')
    expect(props.t).toBe(copy)
    expect(props.summary).toBe('')
    expect(typeof props.onSummaryChange).toBe('function')
    expect(seatState.loads).toEqual(['dsh-resource://file/session/s1/report.pdf'])
  })

  it('shows the document toolbar with the page it is on and how much is marked', async () => {
    const { host } = await mount()
    expect(host.textContent).toContain('1 / 3')
    expect(host.textContent).toContain(copy('documentScope', { pages: 3, marks: 0 }))
    await edit([mark('m1', 1), mark('m2', 1)])
    expect(host.textContent).toContain(copy('documentScope', { pages: 3, marks: 2 }))
  })

  it('shows a hint while the document is not measured yet', async () => {
    runtime.deferOpen = true
    const { host } = await mount()
    expect(host.textContent).toContain(zh.pdfRendering)
    expect(host.querySelector('.da-placeholder')).not.toBeNull()
    expect(host.textContent).not.toContain('1 / 0')
    expect(host.textContent).not.toContain(copy('documentScope', { pages: 0, marks: 0 }))
    expect(surfaces).toHaveLength(0)
    runtime.settleOpen?.()
    await settle()
    expect(currentProps().pages?.[0]?.dataUrl).toBe('data:image/png;base64,page1')
    expect(host.querySelector('.da-placeholder')).toBeNull()
  })

  it('renders nothing, and opens nothing, without content', async () => {
    // The entry half resolves the owner's content before it reaches this body,
    // so "no bytes" arrives here as no content at all.
    const none = await mount({ content: undefined })
    expect(none.host.textContent).toContain(zh.pdfRendering)
    expect(surfaces).toHaveLength(0)
    expect(runtime.rendered).toEqual([])
  })

  it('reports a failed open, measurement, and render', async () => {
    runtime.openFails = new Error('bad pdf')
    const first = await mount()
    expect(first.host.textContent).toContain(`${zh.pdfOpenFailed}bad pdf`)
    runtime.openFails = 'unreadable'
    const second = await mount()
    expect(second.host.textContent).toContain(`${zh.pdfOpenFailed}unreadable`)
    runtime.openFails = null
    runtime.sizeFails = new Error('no page 9')
    const third = await mount()
    expect(third.host.textContent).toContain(`${zh.pdfOpenFailed}no page 9`)
    runtime.sizeFails = 'sizes broke'
    const fourth = await mount()
    expect(fourth.host.textContent).toContain(`${zh.pdfOpenFailed}sizes broke`)
    runtime.sizeFails = null
    runtime.renderFails = new Error('raster broke')
    const fifth = await mount()
    expect(fifth.host.textContent).toContain(`${zh.pdfOpenFailed}raster broke`)
    runtime.renderFails = 'raster broke again'
    const sixth = await mount()
    expect(sixth.host.textContent).toContain(`${zh.pdfOpenFailed}raster broke again`)
  })

  it('reports a failed read of the saved annotation as a status, not a broken page', async () => {
    seatState.loadFails = new Error('no such figure')
    const { host } = await mount()
    expect(host.textContent).toContain(`${zh.readError}no such figure`)
    expect(currentProps().pages?.[0]?.dataUrl).toBe('data:image/png;base64,page1')
    expect(currentProps().reviewDocument).toBeUndefined()
  })

  it('reports a failed read that is not an Error as its own text', async () => {
    seatState.loadFails = 'the socket died'
    const { host } = await mount()
    expect(host.textContent).toContain(`${zh.readError}the socket died`)
  })

  it('waits for page measurements, then serves placeholders until the rasters arrive', async () => {
    runtime.deferSize = true
    const { host } = await mount()
    expect(host.textContent).toContain(zh.pdfRendering)
    expect(surfaces).toHaveLength(0)
    await click(button(host, zh.save))
    expect(host.textContent).toContain(zh.notReady)
    runtime.deferRender = true
    runtime.settleSize?.()
    await settle()
    expect(runtime.rendered).toEqual([])
    expect(currentProps().pages?.[0]?.dataUrl).toBeUndefined()
    expect(host.textContent).toContain('ready 0')
    await releaseRenders()
    expect(currentProps().pages?.[0]?.dataUrl).toBe('data:image/png;base64,page1')
    expect(host.textContent).toContain('ready 1')
  })

  it('does not render anything until the annotator body reports a viewport', async () => {
    stubReportViewport = false
    const { host } = await mount()
    expect(surfaces).toHaveLength(1)
    expect(runtime.rendered).toEqual([])
    expect(host.textContent).toContain('ready 0')
    await showPages([1], 1)
    expect(currentProps().pages?.[0]?.dataUrl).toBe('data:image/png;base64,page1')
  })

  it('asks the parser for device pixels at the stepped width, within what the display can show', async () => {
    vi.stubGlobal('devicePixelRatio', 3)
    await mount()
    expect(defined(runtime.rendered[0]).scale).toBeCloseTo((640 / 600) * 2, 3)
    vi.stubGlobal('devicePixelRatio', 0)
    await mount()
    expect(defined(runtime.rendered[runtime.rendered.length - 1]).scale).toBeCloseTo(640 / 600, 3)
  })

  it('serves a whole width step, so a small zoom does not rasterize every pixel', async () => {
    await mount()
    expect(runtime.rendered).toHaveLength(1)
    await showPages([1], 1)
    expect(runtime.rendered).toHaveLength(1)
    // A scale inside the step already rasterized costs nothing.
    await showPages([1], 1.01)
    expect(runtime.rendered).toHaveLength(1)
    // Crossing into the next step asks for one more raster.
    await showPages([1], 1.2)
    expect(runtime.rendered).toHaveLength(2)
    expect(defined(runtime.rendered[1]).scale).toBeCloseTo(768 / 600, 3)
  })

  it('reuses a cached page while another visible page needs a raster', async () => {
    await mount()
    expect(runtime.rendered).toHaveLength(1)
    await showPages([1, 2], 1)
    expect(runtime.rendered.map(entry => entry.page)).toEqual([1, 2])
  })

  it('leaves the page on screen while the raster for the new scale is drawn', async () => {
    await mount()
    expect(currentProps().pages?.[0]?.dataUrl).toBe('data:image/png;base64,page1')
    runtime.deferRender = true
    await showPages([1], 1.2)
    expect(currentProps().pages?.[0]?.dataUrl).toBe('data:image/png;base64,page1')
    await releaseRenders()
    expect(defined(runtime.rendered[runtime.rendered.length - 1]).scale).toBeCloseTo(768 / 600, 3)
  })

  it('renders at most two visible pages at once', async () => {
    runtime.pages = 4
    runtime.deferRender = true
    await mount()
    expect(runtime.pendingRenders).toHaveLength(1)
    await showPages([2, 3, 4], 1)
    // The abandoned page-1 render is still waiting in the double; only two of
    // the three new pages are in flight.
    expect(runtime.pendingRenders).toHaveLength(3)
    await releaseRenders()
    expect(runtime.rendered.map(entry => entry.page).sort((a, b) => a - b)).toEqual([1, 2, 3, 4])
  })

  it('keeps at most six off-screen rasters, dropping the oldest first', async () => {
    runtime.pages = 8
    await mount()
    for (const page of [2, 3, 4, 5, 6, 7]) await showPages([page], 1)
    expect(runtime.rendered.map(entry => entry.page)).toEqual([1, 2, 3, 4, 5, 6, 7])
    // Page 1 was evicted; showing it with the rest refills it, and all visible
    // pages stay cached even when they exceed the limit.
    await showPages([1, 2, 3, 4, 5, 6, 7], 1)
    expect(runtime.rendered.map(entry => entry.page)).toEqual([1, 2, 3, 4, 5, 6, 7, 1])
  })

  it('ignores a viewport report that names the same pages at the same scale', async () => {
    await mount()
    const before = renders
    await showPages([1], 1)
    expect(renders).toBe(before)
    expect(runtime.rendered).toHaveLength(1)
  })
})

describe('scrolling and paging', () => {
  it('keeps the choice to annotate across pages', async () => {
    await mount()
    await edit([mark('m1', 1)])
    expect(currentProps().mode).toBe('view')
    currentProps().onModeChange?.('annotate')
    await settle()
    expect(currentProps().mode).toBe('annotate')
    await click(button(document.body, zh.nextPage))
    expect(currentProps().mode).toBe('annotate')
  })

  it('opens ready to edit a document that already carries marks', async () => {
    seatState.loaded = {
      path: '/w/report.pdf',
      mediaType: 'application/pdf',
      sha256: 'a'.repeat(64),
      annotation: {
        version: 1,
        figure: { address: 'a', path: '/w/report.pdf', mediaType: 'application/pdf', sha256: 'a'.repeat(64), pageCount: 3 },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        marks: [mark('saved1', 1)],
      },
    }
    await mount()
    expect(currentProps().mode).toBe('annotate')
  })

  it('walks the document with the toolbar, and stops at both ends', async () => {
    const { host } = await mount()
    expect(button(host, zh.previousPage).disabled).toBe(true)
    await click(button(host, zh.nextPage))
    expect(host.textContent).toContain('2 / 3')
    expect(currentProps().requestedPage).toBe(2)
    expect(currentProps().pages?.[1]?.dataUrl).toBe('data:image/png;base64,page2')
    await click(button(host, zh.nextPage))
    expect(host.textContent).toContain('3 / 3')
    expect(button(host, zh.nextPage).disabled).toBe(true)
    await click(button(host, zh.previousPage))
    expect(host.textContent).toContain('2 / 3')
  })

  it('follows the page the annotator reports as visible while scrolling', async () => {
    const { host } = await mount()
    await act(async () => { currentProps().onPageChange?.(3) })
    await settle()
    expect(host.textContent).toContain('3 / 3')
    expect(currentProps().requestedPage).toBe(3)
    expect(runtime.rendered.map(entry => entry.page)).toContain(3)
  })

  it('keeps the previous page on screen while the next one is drawn', async () => {
    const { host } = await mount()
    expect(currentProps().pages?.[0]?.dataUrl).toBe('data:image/png;base64,page1')
    runtime.deferRender = true
    await click(button(host, zh.nextPage))
    expect(host.textContent).toContain('2 / 3')
    expect(host.textContent).not.toContain(zh.pdfRendering)
    expect(currentProps().pages?.[0]?.dataUrl).toBe('data:image/png;base64,page1')
    expect(currentProps().pages?.[1]?.dataUrl).toBeUndefined()
    await releaseRenders()
    expect(currentProps().pages?.[1]?.dataUrl).toBe('data:image/png;base64,page2')
  })

  it('keeps the whole document’s marks as one list while scrolling', async () => {
    const { host } = await mount()
    await edit([mark('m1', 1)])
    expect(host.textContent).toContain('marks 1')
    await click(button(host, zh.nextPage))
    expect(host.textContent).toContain('marks 1')
    await edit([mark('m1', 1), mark('m9', 2)])
    expect(host.textContent).toContain('marks 2')
    await click(button(host, zh.previousPage))
    expect(currentProps().draft?.marks).toEqual([mark('m1', 1), mark('m9', 2)])
  })

  it('hands the annotator body one report callback, so a draft cannot loop', async () => {
    await mount()
    expect(new Set(callbacks).size).toBe(1)
    expect(renders).toBeLessThan(10)
  })

  it('keeps the marks a saved document carried, and warns when the file changed', async () => {
    seatState.loaded = {
      path: '/w/report.pdf',
      mediaType: 'application/pdf',
      sha256: 'a'.repeat(64),
      annotation: {
        version: 1,
        figure: { address: 'a', path: '/w/report.pdf', mediaType: 'application/pdf', sha256: 'b'.repeat(64), pageCount: 3 },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        marks: [mark('saved1', 1), mark('saved2', 3)],
        summary: '已保存的总体说明',
      },
    }
    const { host } = await mount()
    expect(host.textContent).toContain(zh.stale)
    expect(host.textContent).toContain('marks 2')
    expect(currentProps().summary).toBe('已保存的总体说明')
    expect(currentProps().draft?.marks.map(entry => entry.page)).toEqual([1, 3])
    expect(host.textContent).toContain(copy('documentScope', { pages: 3, marks: 2 }))
  })

  it('puts a saved mark that names no page on the first one', async () => {
    seatState.loaded = {
      path: '/w/report.pdf',
      mediaType: 'application/pdf',
      sha256: 'a'.repeat(64),
      annotation: {
        version: 1,
        figure: { address: 'a', path: '/w/report.pdf', mediaType: 'application/pdf', sha256: 'a'.repeat(64), pageCount: 3 },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        marks: [{ id: 'pageless', kind: 'rect', color: '#1971c2', points: [[1, 2], [3, 4]] }],
      },
    }
    const { host } = await mount()
    expect(host.textContent).toContain('marks 1')
    await edit([{ id: 'pageless', kind: 'rect', color: '#1971c2', points: [[1, 2], [3, 4]], page: 1 }])
    await click(button(host, zh.save))
    expect(defined(seatState.saves[0]).input.marks).toEqual([{ id: 'pageless', kind: 'rect', color: '#1971c2', points: [[1, 2], [3, 4]], page: 1 }])
  })

  it('files a malformed mark without a page under the first page', async () => {
    const { host } = await mount()
    await edit([{ id: 'pageless', kind: 'rect', color: '#1971c2', points: [[1, 2], [3, 4]] }])
    await click(button(host, zh.save))
    expect(defined(writer.calls[0]).map(entry => entry.page)).toEqual([1])
  })

  it('reads nothing, and saves nothing, without an address', async () => {
    const { host } = await mount({ resourceAddress: undefined })
    expect(seatState.loads).toEqual([])
    await edit([mark('m1', 1)])
    await click(button(host, zh.save))
    expect(seatState.saves).toEqual([])
    expect(host.textContent).toContain(zh.notReady)
  })

  it('shows one page and disables both ways when the document reports no pages', async () => {
    runtime.pages = 0
    const { host } = await mount()
    expect(host.textContent).toContain('1 / 0')
    expect(button(host, zh.previousPage).disabled).toBe(true)
    expect(button(host, zh.nextPage).disabled).toBe(true)
    await click(button(host, zh.nextPage))
    expect(host.textContent).toContain('1 / 0')
    expect(runtime.rendered).toEqual([])
    await click(button(host, zh.save))
    expect(host.textContent).toContain(zh.notReady)
  })

  it('does not warn when the document on disk is the one that was annotated', async () => {
    seatState.loaded = {
      path: '/w/report.pdf',
      mediaType: 'application/pdf',
      sha256: 'a'.repeat(64),
      annotation: {
        version: 1,
        figure: { address: 'a', path: '/w/report.pdf', mediaType: 'application/pdf', sha256: 'a'.repeat(64), pageCount: 3 },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        marks: [mark('saved1', 1)],
      },
    }
    const { host } = await mount()
    expect(host.textContent).not.toContain(zh.stale)
  })

  it('opens a saved document with an empty mark list in viewing mode', async () => {
    seatState.loaded = {
      path: '/w/report.pdf',
      mediaType: 'application/pdf',
      sha256: 'a'.repeat(64),
      annotation: {
        version: 1,
        figure: { address: 'a', path: '/w/report.pdf', mediaType: 'application/pdf', sha256: 'a'.repeat(64), pageCount: 3 },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        marks: [],
      },
    }
    await mount()
    expect(currentProps().mode).toBe('view')
  })
})

describe('the shell around the document', () => {
  it('reads the sidecar once, however often the shell renders the tab', async () => {
    const { root } = await mount()
    expect(seatState.loads).toHaveLength(1)
    await rerender(root, {})
    await rerender(root, {})
    expect(seatState.loads).toHaveLength(1)
  })

  it('keeps the reader’s unsaved work across a shell re-render', async () => {
    seatState.loaded = {
      path: '/w/report.pdf',
      mediaType: 'application/pdf',
      sha256: 'a'.repeat(64),
      annotation: {
        version: 1,
        figure: { address: 'a', path: '/w/report.pdf', mediaType: 'application/pdf', sha256: 'a'.repeat(64), pageCount: 3 },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        marks: [mark('saved1', 1)],
      },
    }
    const { host, root } = await mount()
    await click(button(host, zh.nextPage))
    await edit([mark('saved1', 1), mark('m2', 2)])
    currentProps().onSummaryChange?.('两份附图一起改')
    await settle()
    expect(host.textContent).toContain(copy('documentScope', { pages: 3, marks: 2 }))
    await rerender(root, {})
    expect(currentProps().summary).toBe('两份附图一起改')
    expect(host.textContent).toContain(copy('documentScope', { pages: 3, marks: 2 }))
  })

  it('still reads the document again when the tab moves to another one', async () => {
    const { root } = await mount()
    seatState.loaded = { path: '/w/other.pdf', mediaType: 'application/pdf', sha256: 'a'.repeat(64), annotation: null }
    await rerender(root, { resourceAddress: 'dsh-resource://file/session/s1/other.pdf' })
    expect(seatState.loads).toEqual([
      'dsh-resource://file/session/s1/report.pdf',
      'dsh-resource://file/session/s1/other.pdf',
    ])
  })
})

describe('saving the document', () => {
  it('writes every page into the document, and the annotated document beside it', async () => {
    const { host } = await mount()
    await click(button(host, zh.nextPage))
    await edit([mark('m1', 1), mark('m3', 2)])
    await click(button(host, zh.save))
    const saved = defined(seatState.saves[0])
    expect(saved.address).toBe('dsh-resource://file/session/s1/report.pdf')
    expect(saved.input.figure).toEqual({
      address: 'dsh-resource://file/session/s1/report.pdf',
      path: '/w/report.pdf',
      mediaType: 'application/pdf',
      sha256: 'a'.repeat(64),
      pageCount: 3,
    })
    expect(saved.input.marks.map(entry => [entry.page, entry.id])).toEqual([[1, 'm1'], [2, 'm3']])
    expect(defined(saved.input.marks[0]).points).toEqual(defined(mark('m1', 1)).points)
    expect(defined(writer.calls[0]).map(entry => [entry.page, entry.transform, entry.marks.length]))
      .toEqual([[1, [1, 0, 0, -1, 0, 1], 1], [2, [1, 0, 0, -1, 0, 2], 1]])
    expect(new TextDecoder().decode(saved.bytes)).toBe('%PDF-1.7 annotated')
    expect(host.textContent).toContain(`${zh.saved}/w/report.pdf.annotated.pdf`)
  })

  it('falls back to the marks file when the save wrote no annotated copy', async () => {
    seatState.saved = { annotationPath: '/w/report.pdf.annot.json', reviewPath: null }
    const { host } = await mount()
    await edit([mark('m1', 1)])
    await click(button(host, zh.save))
    expect(host.textContent).toContain(`${zh.saved}/w/report.pdf.annot.json`)
  })

  it('sends the document, its annotated copy and a picture of every marked page', async () => {
    const { host } = await mount()
    await edit([mark('m1', 1), mark('m3', 3)])
    await click(button(host, zh.saveAndSend))
    const sent = defined(seatState.sends[0])
    expect(sent.input.marks.map(entry => entry.page)).toEqual([1, 3])
    expect(sent.images.map(entry => [entry.page, entry.width, entry.height]))
      .toEqual([[1, 600, 800], [3, 600, 800]])
    expect(sent.images[0]?.dataUrl).toBe('data:image/png;base64,page1')
    expect(new TextDecoder().decode(sent.bytes)).toBe('%PDF-1.7 annotated')
    expect(defined(runtime.rendered[runtime.rendered.length - 1]).scale).toBe(2)
    expect(host.textContent).toContain(`${zh.sent}/w/report.pdf.annot.json`)
  })

  it('says what the delivery could not do', async () => {
    seatState.warnings = ['带批注 PDF 未随消息发送。']
    const { host } = await mount()
    await edit([mark('m1', 1)])
    await click(button(host, zh.saveAndSend))
    expect(host.textContent).toContain('带批注 PDF 未随消息发送。')
  })

  it('reports a failed save, and a failure that is not an Error', async () => {
    seatState.saveFails = new Error('the disk is full')
    const first = await mount()
    await edit([mark('m1', 1)])
    await click(button(first.host, zh.save))
    expect(first.host.textContent).toContain(`${zh.saveError}the disk is full`)
    seatState.saveFails = 'the socket died'
    const second = await mount()
    await edit([mark('m1', 1)])
    await click(button(second.host, zh.save))
    expect(second.host.textContent).toContain(`${zh.saveError}the socket died`)
  })

  it('reports a failed delivery', async () => {
    seatState.sendFails = new Error('the session refused the annotation message')
    const { host } = await mount()
    await edit([mark('m1', 1)])
    await click(button(host, zh.saveAndSend))
    expect(host.textContent).toContain(`${zh.saveError}the session refused the annotation message`)
  })

  it('saves nothing when no page carries a mark', async () => {
    const { host } = await mount()
    await click(button(host, zh.save))
    await click(button(host, zh.saveAndSend))
    expect(seatState.saves).toEqual([])
    expect(seatState.sends).toEqual([])
    expect(writer.calls).toEqual([])
    expect(host.textContent).not.toContain(zh.saved)
  })

  it('does nothing when the document content is gone by the time it is saved', async () => {
    const { host, root } = await mount()
    await edit([mark('m1', 1)])
    await rerender(root, { content: undefined })
    await click(button(host, zh.save))
    expect(seatState.saves).toEqual([])
  })

  it('writes once when save is submitted twice before the toolbar can disable itself', async () => {
    // Two clicks in one tick both reach the handler: React has not rendered the
    // disabled toolbar yet, so only the in-flight guard keeps the second one out,
    // and the document is parsed and written by the seat exactly once.
    let release: (() => void) | undefined
    seatState.saveGate = new Promise<void>((resolve) => { release = resolve })
    const { host } = await mount()
    await edit([mark('m1', 1)])
    const save = button(host, zh.save)
    await act(async () => {
      save.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      save.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      for (let turn = 0; turn < 24; turn += 1) await Promise.resolve()
    })
    expect(writer.calls).toHaveLength(1)
    expect(host.textContent).toContain(zh.saving)
    seatState.saveGate = null
    await act(async () => {
      release?.()
      for (let turn = 0; turn < 24; turn += 1) await Promise.resolve()
    })
    expect(seatState.saves).toHaveLength(1)
    expect(host.textContent).toContain(`${zh.saved}/w/report.pdf.annotated.pdf`)
    // Once the write is done the button submits again.
    await click(button(host, zh.save))
    expect(seatState.saves).toHaveLength(2)
  })

  it('says so when the document facts are not known yet', async () => {
    const { host } = await mount({ content: undefined })
    await click(button(host, zh.save))
    expect(host.textContent).toContain(zh.notReady)
  })
})

describe('document numbering and send state', () => {
  /** One loaded document with three pages. */
  function loadedWith(marks: readonly AnnotationMark[]): void {
    seatState.loaded = {
      path: '/w/report.pdf',
      mediaType: 'application/pdf',
      sha256: 'a'.repeat(64),
      annotation: {
        version: 1,
        figure: { address: 'a', path: '/w/report.pdf', mediaType: 'application/pdf', sha256: 'a'.repeat(64), pageCount: 3 },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        marks,
      },
    }
  }

  it('normalizes loaded marks across pages and hands the page body the next free number', async () => {
    loadedWith([
      { ...mark('a', 1), no: 5 },
      mark('b', 2),
      { ...mark('c', 3), no: 2, intent: 'suggest', status: 'sent' },
    ])
    const { host } = await mount()
    expect(currentProps().draft?.marks[0]).toMatchObject({ id: 'a', no: 5, intent: 'fix', status: 'open' })
    expect(currentProps().draft?.marks[1]).toMatchObject({ id: 'b', no: 6, intent: 'fix', status: 'open' })
    expect(currentProps().draft?.marks[2]).toMatchObject({ id: 'c', no: 2, intent: 'suggest', status: 'sent' })
    expect(host.textContent).toContain(copy('documentScope', { pages: 3, marks: 3 }))
    expect(currentProps().nextMarkNo?.()).toBe(7)
    expect(currentProps().nextMarkNo?.()).toBe(8)
  })

  it('replaces invalid saved mark numbers while keeping valid ones', async () => {
    loadedWith([
      { ...mark('zero', 1), no: 0 },
      { ...mark('fraction', 1), no: 1.5 },
      { ...mark('low', 2), no: 2 },
      { ...mark('high', 2), no: 5 },
    ])
    await mount()
    expect(currentProps().draft?.marks.map(entry => [entry.id, entry.no])).toEqual([
      ['zero', 6],
      ['fraction', 7],
      ['low', 2],
      ['high', 5],
    ])
    expect(currentProps().nextMarkNo?.()).toBe(8)
  })

  it('starts numbering at one for a document with no saved annotation', async () => {
    await mount()
    expect(currentProps().nextMarkNo?.()).toBe(1)
    expect(currentProps().nextMarkNo?.()).toBe(2)
  })

  it('saves every mark but writes only unresolved marks into the annotated document', async () => {
    loadedWith([
      { ...mark('m1', 1), no: 1, intent: 'fix', status: 'open' },
      { ...mark('m2', 2), no: 2, intent: 'question', status: 'resolved' },
    ])
    const { host } = await mount()
    expect(host.textContent).toContain(copy('documentScope', { pages: 3, marks: 1 }))
    await click(button(host, zh.save))
    const saved = defined(seatState.saves[0])
    expect(saved.input.marks.map(entry => [entry.id, entry.no, entry.status])).toEqual([['m1', 1, 'open'], ['m2', 2, 'resolved']])
    expect(defined(writer.calls[0]).map(entry => entry.page)).toEqual([1])
  })

  it('stamps unresolved marks as sent, keeps resolved ones out of delivery, and refreshes the body', async () => {
    loadedWith([
      { ...mark('m1', 1), no: 1, intent: 'fix', status: 'open' },
      { ...mark('m2', 2), no: 2, intent: 'question', status: 'resolved' },
    ])
    const { host } = await mount()
    expect(host.textContent).toContain(copy('documentScope', { pages: 3, marks: 1 }))
    await click(button(host, zh.saveAndSend))
    const sent = defined(seatState.sends[0])
    const m1 = defined(sent.input.marks.find(entry => entry.id === 'm1'))
    const m2 = defined(sent.input.marks.find(entry => entry.id === 'm2'))
    expect(m1).toMatchObject({ status: 'sent', no: 1, intent: 'fix' })
    expect(typeof m1.sentAt).toBe('string')
    expect(m2).toMatchObject({ status: 'resolved', no: 2, intent: 'question' })
    expect(m2.sentAt).toBeUndefined()
    expect(sent.images.map(entry => entry.page)).toEqual([1])
    expect(defined(writer.calls[0]).map(entry => entry.page)).toEqual([1])
    expect(currentProps().draft?.marks[0]).toMatchObject({ id: 'm1', status: 'sent' })
  })

  it('refuses to deliver when every mark is already resolved', async () => {
    loadedWith([
      { ...mark('m1', 1), no: 1, intent: 'fix', status: 'resolved' },
    ])
    const { host } = await mount()
    await click(button(host, zh.saveAndSend))
    expect(seatState.saves).toEqual([])
    expect(seatState.sends).toEqual([])
    expect(writer.calls).toEqual([])
  })
})

describe('PDF text layer and Office rendering facts', () => {
  /** Saved document with the given marks and optional figure overrides. */
  function loadedWith(marks: readonly AnnotationMark[], figure: Record<string, unknown> = {}): void {
    seatState.loaded = {
      path: '/w/report.pdf',
      mediaType: 'application/pdf',
      sha256: 'a'.repeat(64),
      annotation: {
        version: 1,
        figure: { address: 'a', path: '/w/report.pdf', mediaType: 'application/pdf', sha256: 'a'.repeat(64), pageCount: 3, ...figure },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        marks,
      },
    }
  }

  const facts = { via: 'officeKit' as const, generation: 'g1', sha256: 'c'.repeat(64), missingFonts: ['宋体'] }

  it('hands the body a text anchor callback for each page and keeps anchors on saved marks', async () => {
    runtime.texts[1] = [{ text: 'valve sleeve 34', rect: [10, 10, 100, 20] }]
    const { host } = await mount()
    const anchorFor = defined(currentProps().pageAnchor)
    const drawn: AnnotationMark = { id: 'm1', kind: 'rect', color: '#1971c2', points: [[5, 5], [120, 40]], page: 1 }
    const anchor = defined(anchorFor(1, drawn))
    expect(anchor).toEqual({
      kind: 'text',
      tag: 'text',
      bbox: [10, 10, 100, 20],
      quote: 'valve sleeve 34',
      rects: [[10, 10, 100, 20]],
    })
    expect(anchorFor(2, drawn)).toBeUndefined()
    await edit([{ ...drawn, anchor }])
    await click(button(host, zh.save))
    expect(defined(seatState.saves[0]).input.marks[0]?.anchor).toEqual(anchor)
  })

  it('keeps rendering a page whose text extraction failed, without text anchors', async () => {
    runtime.textFails = new Error('text layer unavailable')
    await mount()
    expect(currentProps().pages?.[0]?.dataUrl).toBe('data:image/png;base64,page1')
    expect(defined(currentProps().pageAnchor)(1, mark('m1', 1))).toBeUndefined()
  })

  it('shows missing fonts from an Office conversion and warns when the render generation changed', async () => {
    const loaded = await mount({ rendered: facts, missingFonts: ['宋体', '黑体'] })
    expect(loaded.host.textContent).toContain(copy('officeMissingFonts', { fonts: '宋体、黑体' }))
    const none = await mount({ missingFonts: [] })
    expect(none.host.textContent).not.toContain('转换时缺少字体')
  })

  it('persists the rendered facts with the document', async () => {
    const { host } = await mount({ rendered: facts })
    await edit([mark('m1', 1)])
    await click(button(host, zh.save))
    expect(defined(seatState.saves[0]).input.figure.rendered).toEqual(facts)
  })

  it('warns only when both renderings are known and their generation or digest differs', async () => {
    loadedWith([mark('m1', 1)], { rendered: facts })
    const differentGeneration = await mount({ rendered: { ...facts, generation: 'g2' } })
    expect(differentGeneration.host.textContent).toContain(zh.officeRenderedStale)
    const differentDigest = await mount({ rendered: { ...facts, sha256: 'd'.repeat(64) } })
    expect(differentDigest.host.textContent).toContain(zh.officeRenderedStale)
    const same = await mount({ rendered: { ...facts } })
    expect(same.host.textContent).not.toContain(zh.officeRenderedStale)
    const noCurrent = await mount()
    expect(noCurrent.host.textContent).not.toContain(zh.officeRenderedStale)
    seatState.loaded = { ...defined(seatState.loaded), annotation: { ...defined(defined(seatState.loaded).annotation), figure: { ...defined(defined(seatState.loaded).annotation).figure, rendered: undefined } } } as never
    const noPrevious = await mount({ rendered: facts })
    expect(noPrevious.host.textContent).not.toContain(zh.officeRenderedStale)
  })
})

describe('lifetime', () => {
  it('releases the document when the body is unmounted', async () => {
    const { root } = await mount()
    await act(async () => { root.unmount() })
    expect(runtime.destroyed).toBe(1)
  })

  it('releases a document that arrived after the body was already gone', async () => {
    runtime.deferOpen = true
    const { root } = await mount()
    await act(async () => { root.unmount() })
    runtime.settleOpen?.()
    await settle()
    expect(runtime.destroyed).toBe(1)
  })

  it('drops page measurements that finished after the body was gone', async () => {
    runtime.deferSize = true
    const { root } = await mount()
    await act(async () => { root.unmount() })
    runtime.settleSize?.()
    await settle()
    expect(surfaces).toHaveLength(0)
  })

  it('drops a page that finished rendering after the body was gone', async () => {
    runtime.deferRender = true
    const { host, root } = await mount()
    expect(surfaces.length).toBeGreaterThan(0)
    expect(currentProps().pages?.[0]?.dataUrl).toBeUndefined()
    const before = surfaces.length
    await act(async () => { root.unmount() })
    await releaseRenders()
    expect(host.textContent).toBe('')
    expect(surfaces).toHaveLength(before)
    expect(surfaces.every(props => props.pages?.[0]?.dataUrl === undefined)).toBe(true)
  })

  it('drops a read that failed after the body moved on', async () => {
    const waiting: { fail?: (reason: unknown) => void } = {}
    const seat = stubSeat()
    const slow: DocumentSeat = {
      ...seat,
      load: (): Promise<never> => new Promise<never>((_resolve, reject) => { waiting.fail = reject }),
    }
    const { host, root } = await mount({ seat: slow })
    await rerender(root, { resourceAddress: undefined })
    waiting.fail?.(new Error('the socket died'))
    await settle()
    expect(host.textContent).not.toContain(zh.readError)
  })

  it('drops an annotation whose read finished after the body moved on', async () => {
    const waiting: { release?: () => void } = {}
    const seat = stubSeat()
    const slow: DocumentSeat = {
      ...seat,
      load: async (address, signal) => {
        await new Promise<void>((resolve) => { waiting.release = resolve })
        return await seat.load(address, signal)
      },
    }
    const { host, root } = await mount({ seat: slow })
    await rerender(root, { resourceAddress: undefined })
    waiting.release?.()
    await settle()
    await edit([mark('m1', 1)])
    await click(button(host, zh.save))
    expect(seatState.saves).toEqual([])
    expect(host.textContent).toContain(zh.notReady)
  })
})

/** Let a debounced draft write fire and settle. */
async function waitForDebounce(ms: number): Promise<void> {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
}

describe('the outward preview data', () => {
  it('hands the page body the whole document with every page stamped on its marks', async () => {
    const { host } = await mount()
    await edit([mark('m1', 1), mark('m2', 2)])
    await click(button(host, zh.nextPage))
    const review = currentProps().reviewDocument
    expect(review).toMatchObject({
      path: '/w/report.pdf',
      sha256: 'a'.repeat(64),
      mediaType: 'application/pdf',
      page: 2,
      pageCount: 3,
    })
    expect(review?.marks).toEqual([mark('m1', 1), mark('m2', 2)])
  })
})

describe('document drafts', () => {
  const ADDRESS = '/w/report.pdf'

  it('restores a matching draft, its summary and the page it was left on', async () => {
    draftState.result = {
      state: 'match',
      draft: {
        v: 1,
        sha256: 'a'.repeat(64),
        marks: [mark('d1', 2)],
        summary: '草稿总体',
        page: 2,
        savedAt: '2026-12-28T00:00:00.000Z',
      },
    }
    const { host } = await mount()
    expect(draftState.reads).toEqual([{ address: ADDRESS, sha256: 'a'.repeat(64) }])
    expect(host.textContent).toContain(copy('draftRestored', { count: 1 }))
    expect(currentProps().summary).toBe('草稿总体')
    expect(currentProps().draft?.marks.some(entry => entry.id === 'd1') ?? false).toBe(true)
    expect(currentProps().requestedPage).toBe(2)
    expect(runtime.rendered.some(entry => entry.page === 2)).toBe(true)
  })

  it('restores a summary-only draft without any marks', async () => {
    draftState.result = {
      state: 'match',
      draft: {
        v: 1,
        sha256: 'a'.repeat(64),
        marks: [],
        summary: '只有总结',
        savedAt: '2026-12-28T00:00:00.000Z',
      },
    }
    await mount()
    expect(currentProps().summary).toBe('只有总结')
    expect(currentProps().draft?.marks).toEqual([])
  })

  it('reports an empty draft without changing the page', async () => {
    draftState.result = {
      state: 'match',
      draft: {
        v: 1,
        sha256: 'a'.repeat(64),
        marks: [],
        summary: '',
        savedAt: '2026-12-28T00:00:00.000Z',
      },
    }
    const { host } = await mount()
    expect(host.textContent).toContain(copy('draftRestored', { count: 0 }))
    expect(currentProps().summary).toBe('')
  })

  it('reports a stale draft without restoring it', async () => {
    draftState.result = { state: 'stale' }
    const { host } = await mount()
    expect(host.textContent).toContain(zh.draftStale)
    expect(currentProps().draft?.marks).toEqual([])
  })

  it('writes the whole document draft after edits settle and clears it on save', async () => {
    const { host } = await mount()
    await edit([mark('m1', 1)])
    await waitForDebounce(160)
    expect(draftState.writes).toHaveLength(1)
    expect(draftState.writes[0]).toMatchObject({
      address: ADDRESS,
      sha256: 'a'.repeat(64),
      summary: '',
      page: 1,
      marks: [expect.objectContaining({ id: 'm1', page: 1 })],
    })
    await click(button(host, zh.save))
    expect(draftState.clears).toContain(ADDRESS)
  })

  it('warns once when the draft seat refuses writes and keeps editing', async () => {
    draftState.writeResult = false
    const { host } = await mount()
    await edit([mark('m1', 1)])
    await waitForDebounce(160)
    expect(host.textContent).toContain(zh.draftUnavailable)
    await edit([mark('m1', 1), mark('m2', 1)])
    await waitForDebounce(160)
    expect(draftState.writes).toHaveLength(2)
    expect(host.textContent).toContain(zh.draftUnavailable)
  })

  it('restores a matching draft over a saved sidecar and keeps its baseline', async () => {
    seatState.loaded = {
      path: '/w/report.pdf',
      mediaType: 'application/pdf',
      sha256: 'a'.repeat(64),
      annotation: {
        version: 1,
        figure: { address: 'a', path: '/w/report.pdf', mediaType: 'application/pdf', sha256: 'a'.repeat(64), pageCount: 3 },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        marks: [mark('saved1', 1)],
        summary: '已保存',
      },
    }
    draftState.result = {
      state: 'match',
      draft: {
        v: 1,
        sha256: 'a'.repeat(64),
        marks: [mark('saved1', 1), mark('d1', 2)],
        summary: '草稿总体',
        page: 2,
        savedAt: '2026-12-28T00:00:00.000Z',
      },
    }
    const { host } = await mount()
    expect(host.textContent).toContain(copy('draftRestored', { count: 2 }))
    expect(currentProps().summary).toBe('草稿总体')
    expect(currentProps().draft?.marks.some(entry => entry.id === 'd1') ?? false).toBe(true)
    expect(draftState.clears).not.toContain(ADDRESS)
    expect(runtime.rendered.some(entry => entry.page === 2)).toBe(true)
  })

  it('clamps a restored draft page to the document instead of rendering a missing page', async () => {
    draftState.result = {
      state: 'match',
      draft: {
        v: 1,
        sha256: 'a'.repeat(64),
        marks: [mark('d1', 1)],
        summary: '',
        page: 99,
        savedAt: '2026-12-28T00:00:00.000Z',
      },
    }
    const { host } = await mount()
    expect(runtime.rendered.every(entry => entry.page >= 1 && entry.page <= 3)).toBe(true)
    expect(runtime.rendered.some(entry => entry.page === 99)).toBe(false)
    expect(host.textContent).toContain('3 / 3')
    expect(host.textContent).not.toContain(zh.pdfOpenFailed)
  })
})
