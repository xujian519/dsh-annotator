/** The browser entry: the renderer registrations, the injected props, and its failures. */
import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { AnnotatorBody } from '../src/client/AnnotatorBody'
import { LazyPdfBody } from '../src/client/LazyPdfBody'
import { OfficeAnnotatorBody } from '../src/client/OfficeBody'
import { BODY_ID, HTML_BODY_ID, OFFICE_BODY_ID, PDF_BODY_ID, apply, inject, name } from '../src/client/index'
import { NAMESPACE, en, zh } from '../src/client/locales'
import { missingService } from '../src/missing-service'
import { defined } from './dom'

/** One renderer definition the stub registry was asked to add. */
interface StubDefinition {
  readonly id: string
  readonly extensions: readonly string[]
  readonly binaryExtensions?: readonly string[]
  readonly priority?: string
  readonly title: () => string
  readonly loading: string
  readonly wrap?: boolean
}

/** One slot registration the stub registry was asked to add. */
interface StubSlot {
  readonly options: Record<string, unknown>
  readonly component: unknown
}

/** A client context stub that records the three registrations. */
function stubContext(options: {
  readonly omit?: readonly string[]
  readonly localeId?: string | undefined
  readonly sessions?: unknown
  readonly fileUpload?: unknown
  readonly officeKit?: unknown
  readonly remote?: unknown
} = {}): {
  readonly ctx: Context
  readonly definitions: StubDefinition[]
  readonly slots: StubSlot[]
  readonly dictionaries: Record<string, unknown>[]
  readonly injectedKeys: string[]
  readonly disposed: string[]
  readonly injectCalls: { readonly deps: readonly string[]; readonly callback: (scope: { readonly get: (key: string) => unknown }) => void }[]
} {
  const omitted = new Set(options.omit ?? [])
  const definitions: StubDefinition[] = []
  const slots: StubSlot[] = []
  const dictionaries: Record<string, unknown>[] = []
  const injectedKeys: string[] = []
  const disposed: string[] = []
  const injectCalls: { readonly deps: readonly string[]; readonly callback: (scope: { readonly get: (key: string) => unknown }) => void }[] = []
  const services: Record<string, unknown> = {
    locale: {
      register: (namespace: string, dicts: Record<string, unknown>) => {
        dictionaries.push({ namespace, ...dicts })
        return () => { disposed.push('dictionaries') }
      },
      bind: (namespace: string) => (key: string) => `${namespace}.${key}`,
      getLocale: () => (options.localeId === undefined ? {} : { locale: options.localeId }),
    },
    documentPreviews: {
      register: (definition: StubDefinition) => {
        definitions.push(definition)
        return () => { disposed.push('renderer') }
      },
    },
    slots: {
      inject: (key: string, callback: () => () => void) => {
        injectedKeys.push(key)
        return callback()
      },
      register: (slotOptions: Record<string, unknown>, component: unknown) => {
        slots.push({ options: slotOptions, component })
        return () => { disposed.push('body') }
      },
    },
    sessions: options.sessions,
    fileUpload: options.fileUpload,
    'remote:officeKit': options.officeKit,
    remote: options.remote,
  }
  const ctx = {
    get: (key: string) => (omitted.has(key) ? undefined : services[key]),
    effect: (factory: () => (() => void) | undefined) => factory() ?? (() => {}),
    inject: (deps: readonly string[], callback: (scope: { readonly get: (key: string) => unknown }) => void) => {
      injectCalls.push({ deps, callback })
      return () => {}
    },
  } as unknown as Context
  return { ctx, definitions, slots, dictionaries, injectedKeys, disposed, injectCalls }
}

