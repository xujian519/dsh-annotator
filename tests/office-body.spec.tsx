// @vitest-environment jsdom
/** The Office body: conversion states, retry, and handing converted bytes to the PDF body. */
import { createHash } from 'node:crypto'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DocumentSeat } from '../src/client/document-seat'
import type { LazyPdfBodyProps } from '../src/client/LazyPdfBody'
import { OfficeAnnotatorBody, type OfficeBodyProps } from '../src/client/OfficeBody'
import type { OfficeRenderResult } from '../src/client/office-remote'
import { zh } from '../src/client/locales'
import { defined } from './dom'

/** The props the mocked PDF body last received. */
const lazy = vi.hoisted(() => ({ props: null as LazyPdfBodyProps | null }))

vi.mock('../src/client/LazyPdfBody', () => ({
  LazyPdfBody: (props: LazyPdfBodyProps) => {
    lazy.props = props
    return <div data-testid="lazy-pdf">pdf body</div>
  },
}))

/** A seat stub the tests never call through. */
const seat: DocumentSeat = {
  load: async () => ({ path: '/w/a.docx', mediaType: 'application/msword', sha256: 'a'.repeat(64), annotation: null }),
  save: async () => ({ annotationPath: '/w/a.docx.annot.json', reviewPath: '/w/a.docx.annotated.pdf' }),
  send: async () => [],
  drafts: {
    read: () => ({ state: 'none' }),
    write: () => true,
    clear: () => {},
  },
}

/** One renderer load request with spied callbacks. */
function request(overrides: Partial<{ revision: number; loaded: (version: string) => void; failed: () => void; reload: () => void }> = {}) {
  return {
    revision: 1,
    loaded: vi.fn(),
    failed: vi.fn(),
    reload: vi.fn(),
    ...overrides,
  }
}

/** Props for one Office body, with only what a test names overridden. */
function props(overrides: Partial<OfficeBodyProps> = {}): OfficeBodyProps {
  const req = request()
  return {
    sessionId: 's1',
    localeId: 'zh',
    AnnotatorBody: (() => null) as unknown as OfficeBodyProps['AnnotatorBody'],
    seat,
    renderOffice: vi.fn(async (): Promise<OfficeRenderResult> => ({
      ok: true,
      value: { data: new Uint8Array([1, 2, 3]), version: 'v1', missingFonts: ['宋体'], generation: 'g1' },
    })),
    resourceAddress: 'dsh-resource://file/session/s1/doc.docx',
    content: { kind: 'renderer', ...req } as unknown as OfficeBodyProps['content'],
    ...overrides,
  }
}

/** Let the conversion and digest promises settle. */
async function settle(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 12; turn += 1) await Promise.resolve()
    await new Promise(resolve => { setTimeout(resolve, 0) })
  })
}

let root: Root | undefined
let host: HTMLElement | undefined

async function mount(input: OfficeBodyProps): Promise<void> {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => { root?.render(<OfficeAnnotatorBody {...input} />) })
}

beforeEach(() => { lazy.props = null })

