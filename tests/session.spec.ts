/** Delivering an annotation into a session: the attached document, the page images, and the failures. */
import { describe, expect, it } from 'vitest'
import type { AnnotationDocument } from '../src/shared/annotation'
import { ANNOTATION_VERSION } from '../src/shared/annotation'
import {
  MAX_PAGE_IMAGES,
  buildAnnotationMessage,
  deliverAnnotation,
  type FileUploadLike,
  type SessionsLike,
} from '../src/client/session'
import { defined } from './dom'

const document_: AnnotationDocument = {
  version: ANNOTATION_VERSION,
  figure: {
    address: 'dsh-resource://file/session/s1/fig1.svg',
    path: '/w/fig1.svg',
    mediaType: 'image/svg+xml',
    width: 10,
    height: 10,
    sha256: 'b'.repeat(64),
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  marks: [{ id: 'm1', kind: 'arrow', color: '#e03131', points: [[1, 1], [2, 2]], text: '指错了' }],
  summary: '标号要往左',
}

const pagedDocument: AnnotationDocument = {
  ...document_,
  figure: { address: 'dsh-resource://file/session/s1/report.pdf', path: '/w/report.pdf', mediaType: 'application/pdf', sha256: 'c'.repeat(64), pageCount: 12 },
  marks: [
    { id: 'p1', kind: 'arrow', color: '#e03131', points: [[1, 1], [2, 2]], text: '第一页', page: 1 },
    { id: 'p2', kind: 'rect', color: '#1971c2', points: [[3, 3], [4, 4]], page: 3 },
    { id: 'p3', kind: 'pen', color: '#2f9e44', points: [[5, 5], [6, 6]], page: 3 },
  ],
}

const paths = { annotationPath: '/w/fig1.annot.json', reviewPath: '/w/fig1.annotated.png' }
const pagedPaths = { annotationPath: '/w/report.pdf.annot.json', reviewPath: '/w/report.pdf.annotated.pdf' }

/** A rendered HTML document: one surface, measured in the pixels it was laid out in. */
const htmlDocument: AnnotationDocument = {
  ...document_,
  figure: {
    address: 'dsh-resource://file/session/s1/report.html',
    path: '/w/report.html',
    mediaType: 'text/html',
    width: 1024,
    height: 1843,
    sha256: 'd'.repeat(64),
  },
  marks: [{
    id: 'h1',
    kind: 'rect',
    color: '#e03131',
    points: [[10, 20], [60, 90]],
    text: '这段要改',
    anchor: { tag: 'p', bbox: [0, 0, 1024, 200], text: '第一段', selector: '#s > p:nth-of-type(1)' },
  }],
}

/** The marks file a rendered document writes: never a second artifact. */
const htmlPaths = { annotationPath: '/w/report.html.annot.json', reviewPath: null }

/** One content part handed to the session. */
interface Part {
  readonly type: string
  readonly text?: string
  readonly mediaType?: string
  readonly data?: string
  readonly name?: string
  readonly attachment?: { readonly attachmentId: string }
}

/** One PNG blob of a size a spec chooses. */
function blobOf(bytes = 3): Blob {
  return new Blob([new Uint8Array(bytes).fill(1)], { type: 'image/png' })
}

/** One upload service stub, branching the way the shell's does. */
function stubUpload(outcome: 'ok' | 'refused' | 'throws' | 'missing' = 'ok'): {
  readonly fileUpload: FileUploadLike | undefined
  readonly uploads: { readonly sessionId: string; readonly bytes: number; readonly name: string; readonly type: string }[]
} {
  const uploads: { sessionId: string; bytes: number; name: string; type: string }[] = []
  if (outcome === 'missing') return { fileUpload: undefined, uploads }
  const fileUpload: FileUploadLike = {
    upload: async (sessionId, data, name) => {
      // Same shape as the real service: bytes go out as a Blob through its own
      // streaming route; a Uint8Array would be sent through the caller's context.
      if (!(data instanceof Blob)) throw new Error('cannot get property "remote.fileUploads" without inject')
      uploads.push({ sessionId, bytes: data.size, name, type: data.type })
      if (outcome === 'throws') throw new Error('upload transport failed')
      if (outcome === 'refused') return { ok: false, error: {} }
      return { ok: true, value: { receiptId: 'receipt-1', file: { attachmentId: 'a'.repeat(64), name, bytes: data.size } } }
    },
  }
  return { fileUpload, uploads }
}

/** A sessions service stub with one live session. */
function stubSessions(subagent = false): {
  readonly sessions: SessionsLike
  /** The same service seen from a session with no live binding. */
  readonly detached: SessionsLike
  readonly prompts: Part[][]
  readonly modes: string[]
  readonly sources: string[]
} {
  const prompts: Part[][] = []
  const modes: string[] = []
  const sources: string[] = []
  const face = {
    prompt: async (content: readonly unknown[], mode: string) => {
      prompts.push(content as Part[])
      modes.push(mode)
      return { ok: true }
    },
    ...(subagent ? { address: { parentSessionId: 'p', childSessionId: 'c' } } : {}),
  }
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
    modes,
    sources,
    sessions: { scope: () => ({ live: true }), sessionOf: () => face, using } as unknown as SessionsLike,
    detached: { scope: () => undefined, sessionOf: () => undefined, using } as unknown as SessionsLike,
  }
}