describe('browser entry', () => {
  it('is named after the package and declares its three hard services', () => {
    expect(name).toBe('dsh-annotator-client')
    expect(inject).toEqual(['slots', 'locale', 'documentPreviews'])
  })

  it('registers both dictionaries, every renderer kind, and every body', () => {
    const stub = stubContext()
    apply(stub.ctx)
    expect(stub.dictionaries).toEqual([{ namespace: NAMESPACE, zh, en }])
    expect(stub.definitions).toHaveLength(4)
    expect(stub.definitions[0]).toMatchObject({
      id: BODY_ID,
      priority: 'extension',
      loading: 'bytes-complete',
      wrap: false,
    })
    expect(stub.definitions[0]?.extensions).toContain('svg')
    expect(stub.definitions[0]?.extensions).toContain('png')
    expect(stub.definitions[0]?.binaryExtensions).toContain('png')
    expect(stub.definitions[0]?.binaryExtensions).not.toContain('svg')
    // An extension-band PDF renderer is what keeps the shell's read-only preview
    // as the fallback in the renderer dropdown rather than the only option.
    expect(stub.definitions[1]).toMatchObject({
      id: PDF_BODY_ID,
      extensions: ['pdf'],
      binaryExtensions: ['pdf'],
      priority: 'extension',
      loading: 'bytes-complete',
      wrap: false,
    })
    // A rendered document is annotatable at the same rank as the rest: the shell's
    // read-only HTML preview stays available as the fallback in the dropdown.
    expect(stub.definitions[2]).toMatchObject({
      id: HTML_BODY_ID,
      extensions: ['html', 'htm'],
      priority: 'extension',
      loading: 'bytes-complete',
      wrap: false,
    })
    expect(stub.definitions[3]).toMatchObject({
      id: OFFICE_BODY_ID,
      extensions: ['doc', 'docx', 'ppt', 'pptx'],
      binaryExtensions: ['doc', 'docx', 'ppt', 'pptx'],
      priority: 'extension',
      loading: 'renderer',
      wrap: false,
    })
    expect(stub.injectedKeys).toEqual([
      'sidebar.right.tab.document', 'sidebar.right.tab.document',
      'sidebar.right.tab.document', 'sidebar.right.tab.document',
    ])
    expect(stub.slots[0]?.options).toMatchObject({
      name: 'sidebar.right.tab.document',
      key: BODY_ID,
      locale: NAMESPACE,
    })
    expect(stub.slots[0]?.component).toBe(AnnotatorBody)
    expect(stub.slots[1]?.options).toMatchObject({
      name: 'sidebar.right.tab.document',
      key: PDF_BODY_ID,
      locale: NAMESPACE,
    })
    expect(stub.slots[1]?.component).toBe(LazyPdfBody)
    expect(stub.slots[2]?.options).toMatchObject({
      name: 'sidebar.right.tab.document',
      key: HTML_BODY_ID,
      locale: NAMESPACE,
    })
    expect(stub.slots[2]?.component).toBe(AnnotatorBody)
    expect(stub.slots[3]?.options).toMatchObject({
      name: 'sidebar.right.tab.document',
      key: OFFICE_BODY_ID,
      locale: NAMESPACE,
    })
    expect(stub.slots[3]?.component).toBe(OfficeAnnotatorBody)
  })

  it('does not claim Markdown documents, leaving the shell preview in charge', () => {
    const stub = stubContext()
    apply(stub.ctx)
    for (const definition of stub.definitions) {
      expect(definition.extensions).not.toContain('md')
      expect(definition.extensions).not.toContain('markdown')
    }
  })

  it('lets the registry ask for each renderer title in the active locale', () => {
    const stub = stubContext()
    apply(stub.ctx)
    expect(stub.definitions[0]?.title()).toBe(`${NAMESPACE}.title`)
    expect(stub.definitions[1]?.title()).toBe(`${NAMESPACE}.pdfTitle`)
    expect(stub.definitions[2]?.title()).toBe(`${NAMESPACE}.htmlTitle`)
    expect(stub.definitions[3]?.title()).toBe(`${NAMESPACE}.officeTitle`)
  })

  it('injects the session face, the session id, and the active locale id', () => {
    const sessions = { scope: () => undefined }
    const stub = stubContext({ localeId: 'en-US', sessions })
    apply(stub.ctx)
    const factory = stub.slots[0]?.options['inject']
    expect(typeof factory).toBe('function')
    const injected = (factory as (id: unknown) => unknown)(123)
    expect(injected).toEqual({ sessions, sessionId: '123', localeId: 'en-US' })
  })

  it('hands the HTML body its session face and nothing it does not read', () => {
    const sessions = { scope: () => undefined }
    const stub = stubContext({ sessions })
    apply(stub.ctx)
    const factory = stub.slots[2]?.options['inject'] as (id: unknown) => unknown
    // One surface, one marks file: the body reads, writes and delivers it itself,
    // so it needs neither the upload service nor a page owner's seat.
    expect(factory('s1')).toEqual({ sessions, sessionId: 's1', localeId: 'zh' })
  })

  it('hands the Office body its conversion seat and paged-annotator seats', async () => {
    const render = vi.fn(async () => ({
      ok: true as const,
      value: { data: new Uint8Array([1, 2]), version: 'v1', missingFonts: [], generation: 'g1' },
    }))
    const stub = stubContext({ localeId: 'en-US', officeKit: { render } })
    apply(stub.ctx)
    // The namespace is read when a document opens, through `get` by its whole
    // key; no inject scope is opened for it, so a host that never registers the
    // 0.4-style name leaves nothing pending.
    expect(stub.injectCalls).toHaveLength(0)
    const factory = stub.slots[3]?.options['inject'] as (id: unknown) => {
      AnnotatorBody: unknown
      seat: Record<string, unknown>
      sessionId: string
      localeId: string
      renderOffice: (sessionId: string, path: string, signal?: AbortSignal) => Promise<unknown>
    }
    const injected = factory('s9')
    expect(injected.AnnotatorBody).toBe(AnnotatorBody)
    expect(Object.keys(injected.seat).sort()).toEqual(['drafts', 'load', 'save', 'send'])
    expect(injected.sessionId).toBe('s9')
    expect(injected.localeId).toBe('en-US')
    const result = await injected.renderOffice('s9', '/w/a.docx')
    expect(render).toHaveBeenCalledWith('s9', { path: '/w/a.docx' }, 'foreground', undefined)
    expect(result).toMatchObject({ ok: true, value: { version: 'v1' } })
  })

  it('falls back to Chinese for the Office body when the locale service reports no locale or a non-English one', () => {
    const noLocale = stubContext()
    apply(noLocale.ctx)
    const noLocaleFactory = noLocale.slots[3]?.options['inject'] as (id: unknown) => { localeId: string }
    expect(noLocaleFactory('s1').localeId).toBe('zh')
    const chinese = stubContext({ localeId: 'zh-CN' })
    apply(chinese.ctx)
    const chineseFactory = chinese.slots[3]?.options['inject'] as (id: unknown) => { localeId: string }
    expect(chineseFactory('s1').localeId).toBe('zh-CN')
  })

  it('hands the PDF chunk the seats it cannot import from this bundle', () => {
    const stub = stubContext()
    apply(stub.ctx)
    const factory = stub.slots[1]?.options['inject'] as (id: unknown) => { AnnotatorBody: unknown; seat: Record<string, unknown> }
    // The chunk cannot import its own package's entry bundle, so the component it
    // mounts per page, and the seat that reads, writes and delivers the document,
    // arrive through the injection rather than through an import.
    const injected = factory('s1')
    expect(injected.AnnotatorBody).toBe(AnnotatorBody)
    expect(Object.keys(injected.seat).sort()).toEqual(['drafts', 'load', 'save', 'send'])
  })

  it('builds the seat in the active locale, so a sent document speaks it', async () => {
    const calls: string[] = []
    const prompts: unknown[][] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      return { json: async () => ({ ok: true, annotationPath: '/w/a.annot.json', reviewPath: null }), status: 200 }
    })
    const sessions = {
      scope: () => ({ live: true }),
      sessionOf: () => ({ prompt: async (content: readonly unknown[]) => { prompts.push([...content]); return { ok: true } } }),
    }
    const stub = stubContext({ localeId: 'en-GB', sessions })
    apply(stub.ctx)
    const factory = stub.slots[1]?.options['inject'] as (id: unknown) => { seat: { send: (input: unknown, saved: unknown, pages: unknown, pdf: unknown) => Promise<readonly string[]> } }
    const seat = factory('s1').seat
    const document_ = {
      figure: { address: 'a', path: '/w/report.pdf', mediaType: 'application/pdf', sha256: 'a'.repeat(64), pageCount: 2 },
      marks: [{ id: 'm1', kind: 'rect', color: '#1971c2', points: [[1, 2], [3, 4]], page: 1 }],
      summary: '',
      createdAt: null,
    }
    const warnings = await seat.send(document_, { annotationPath: '/w/a.annot.json', reviewPath: null }, [], new Uint8Array([1]))
    // The seat speaks the locale the slot was mounted under, and the composition
    // here provides no upload service.
    expect(warnings).toEqual(['This composition has no upload service, so the annotated PDF was not attached.'])
    expect(calls).toEqual([])
    const parts = (prompts[0] ?? []) as { readonly text?: string }[]
    expect(defined(parts[0]).text).toContain('[figure annotations]')
    vi.unstubAllGlobals()
  })

  it('falls back to Chinese when the locale service reports no active locale', () => {
    const stub = stubContext()
    apply(stub.ctx)
    const factory = stub.slots[0]?.options['inject'] as (id: unknown) => { localeId: string }
    expect(factory('s1').localeId).toBe('zh')
  })

  it('reports an absent session service as undefined rather than guessing', () => {
    const stub = stubContext()
    apply(stub.ctx)
    const factory = stub.slots[0]?.options['inject'] as (id: unknown) => { sessions: unknown }
    expect(factory('s1').sessions).toBeUndefined()
  })

  it.each(['locale', 'documentPreviews', 'slots'])('fails loudly without the %s service', (service) => {
    const stub = stubContext({ omit: [service] })
    expect(() => { apply(stub.ctx) }).toThrow(missingService(service))
  })
})