afterEach(() => {
  act(() => { root?.unmount() })
  root = undefined
  host = undefined
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('OfficeAnnotatorBody', () => {
  it('shows loading without a request, then resolves the relative source path, converts, and hands the byte content and rendering facts to the PDF body', async () => {
    await mount(props({ content: undefined, resourceAddress: undefined }))
    expect(host?.textContent).toContain(zh.officeLoading)
    act(() => { root?.unmount() })

    const req = request()
    let finish: ((result: OfficeRenderResult) => void) | undefined
    const renderOffice = vi.fn((_session: string, _path: string, signal?: AbortSignal) => {
      expect(signal?.aborted).toBe(false)
      return new Promise<OfficeRenderResult>((resolve) => { finish = resolve })
    })
    const load = vi.fn(async () => ({ path: '/w/a.docx', mediaType: 'application/msword', sha256: 'a'.repeat(64), annotation: null }))
    await mount(props({
      content: { kind: 'renderer', ...req } as unknown as OfficeBodyProps['content'],
      renderOffice,
      seat: { ...seat, load },
      scrollportRef: () => {},
    }))
    expect(host?.textContent).toContain(zh.officeLoading)
    await act(async () => {
      finish?.({ ok: true, value: { data: new Uint8Array([1, 2, 3]), version: 'v1', missingFonts: ['宋体'], generation: 'g1' } })
      await Promise.resolve()
    })
    await settle()
    expect(load).toHaveBeenCalledWith('dsh-resource://file/session/s1/doc.docx', expect.any(AbortSignal))
    expect(renderOffice).toHaveBeenCalledWith('s1', '/w/a.docx', expect.any(AbortSignal))
    expect(req.loaded).toHaveBeenCalledWith('v1')
    const passed = defined(lazy.props)
    expect(passed.content).toEqual({ kind: 'bytes', data: new Uint8Array([1, 2, 3]) })
    expect(passed.resourceAddress).toBe('dsh-resource://file/session/s1/doc.docx')
    expect(passed.missingFonts).toEqual(['宋体'])
    expect(passed.rendered).toEqual({
      via: 'officeKit',
      generation: 'g1',
      sha256: createHash('sha256').update(new Uint8Array([1, 2, 3])).digest('hex'),
      missingFonts: ['宋体'],
    })
    expect(passed.localeId).toBe('zh')
    expect(host?.querySelector('[data-testid="lazy-pdf"]')).not.toBeNull()
  })

  it('reads converted bytes from a Blob returned by current DSH clients', async () => {
    class TestBlob {
      constructor(private readonly bytes: Uint8Array) {}
      async arrayBuffer(): Promise<ArrayBuffer> {
        return this.bytes.buffer as ArrayBuffer
      }
    }
    vi.stubGlobal('Blob', TestBlob)
    const req = request()
    await mount(props({
      content: { kind: 'renderer', ...req } as unknown as OfficeBodyProps['content'],
      renderOffice: vi.fn(async (): Promise<OfficeRenderResult> => ({
        ok: true,
        value: {
          data: new TestBlob(new Uint8Array([4, 5, 6])) as unknown as Blob,
          version: 'v2',
          missingFonts: [],
          generation: 'g2',
        },
      })),
    }))
    await settle()
    expect(req.loaded).toHaveBeenCalledWith('v2')
    const passed = defined(lazy.props)
    expect(passed.content).toEqual({ kind: 'bytes', data: new Uint8Array([4, 5, 6]) })
    expect(passed.rendered).toEqual({
      via: 'officeKit',
      generation: 'g2',
      sha256: createHash('sha256').update(new Uint8Array([4, 5, 6])).digest('hex'),
      missingFonts: [],
    })
  })

  it('uses the injected session id for an absolute address and reports the retry button', async () => {
    const req = request()
    const renderOffice = vi.fn(async (): Promise<OfficeRenderResult> => ({ ok: false, error: { code: 'unavailable', message: 'no converter' } }))
    const load = vi.fn()
    await mount(props({
      content: { kind: 'renderer', ...req } as unknown as OfficeBodyProps['content'],
      renderOffice,
      seat: { ...seat, load },
      resourceAddress: 'dsh-resource://file/absolute/w/absolute.docx',
      sessionId: 'fallback-session',
    }))
    await settle()
    expect(load).not.toHaveBeenCalled()
    expect(renderOffice).toHaveBeenCalledWith('fallback-session', '/w/absolute.docx', expect.any(AbortSignal))
    expect(host?.textContent).toContain(zh.officeUnavailable)
    expect(req.failed).toHaveBeenCalledTimes(1)
    await act(async () => {
      host?.querySelector('button')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await Promise.resolve()
    })
    expect(req.reload).toHaveBeenCalledTimes(1)
  })

  it('shows a failed conversion with its message or code, and retries', async () => {
    const req = request()
    const renderOffice = vi.fn(async (): Promise<OfficeRenderResult> => ({ ok: false, error: { code: 'document-render/failed', message: '坏文档' } }))
    await mount(props({ content: { kind: 'renderer', ...req } as unknown as OfficeBodyProps['content'], renderOffice }))
    await settle()
    expect(host?.textContent).toContain(`${zh.officeFailed}坏文档`)
    expect(req.failed).toHaveBeenCalledTimes(1)
    expect(req.reload).not.toHaveBeenCalled()
  })

  it('falls back to the failure code when the remote gave no message', async () => {
    const req = request()
    const renderOffice = vi.fn(async (): Promise<OfficeRenderResult> => ({ ok: false, error: { code: 'document-render/failed', message: '' } }))
    await mount(props({ content: { kind: 'renderer', ...req } as unknown as OfficeBodyProps['content'], renderOffice }))
    await settle()
    expect(host?.textContent).toContain(`${zh.officeFailed}document-render/failed`)
  })

  it('explains the converter faults the host wraps under document-render/failed by their reason', async () => {
    // A full queue and a missing converter share one code on the host; the body
    // tells them apart from `details.reason`, and only the missing one is the
    // "switch back to the built-in preview" state.
    const cases: readonly (readonly [string, string])[] = [
      ['busy', zh.officeBusy],
      ['timeout', zh.officeTimeout],
      ['input-too-large', zh.officeTooLarge],
      ['unsupported-format', zh.officeInvalid],
      ['source-changed', zh.officeChanged],
    ]
    for (const [reason, copy] of cases) {
      act(() => { root?.unmount() })
      const req = request()
      const renderOffice = vi.fn(async (): Promise<OfficeRenderResult> => ({
        ok: false,
        error: { code: 'document-render/failed', message: 'wrapped', details: { reason } },
      }))
      await mount(props({ content: { kind: 'renderer', ...req } as unknown as OfficeBodyProps['content'], renderOffice }))
      await settle()
      expect(host?.textContent).toContain(copy)
      expect(host?.textContent).not.toContain('wrapped')
      expect(req.failed).toHaveBeenCalledTimes(1)
    }
    act(() => { root?.unmount() })
    const missing = request()
    await mount(props({
      content: { kind: 'renderer', ...missing } as unknown as OfficeBodyProps['content'],
      renderOffice: vi.fn(async (): Promise<OfficeRenderResult> => ({
        ok: false,
        error: { code: 'document-render/failed', message: 'wrapped', details: { reason: 'unavailable' } },
      })),
    }))
    await settle()
    expect(host?.textContent).toContain(zh.officeUnavailable)
    expect(host?.textContent).not.toContain(zh.officeFailed)
  })

  it('turns a thrown Error and a thrown string into visible failures', async () => {
    const first = request()
    await mount(props({
      content: { kind: 'renderer', ...first } as unknown as OfficeBodyProps['content'],
      renderOffice: vi.fn(async () => { throw new Error('exploded') }),
    }))
    await settle()
    expect(host?.textContent).toContain(`${zh.officeFailed}exploded`)
    expect(first.failed).toHaveBeenCalledTimes(1)
    act(() => { root?.unmount() })
    const second = request()
    await mount(props({
      content: { kind: 'renderer', ...second } as unknown as OfficeBodyProps['content'],
      renderOffice: vi.fn(async () => { throw 'plain' }),
    }))
    await settle()
    expect(host?.textContent).toContain(`${zh.officeFailed}plain`)
  })

  it('reports an invalid address without calling the converter', async () => {
    const req = request()
    const renderOffice = vi.fn()
    await mount(props({
      content: { kind: 'renderer', ...req } as unknown as OfficeBodyProps['content'],
      renderOffice,
      resourceAddress: 'not-an-address',
    }))
    await settle()
    expect(renderOffice).not.toHaveBeenCalled()
    expect(req.failed).toHaveBeenCalledTimes(1)
    expect(host?.textContent).toContain(zh.officeUnavailable)
  })

  it('refuses an address on a non-local host before resolving or converting it', async () => {
    const req = request()
    const renderOffice = vi.fn()
    const load = vi.fn()
    await mount(props({
      content: { kind: 'renderer', ...req } as unknown as OfficeBodyProps['content'],
      renderOffice,
      seat: { ...seat, load },
      resourceAddress: 'dsh-resource://file/session/s1//w/absolute.docx?host=worker-1',
    }))
    await settle()
    expect(load).not.toHaveBeenCalled()
    expect(renderOffice).not.toHaveBeenCalled()
    expect(req.failed).toHaveBeenCalledTimes(1)
    expect(host?.textContent).toContain(zh.officeUnavailable)
  })

  it('reports a failed path resolution without calling the converter', async () => {
    const req = request()
    const renderOffice = vi.fn()
    await mount(props({
      content: { kind: 'renderer', ...req } as unknown as OfficeBodyProps['content'],
      renderOffice,
      seat: { ...seat, load: async () => { throw new Error('no such figure') } },
    }))
    await settle()
    expect(renderOffice).not.toHaveBeenCalled()
    expect(req.failed).toHaveBeenCalledTimes(1)
    expect(host?.textContent).toContain(`${zh.officeFailed}no such figure`)
  })

  it('ignores a path resolution that settles after the body is gone', async () => {
    const req = request()
    let resolveLoad: ((value: Awaited<ReturnType<DocumentSeat['load']>>) => void) | undefined
    const renderOffice = vi.fn()
    await mount(props({
      content: { kind: 'renderer', ...req } as unknown as OfficeBodyProps['content'],
      renderOffice,
      seat: { ...seat, load: () => new Promise((resolve) => { resolveLoad = resolve }) },
    }))
    await settle()
    act(() => { root?.unmount() })
    await act(async () => {
      resolveLoad?.({ path: '/w/a.docx', mediaType: 'application/msword', sha256: 'a'.repeat(64), annotation: null })
      await Promise.resolve()
    })
    await settle()
    expect(renderOffice).not.toHaveBeenCalled()
    expect(req.loaded).not.toHaveBeenCalled()
    expect(req.failed).not.toHaveBeenCalled()
  })

  it('ignores a conversion that settles after the body is gone or moved to another revision', async () => {
    const req = request({ revision: 1 })
    let finish: ((result: OfficeRenderResult) => void) | undefined
    const renderOffice = vi.fn(() => new Promise<OfficeRenderResult>((resolve) => { finish = resolve }))
    await mount(props({ content: { kind: 'renderer', ...req } as unknown as OfficeBodyProps['content'], renderOffice }))
    await settle()
    act(() => { root?.unmount() })
    const unmounted = finish
    await act(async () => {
      unmounted?.({ ok: true, value: { data: new Uint8Array([9]), version: 'v1', missingFonts: [], generation: 'g1' } })
      await Promise.resolve()
    })
    await settle()
    expect(req.loaded).not.toHaveBeenCalled()
    expect(lazy.props).toBeNull()

    // A rejecting conversion after unmount is also ignored.
    const failing = request()
    let rejectConversion: ((cause: unknown) => void) | undefined
    await mount(props({
      content: { kind: 'renderer', ...failing } as unknown as OfficeBodyProps['content'],
      renderOffice: () => new Promise<OfficeRenderResult>((_resolve, reject) => { rejectConversion = reject }),
    }))
    await settle()
    act(() => { root?.unmount() })
    await act(async () => { rejectConversion?.(new Error('late')) })
    await settle()
    expect(failing.failed).not.toHaveBeenCalled()
  })

  it('ignores a digest that finishes after unmount', async () => {
    const req = request()
    let finishDigest: ((value: ArrayBuffer) => void) | undefined
    vi.stubGlobal('crypto', {
      subtle: {
        digest: () => new Promise<ArrayBuffer>((resolve) => { finishDigest = resolve }),
      },
    })
    await mount(props({
      content: { kind: 'renderer', ...req } as unknown as OfficeBodyProps['content'],
      renderOffice: vi.fn(async (): Promise<OfficeRenderResult> => ({
        ok: true,
        value: { data: new Uint8Array([1]), version: 'v1', missingFonts: [], generation: 'g1' },
      })),
    }))
    await settle()
    expect(typeof finishDigest).toBe('function')
    act(() => { root?.unmount() })
    await act(async () => {
      finishDigest?.(new ArrayBuffer(32))
      await Promise.resolve()
    })
    await settle()
    expect(req.loaded).not.toHaveBeenCalled()
  })
})