/** Everything one delivery needs, with only the interesting parts spelled out. */
function delivery(overrides: Partial<Parameters<typeof deliverAnnotation>[0]> = {}): Parameters<typeof deliverAnnotation>[0] {
  return {
    sessions: stubSessions().sessions,
    fileUpload: undefined,
    sessionId: 's1',
    document: document_,
    paths,
    pageImages: [{ page: 1, image: blobOf() }],
    annotatedPdf: undefined,
    locale: 'zh',
    ...overrides,
  }
}

describe('delivering an annotation', () => {
  it('queues one image part and one text part on the live session', async () => {
    const stub = stubSessions()
    await deliverAnnotation(delivery({ sessions: stub.sessions }))
    expect(stub.modes).toEqual(['queue'])
    expect(stub.prompts).toHaveLength(1)
    const parts = stub.prompts[0] ?? []
    expect(parts[0]).toMatchObject({ type: 'image', mediaType: 'image/png', data: 'AQEB', name: 'fig1.svg.annotated.png' })
    expect(parts[1]?.type).toBe('text')
    expect(parts[1]?.text).toContain('【附图标注】/w/fig1.svg')
    expect(parts[1]?.text).toContain('标注文件：/w/fig1.annot.json')
    expect(parts[1]?.text).toContain('标注图：/w/fig1.annotated.png')
  })

  it('sends text alone when the browser could not render a page', async () => {
    const stub = stubSessions()
    await deliverAnnotation(delivery({ sessions: stub.sessions, pageImages: [], locale: 'en' }))
    const parts = stub.prompts[0] ?? []
    expect(parts).toHaveLength(1)
    expect(parts[0]?.type).toBe('text')
    expect(parts[0]?.text).toContain('[figure annotations]')
  })

  it('encodes an image larger than one base64 chunk', async () => {
    const stub = stubSessions()
    await deliverAnnotation(delivery({ sessions: stub.sessions, pageImages: [{ page: 1, image: blobOf(0x8000 + 3) }] }))
    expect((stub.prompts[0]?.[0]?.data ?? '').length).toBeGreaterThan(0x8000)
  })

  it('opens the session through the service when no live binding exists', async () => {
    const stub = stubSessions()
    await deliverAnnotation(delivery({ sessions: stub.detached, pageImages: [] }))
    expect(stub.sources).toEqual(['dsh-annotator'])
    expect(stub.prompts).toHaveLength(1)
  })

  it('names the annotation file when the review artifact was not written', async () => {
    const stub = stubSessions()
    await deliverAnnotation(delivery({
      sessions: stub.sessions,
      paths: { annotationPath: '/w/fig1.annot.json', reviewPath: null },
      pageImages: [],
    }))
    expect(stub.prompts[0]?.[0]?.text).not.toContain('标注图：')
  })

  it('reports the reason the session refused the message', async () => {
    const sessions = {
      scope: () => ({ live: true }),
      sessionOf: () => ({ prompt: async () => ({ ok: false, error: { message: 'session is closed' } }) }),
      using: async () => { throw new Error('unused') },
    } as unknown as SessionsLike
    await expect(deliverAnnotation(delivery({ sessions }))).rejects.toThrow('session is closed')
  })

  it('falls back to a plain message when the refusal carries no reason', async () => {
    const sessions = {
      scope: () => ({ live: true }),
      sessionOf: () => ({ prompt: async () => ({ ok: false }) }),
      using: async () => { throw new Error('unused') },
    } as unknown as SessionsLike
    await expect(deliverAnnotation(delivery({ sessions }))).rejects.toThrow('the session refused the annotation message')
  })
})

