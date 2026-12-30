/** Looking up the shell's Office conversion namespace without hard-failing the plugin. */
import { describe, expect, it, vi } from 'vitest'
import { createOfficeRender, type OfficeContext, type OfficeKitNamespace } from '../src/client/office-remote'

/** A context stub with direct and injected lookups. */
function stubContext(services: Record<string, unknown>): OfficeContext {
  return {
    get: (name: string) => services[name],
    inject: () => {},
  }
}

/** One converted result. */
const okResult = {
  ok: true as const,
  value: { data: new Uint8Array([1, 2]), version: 'v1', missingFonts: ['宋体'], generation: 'g1' },
}

describe('createOfficeRender', () => {
  it('uses the direct officeKit service and forwards the foreground render call with a location', async () => {
    const render = vi.fn(async () => okResult)
    const context = stubContext({ 'remote:officeKit': { render } })
    const convert = createOfficeRender(context)
    const signal = new AbortController().signal
    expect(await convert('s1', '/w/a.docx', signal)).toBe(okResult)
    expect(render).toHaveBeenCalledWith('s1', { path: '/w/a.docx' }, 'foreground', signal)
  })

  it('falls back to the namespace on the remote service and keeps a namespace from an injected scope', async () => {
    const render = vi.fn(async () => ({ ok: false as const, error: { code: 'document-render/failed', message: 'bad doc' } }))
    const namespace: OfficeKitNamespace = { render }
    const context = stubContext({ remote: { officeKit: namespace } })
    const convert = createOfficeRender(context)
    expect(await convert('s1', '/w/a.docx')).toEqual({ ok: false, error: { code: 'document-render/failed', message: 'bad doc' } })

    const lateRender = vi.fn(async () => okResult)
    const callbacks: ((scope: { readonly get: (key: string) => unknown }) => void)[] = []
    const late: OfficeContext = {
      get: () => undefined,
      inject: (_deps, callback) => { callbacks.push(callback) },
    }
    const lateConvert = createOfficeRender(late)
    callbacks[0]?.({ get: () => undefined })
    callbacks[0]?.({ get: name => (name === 'remote' ? { officeKit: { render: lateRender } } : undefined) })
    expect(await lateConvert('s2', '/w/b.pptx')).toEqual(okResult)
    expect(lateRender).toHaveBeenCalledWith('s2', { path: '/w/b.pptx' }, 'foreground', undefined)
  })

  it('retries with the raw path when an older host rejects the location field', async () => {
    const rejection = {
      ok: false as const,
      error: {
        code: 'gateway/input-invalid',
        message: 'typert gateway: officeKit/render: wire field "path" failed boundary validation',
        details: { endpoint: 'officeKit/render', field: 'path' },
      },
    }
    const render = vi.fn()
      .mockResolvedValueOnce(rejection)
      .mockResolvedValueOnce(okResult)
    const convert = createOfficeRender(stubContext({ 'remote:officeKit': { render } }))
    expect(await convert('s1', '/w/a.docx')).toBe(okResult)
    expect(render).toHaveBeenNthCalledWith(1, 's1', { path: '/w/a.docx' }, 'foreground', undefined)
    expect(render).toHaveBeenNthCalledWith(2, 's1', '/w/a.docx', 'foreground', undefined)
  })

  it('returns other gateway rejections without retrying', async () => {
    const failures = [
      { ok: false as const, error: { code: 'gateway/input-invalid', message: 'no details' } },
      { ok: false as const, error: { code: 'gateway/input-invalid', message: 'other endpoint', details: { endpoint: 'workspaceFiles/read', field: 'path' } } },
      { ok: false as const, error: { code: 'gateway/input-invalid', message: 'location field', details: { endpoint: 'officeKit/render', field: 'location' } } },
    ]
    for (const failure of failures) {
      const render = vi.fn(async () => failure)
      const convert = createOfficeRender(stubContext({ 'remote:officeKit': { render } }))
      expect(await convert('s1', '/w/a.docx')).toEqual(failure)
      expect(render).toHaveBeenCalledTimes(1)
    }
  })

  it('reports unavailable when no namespace exists', async () => {
    const convert = createOfficeRender(stubContext({}))
    expect(await convert('s1', '/w/a.docx')).toEqual({
      ok: false,
      error: { code: 'unavailable', message: 'Office conversion is unavailable' },
    })
  })

  it('turns a thrown conversion into a failed result for both Error and non-Error throws', async () => {
    const throwing = stubContext({ 'remote:officeKit': { render: async () => { throw new Error('boom') } } })
    expect(await createOfficeRender(throwing)('s1', '/w/a.docx')).toEqual({
      ok: false,
      error: { code: 'failed', message: 'boom' },
    })
    const stringThrow = stubContext({ 'remote:officeKit': { render: async () => { throw 'socket closed' } } })
    expect(await createOfficeRender(stringThrow)('s1', '/w/a.docx')).toEqual({
      ok: false,
      error: { code: 'failed', message: 'socket closed' },
    })
  })
})
