/** Looking up the shell's Office conversion namespace without hard-failing the plugin. */
import { describe, expect, it, vi } from 'vitest'
import { classifyOfficeFailure, createOfficeRender, type OfficeContext, type OfficeKitNamespace } from '../src/client/office-remote'

/** A context stub answering `get` from a flat service table, as the reflect store does. */
function stubContext(services: Record<string, unknown>): OfficeContext {
  return {
    get: (name: string) => services[name],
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

  it('reads the dotted key DSH Patent registers, without touching the remote service proxy', async () => {
    // DSH Patent 0.2.x registers `remote.officeKit`. Reading it as a property of
    // the `remote` service is gated by Cordis ("cannot get property ... without
    // inject"), so the whole key must go through `get`; the stub throws on the
    // gated path to make any regression of that visible.
    const render = vi.fn(async () => okResult)
    const context = stubContext({
      'remote.officeKit': { render },
      remote: new Proxy({}, { get: (_target, prop) => { throw new Error(`cannot get property "${String(prop)}" without inject`) } }),
    })
    expect(await createOfficeRender(context)('s1', '/w/a.docx')).toBe(okResult)
    expect(render).toHaveBeenCalledTimes(1)
  })

  it('finds a namespace that registers only after the plugin mounted', async () => {
    // The remote assembly may mount later than this plugin; the lookup happens
    // when a document opens, so a late namespace is picked up without a scope.
    const render = vi.fn(async () => okResult)
    const services: Record<string, unknown> = {}
    const convert = createOfficeRender(stubContext(services))
    expect(await convert('s1', '/w/a.docx')).toEqual({
      ok: false,
      error: { code: 'unavailable', message: 'Office conversion is unavailable' },
    })
    services['remote.officeKit'] = { render } satisfies OfficeKitNamespace
    expect(await convert('s2', '/w/b.pptx')).toBe(okResult)
    expect(render).toHaveBeenCalledWith('s2', { path: '/w/b.pptx' }, 'foreground', undefined)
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

  it('reports unavailable when no namespace exists under either name', async () => {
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
    const stringThrow = stubContext({ 'remote.officeKit': { render: async () => { throw 'socket closed' } } })
    expect(await createOfficeRender(stringThrow)('s1', '/w/a.docx')).toEqual({
      ok: false,
      error: { code: 'failed', message: 'socket closed' },
    })
  })
})

describe('classifyOfficeFailure', () => {
  it('tells the converter faults the host wraps under one code apart by their stated reason', () => {
    const cases: readonly (readonly [string, string])[] = [
      ['unavailable', 'unavailable'],
      ['busy', 'busy'],
      ['timeout', 'timeout'],
      ['input-too-large', 'too-large'],
      ['output-too-large', 'too-large'],
      ['invalid-document', 'invalid'],
      ['unsupported-format', 'invalid'],
      ['source-changed', 'changed'],
    ]
    for (const [reason, kind] of cases) {
      expect(classifyOfficeFailure({ code: 'document-render/failed', details: { reason } })).toBe(kind)
    }
  })

  it('treats an unreachable namespace as unavailable, not as a bad document', () => {
    for (const code of ['unavailable', 'gateway/invocation-unavailable', 'gateway/service-unavailable']) {
      expect(classifyOfficeFailure({ code })).toBe('unavailable')
    }
  })

  it('falls back to failed when the host names nothing this plugin can explain', () => {
    expect(classifyOfficeFailure({ code: 'document-render/failed', message: 'bad doc' })).toBe('failed')
    expect(classifyOfficeFailure({ code: 'document-render/failed', details: { reason: 'engine-crashed' } })).toBe('failed')
    expect(classifyOfficeFailure({ code: 'failed', message: 'boom' })).toBe('failed')
  })
})