describe('a document that has pages', () => {
  it('attaches the annotated PDF and one image per annotated page', async () => {
    const upload = stubUpload()
    const stub = stubSessions()
    const warnings = await deliverAnnotation({
      ...delivery(),
      sessions: stub.sessions,
      fileUpload: upload.fileUpload,
      document: pagedDocument,
      paths: pagedPaths,
      annotatedPdf: new Uint8Array([1, 2, 3, 4]),
      pageImages: [{ page: 1, image: blobOf() }, { page: 3, image: blobOf() }],
    })
    expect(warnings).toEqual([])
    // A Blob, declared as a PDF: the shell's upload service streams a Blob through
    // its own route, while bytes would go through the caller's context and be refused.
    expect(upload.uploads).toEqual([{ sessionId: 's1', bytes: 4, name: 'report.pdf.annotated.pdf', type: 'application/pdf' }])
    const parts = stub.prompts[0] ?? []
    // The Host stages file parts by receipt: a part naming the stored file
    // instead gets the whole prompt refused (`session/attachment-invalid`).
    expect(parts[0]).toEqual({ type: 'file', receiptId: 'receipt-1' })
    expect(parts[1]).toMatchObject({ type: 'image', name: 'report.pdf.p1.annotated.png' })
    expect(parts[2]).toMatchObject({ type: 'image', name: 'report.pdf.p3.annotated.png' })
    expect(parts[3]?.text).toContain('带批注 PDF：/w/report.pdf.annotated.pdf（已作为本条消息的附件发送）')
  })

  it('caps the page images and says how many were left out', async () => {
    const stub = stubSessions()
    const pages = Array.from({ length: MAX_PAGE_IMAGES + 2 }, (_value, index) => ({ page: index + 1, image: blobOf() }))
    const warnings = await deliverAnnotation({ ...delivery(), sessions: stub.sessions, document: pagedDocument, paths: pagedPaths, pageImages: pages })
    expect(stub.prompts[0]?.filter(part => part.type === 'image')).toHaveLength(MAX_PAGE_IMAGES)
    expect(warnings).toEqual(['另有 2 页标注未附图，请看带批注 PDF。'])
  })

  it('warns instead of failing when the composition has no upload service', async () => {
    const stub = stubSessions()
    const warnings = await deliverAnnotation({
      ...delivery(),
      sessions: stub.sessions,
      document: pagedDocument,
      paths: pagedPaths,
      annotatedPdf: new Uint8Array([1]),
      pageImages: [],
    })
    expect(stub.prompts[0]?.map(part => part.type)).toEqual(['text'])
    expect(warnings[0]).toContain('没有附件服务')
    // The message itself must not claim an attachment that never happened.
    const text = stub.prompts[0]?.[0]?.text ?? ''
    expect(text).toContain('带批注 PDF：/w/report.pdf.annotated.pdf（未随消息附上，请按此路径打开）')
    expect(text).not.toContain('已作为本条消息的附件发送')
  })

  it('says the same warnings in English when the panel runs in English', async () => {
    const noStub = stubSessions()
    const noUpload = await deliverAnnotation({
      ...delivery(),
      sessions: noStub.sessions,
      locale: 'en',
      document: pagedDocument,
      paths: pagedPaths,
      annotatedPdf: new Uint8Array([1]),
      pageImages: [],
    })
    expect(noUpload[0]).toContain('no upload service')
    expect(noStub.prompts[0]?.[0]?.text).toContain('annotated PDF: /w/report.pdf.annotated.pdf (not attached to this message; open it from this path)')
    const subagent = await deliverAnnotation({
      ...delivery(),
      sessions: stubSessions(true).sessions,
      locale: 'en',
      fileUpload: stubUpload().fileUpload,
      document: pagedDocument,
      paths: pagedPaths,
      annotatedPdf: new Uint8Array([1]),
      pageImages: [],
    })
    expect(subagent[0]).toContain('subagent continuation')
    const capped = await deliverAnnotation({
      ...delivery(),
      locale: 'en',
      document: pagedDocument,
      paths: pagedPaths,
      pageImages: Array.from({ length: MAX_PAGE_IMAGES + 1 }, (_value, index) => ({ page: index + 1, image: blobOf() })),
    })
    expect(capped[0]).toContain('1 more annotated pages')
  })

  it('reports an upload failure that is not an Error as its own text', async () => {
    const upload = { upload: async () => { throw 'the socket died' } } as unknown as FileUploadLike
    const warnings = await deliverAnnotation({
      ...delivery(),
      locale: 'en',
      fileUpload: upload,
      document: pagedDocument,
      paths: pagedPaths,
      annotatedPdf: new Uint8Array([1]),
      pageImages: [],
    })
    expect(warnings[0]).toBe('The annotated PDF was not attached: the socket died')
  })

  it('warns when the upload service refuses, and when it throws', async () => {
    const refused = stubUpload('refused')
    const first = await deliverAnnotation({
      ...delivery(),
      fileUpload: refused.fileUpload,
      document: pagedDocument,
      paths: pagedPaths,
      annotatedPdf: new Uint8Array([1]),
      pageImages: [],
    })
    expect(first[0]).toContain('未能随消息发送')
    const thrown = stubUpload('throws')
    const thrownStub = stubSessions()
    const second = await deliverAnnotation({
      ...delivery(),
      sessions: thrownStub.sessions,
      fileUpload: thrown.fileUpload,
      document: pagedDocument,
      paths: pagedPaths,
      annotatedPdf: new Uint8Array([1]),
      pageImages: [],
    })
    expect(second[0]).toContain('upload transport failed')
    // What DSH Patent showed while bytes were sent as a Uint8Array: the service
    // throws from the caller's context, and the message must then say the PDF stayed behind.
    expect(thrownStub.prompts[0]?.map(part => part.type)).toEqual(['text'])
    expect(thrownStub.prompts[0]?.[0]?.text).toContain('（未随消息附上，请按此路径打开）')
  })

  it('does not attach a file to a subagent continuation, which refuses one', async () => {
    const upload = stubUpload()
    const stub = stubSessions(true)
    const warnings = await deliverAnnotation({
      ...delivery(),
      sessions: stub.sessions,
      fileUpload: upload.fileUpload,
      document: pagedDocument,
      paths: pagedPaths,
      annotatedPdf: new Uint8Array([1]),
      pageImages: [],
    })
    expect(upload.uploads).toEqual([])
    expect(warnings[0]).toContain('子会话')
  })

  it('names the attachment after the saved document when the save wrote no path', async () => {
    const upload = stubUpload()
    await deliverAnnotation({
      ...delivery(),
      fileUpload: upload.fileUpload,
      document: pagedDocument,
      paths: { annotationPath: '/w/report.pdf.annot.json', reviewPath: null },
      annotatedPdf: new Uint8Array([1]),
      pageImages: [],
    })
    expect(upload.uploads[0]?.name).toBe('report.pdf.annotated.pdf')
  })
})

describe('the message the agent reads', () => {
  it('names the pages a document has, and where its annotated copy is', () => {
    const zh = buildAnnotationMessage(pagedDocument, pagedPaths, 'zh')
    expect(zh).toContain('（共 12 页，其中 2 页有标注，标注 3 处')
    expect(zh).toContain('① [修改] 第 1 页 箭头 (1,1) → (2,2)\n- 说明：第一页')
    expect(zh).toContain('② [修改] 第 3 页 矩形 (3,3)-(4,4)\n- 说明：（未写说明）')
    expect(zh).toContain('我的总体说明：标号要往左')
    const en = buildAnnotationMessage(pagedDocument, pagedPaths, 'en')
    expect(en).toContain('(12 pages, 2 pages marked, 3 marks')
    expect(en).toContain('page 3 rectangle')
    expect(en).toContain('- note: (no note)')
    expect(en).toContain('annotated PDF: /w/report.pdf.annotated.pdf')
  })

  it('names an Office document, its converted rendering and the source file to change', () => {
    const office: AnnotationDocument = {
      ...pagedDocument,
      figure: {
        ...pagedDocument.figure,
        path: '/w/plan.docx',
        mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        rendered: { via: 'officeKit', generation: 'g1', sha256: 'c'.repeat(64), missingFonts: ['宋体'] },
      },
    }
    const zh = buildAnnotationMessage(office, { annotationPath: '/w/plan.docx.annot.json', reviewPath: '/w/plan.docx.annotated.pdf' }, 'zh')
    expect(zh).toContain('【Office 标注】/w/plan.docx（共 12 页')
    expect(zh).toContain('带批注 PDF：/w/plan.docx.annotated.pdf')
    expect(zh).toContain('Office 文档的源文件')
    expect(zh).toContain('转换后的渲染副本')
    const en = buildAnnotationMessage(office, { annotationPath: '/w/plan.docx.annot.json', reviewPath: '/w/plan.docx.annotated.pdf' }, 'en')
    expect(en).toContain('[Office annotations] /w/plan.docx (12 pages')
    expect(en).toContain('source Office document')
    expect(en).toContain('converted rendering')
    // Non-Office paged documents keep the PDF wording.
    expect(buildAnnotationMessage(pagedDocument, pagedPaths, 'zh')).toContain('处理该 PDF')
  })

  it('measures a single-surface figure instead of counting pages', () => {
    const zh = buildAnnotationMessage(document_, paths, 'zh')
    expect(zh).toContain('（图面 10×10，标注 1 处')
    expect(zh).toContain('① [修改] 箭头 (1,1) → (2,2)\n- 说明：指错了')
    expect(zh).not.toContain('带批注 PDF')
    expect(buildAnnotationMessage(document_, paths, 'en')).toContain('(figure 10x10, 1 marks')
  })

  it('leaves the overall note out when the user wrote none', () => {
    const withoutSummary: AnnotationDocument = { ...document_ }
    delete (withoutSummary as { summary?: string }).summary
    expect(buildAnnotationMessage(withoutSummary, paths, 'zh')).not.toContain('我的总体说明')
  })

  it('names a rendered document as one, with the locators that are its whole payload', () => {
    const zh = buildAnnotationMessage(htmlDocument, htmlPaths, 'zh')
    expect(zh).toContain('【HTML 标注】/w/report.html（渲染面 1024×1843，标注 1 处，文件 sha256:')
    expect(zh).toContain('标注文件：/w/report.html.annot.json')
    // Nothing was flattened: there is no annotated image to point at.
    expect(zh).not.toContain('标注图：')
    expect(zh).toContain('① [修改] 矩形 (10,20)-(60,90) → 元素文字「第一段」\n- 锚定：元素文字「第一段」 · 选择器 #s > p:nth-of-type(1)\n- 说明：这段要改')
    // The closing tells the agent where the marks really live and what to change.
    expect(zh).toContain('这份 HTML 的生成源')
    expect(zh).toContain('anchor.selector')
    const en = buildAnnotationMessage(htmlDocument, htmlPaths, 'en')
    expect(en).toContain('[HTML annotations] /w/report.html (rendered surface 1024x1843, 1 marks')
    expect(en).toContain('annotation file: /w/report.html.annot.json')
    expect(en).toContain('selector #s > p:nth-of-type(1)')
    expect(en).toContain('the HTML source that generates this document')
  })

  it('includes element diagnostics in copied and sent text only when asked', async () => {
    const withDiagnostics: AnnotationDocument = {
      ...htmlDocument,
      marks: [{
        ...defined(htmlDocument.marks[0]),
        anchor: {
          tag: 'p',
          bbox: [0, 0, 1024, 200],
          id: 'lead',
          selector: '#lead',
          diagnostics: { classes: ['lead', 'big'], styles: ['display: block'], hierarchy: ['body', 'section#s', 'p#lead'] },
        },
      }],
    }
    const quiet = buildAnnotationMessage(withDiagnostics, htmlPaths, 'zh')
    expect(quiet).not.toContain('诊断')
    expect(buildAnnotationMessage(withDiagnostics, htmlPaths, 'zh', true))
      .toContain('- 诊断：类 lead big · 样式 display: block · 层级 body > section#s > p#lead')
    expect(buildAnnotationMessage(withDiagnostics, htmlPaths, 'en', true))
      .toContain('- diagnostics: classes lead big · styles display: block · hierarchy body > section#s > p#lead')
    const stub = stubSessions()
    await deliverAnnotation({
      ...delivery(),
      sessions: stub.sessions,
      document: withDiagnostics,
      paths: htmlPaths,
      pageImages: [],
      includeDiagnostics: true,
    })
    const sent = defined(stub.prompts[0]).find(part => part.type === 'text')?.text ?? ''
    expect(sent).toContain('- 诊断：')
    const quietStub = stubSessions()
    await deliverAnnotation({
      ...delivery(),
      sessions: quietStub.sessions,
      document: withDiagnostics,
      paths: htmlPaths,
      pageImages: [],
    })
    const sentQuiet = defined(quietStub.prompts[0]).find(part => part.type === 'text')?.text ?? ''
    expect(sentQuiet).not.toContain('诊断')
  })

  it('leaves out the mark section when the document has no marks', () => {
    const empty: AnnotationDocument = { ...document_, marks: [] }
    const message = buildAnnotationMessage(empty, paths, 'zh')
    expect(message).not.toContain('①')
    expect(message.endsWith('请按上述标注逐条修复该附图（改生成源，不要涂改导出的位图）；未标注的部分保持不动，改完后逐条回应。')).toBe(true)
  })
})
