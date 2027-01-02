/**
 * Delivering one annotation to the agent.
 *
 * The delivery is an ordinary user message: the flattened review artifact as an
 * attached file when the figure has pages, the review image of every annotated
 * page (the model sees the marks directly when its route accepts images), and the
 * numbered summary plus the sidecar paths as text. Nothing bypasses the session
 * log, so what the agent saw is what the transcript holds.
 * @module dsh-annotator/client/session
 */

import { baseNameOf } from '../shared/address'
import type { AnnotationDocument, SummaryLocale } from '../shared/annotation'
import { annotatedPages, describeFigureScope, describeMarks, pageFileSuffix } from '../shared/annotation'

/** The session face this module calls. */
interface SessionFaceLike {
  prompt(
    content: readonly unknown[],
    mode: 'queue' | 'steer',
  ): Promise<{ ok: boolean; error?: { message?: string } }>
  /** Present only on a subagent continuation, which cannot take file attachments. */
  readonly address?: unknown
}

/** The sessions service slice this module calls. */
export interface SessionsLike {
  scope(id: string): unknown
  sessionOf(scope: unknown): SessionFaceLike | undefined
  using<T>(
    id: string,
    options: { source: string },
    operation: (reference: {
      readonly ready: Promise<{ readonly session: SessionFaceLike }>
    }) => T | Promise<T>,
  ): Promise<T>
}

/** A durable file reference the attachment store returned. */
export interface FileAttachmentRefLike {
  /** Content-addressed identifier of the stored bytes. */
  readonly attachmentId: string;
  /** Display name the store kept. */
  readonly name: string;
  /** Stored byte length. */
  readonly bytes: number;
}

/**
 * The client upload service slice this module calls.
 *
 * The bytes go up as a `Blob`, never as a `Uint8Array`. The shell's upload
 * service sends a `Uint8Array` through `this.ctx.remote`, and the context a
 * method sees is the caller's: reached from a plugin that does not inject
 * `remote`, that access is refused (`cannot get property "remote.fileUploads"
 * without inject` on DSH Patent). A `Blob` takes the service's own streaming
 * route, which touches no context at all.
 */
export interface FileUploadLike {
  upload(
    sessionId: string,
    data: Blob,
    name: string,
    signal?: AbortSignal,
  ): Promise<
    | {
      readonly ok: true
      readonly value: {
        readonly file: FileAttachmentRefLike
        /** Receipt the session's prompt names this upload by; the Host resolves it against its staged uploads. */
        readonly receiptId: string
      }
    }
    | { readonly ok: false; readonly error: { readonly message?: string } }
  >
}

/** Paths the annotation was written to, as the message must name them. */
export interface DeliveredPaths {
  /** Absolute path of the marks file. */
  readonly annotationPath: string
  /** Absolute path of the flattened review artifact, when one was written. */
  readonly reviewPath: string | null
}

/** Most annotated pages whose review image one message carries. */
export const MAX_PAGE_IMAGES = 8

/** One annotated page rendered for the session. */
export interface DeliveredPageImage {
  /** 1-based page the image shows. */
  readonly page: number
  /** The rendered page with its marks. */
  readonly image: Blob
}

/** Everything one delivery needs. */
export interface DeliveryInput {
  /** The client sessions service. */
  readonly sessions: SessionsLike
  /** The client upload service, when the composition provides one. */
  readonly fileUpload: FileUploadLike | undefined
  /** Session the figure belongs to. */
  readonly sessionId: string
  /** The saved document. */
  readonly document: AnnotationDocument
  /** Paths the Host wrote. */
  readonly paths: DeliveredPaths
  /** Review images of the annotated pages, in page order. */
  readonly pageImages: readonly DeliveredPageImage[]
  /** The document carrying the written-back annotations, when there is one. */
  readonly annotatedPdf: Uint8Array | undefined
  /** Message language. */
  readonly locale: SummaryLocale
  /** Whether the message includes the optional anchor diagnostics. */
  readonly includeDiagnostics?: boolean | undefined
}

/**
 * Compose the user message that carries one annotation.
 * @param document - the saved document.
 * @param paths - sidecar paths the Host wrote.
 * @param locale - message language.
 * @param includeDiagnostics - whether element diagnostics are appended to each mark.
 * @param attached - whether the annotated PDF travelled with this message; the text says so only when it did.
 * @returns the message text.
 */
export function buildAnnotationMessage(
  document: AnnotationDocument,
  paths: DeliveredPaths,
  locale: SummaryLocale,
  includeDiagnostics = false,
  attached = true,
): string {
  const zh = locale === 'zh'
  const { figure, marks } = document
  const scope = describeFigureScope(figure, locale)
  // A rendered document is measured in the pixels it was laid out in, and it has
  // no picture: the marks file and the locators inside it are the whole payload.
  const rendered = figure.mediaType === 'text/html'
  const office = figure.rendered?.via === 'officeKit'
  const size = figure.width === undefined || figure.height === undefined
    ? ''
    : rendered
      ? (zh
        ? `渲染面 ${Math.round(figure.width)}×${Math.round(figure.height)}，`
        : `rendered surface ${Math.round(figure.width)}x${Math.round(figure.height)}, `)
      : (zh
        ? `图面 ${Math.round(figure.width)}×${Math.round(figure.height)}，`
        : `figure ${Math.round(figure.width)}x${Math.round(figure.height)}, `)
  const pages = annotatedPages(document)
  const marked = pages.length === 0
    ? ''
    : (zh ? `其中 ${pages.length} 页有标注，` : `${pages.length} pages marked, `)
  const kind = rendered
    ? (zh ? '【HTML 标注】' : '[HTML annotations]')
    : office
      ? (zh ? '【Office 标注】' : '[Office annotations]')
      : (zh ? '【附图标注】' : '[figure annotations]')
  const hash = zh
    ? `${rendered ? '文件' : '图'} sha256:${figure.sha256.slice(0, 12)}`
    : `sha256:${figure.sha256.slice(0, 12)}`
  const header = zh
    ? `${kind}${figure.path}（${scope === '' ? '' : `${scope}，`}${size}${marked}标注 ${marks.length} 处，${hash}）`
    : `${kind} ${figure.path} (${scope === '' ? '' : `${scope}, `}${size}${marked}${marks.length} marks, ${hash})`
  const paged = figure.pageCount !== undefined
  const files = [
    zh ? `标注文件：${paths.annotationPath}` : `annotation file: ${paths.annotationPath}`,
    ...(paths.reviewPath === null
      ? []
      : [paged
        ? (attached
          ? (zh ? `带批注 PDF：${paths.reviewPath}（已作为本条消息的附件发送）` : `annotated PDF: ${paths.reviewPath} (attached to this message)`)
          : (zh ? `带批注 PDF：${paths.reviewPath}（未随消息附上，请按此路径打开）` : `annotated PDF: ${paths.reviewPath} (not attached to this message; open it from this path)`))
        : (zh ? `标注图：${paths.reviewPath}` : `annotated image: ${paths.reviewPath}`)]),
  ]
  const summary = document.summary !== undefined && document.summary.trim() !== ''
    ? [zh ? `我的总体说明：${document.summary.trim()}` : `overall note: ${document.summary.trim()}`, '']
    : []
  const closing = rendered
    ? (zh
      ? '请按上述标注逐条修改这份 HTML 的生成源（不要改动渲染结果本身）。定位元素以 `anchor.selector` 为准，`points` 只是辅助：渲染宽度变化会让坐标漂移。未标注的部分保持不动，改完后逐条回应。'
      : 'Address each mark above in the HTML source that generates this document (not in the rendered result). Locate elements by `anchor.selector`; `points` only assists, because coordinates drift when the render width changes. Leave unmarked parts untouched and answer mark by mark.')
    : office
      ? (zh
        ? '请按上述标注逐条修改这份 Office 文档的源文件（带批注 PDF 是转换后的渲染副本，可能缺少字体或断行与原文档不一致，只用于定位核对）；未标注的部分保持不动，改完后逐条回应。'
        : 'Address each mark above in the source Office document (the annotated PDF is a converted rendering that may use substitute fonts or break lines differently, and is only for checking locations); leave unmarked parts untouched and answer mark by mark.')
      : paged
        ? (zh
          ? '请按上述标注逐条处理该 PDF（带批注 PDF 的每一页已带原生批注对象，可直接在阅读器里核对）；未标注的部分保持不动，改完后逐条回应。'
          : 'Address each mark above in the PDF (every page of the annotated PDF carries native annotation objects you can check in a reader); leave unmarked parts untouched and answer mark by mark.')
        : (zh
          ? '请按上述标注逐条修复该附图（改生成源，不要涂改导出的位图）；未标注的部分保持不动，改完后逐条回应。'
          : 'Fix the figure for each mark above (change the generating source, not the exported bitmap); leave unmarked parts untouched and answer mark by mark.')
  const blocks = describeMarks(document, locale, includeDiagnostics)
  const blockLines = blocks.length === 0 ? [] : [blocks.join('\n\n'), '']
  return [header, ...files, '', ...summary, ...blockLines, closing].join('\n')
}

/**
 * Encode one PNG blob as base64 for the prompt's image part.
 * @param blob - PNG bytes.
 * @returns base64 text.
 */
async function encodePng(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

/** What one attachment needs to travel, or to fail loudly in the reader's language. */
interface Attachment {
  /** The bytes the session receives. */
  readonly bytes: Uint8Array
  /** Media type the upload is declared with. */
  readonly mediaType: string
  /** File name the store keeps. */
  readonly name: string
  /** What a warning calls this attachment, in both languages. */
  readonly noun: { readonly zh: string; readonly en: string }
}

/** What one {@link attachFile} call acts through. */
interface AttachInput {
  /** The upload service, when the composition provides one. */
  readonly fileUpload: FileUploadLike | undefined
  /** The live session face, when one is bound. */
  readonly session: SessionFaceLike | undefined
  /** Session the file belongs to. */
  readonly sessionId: string
  /** Parts being built, appended to when the file was attached. */
  readonly content: unknown[]
  /** Warnings being collected. */
  readonly warnings: string[]
  /** Whether the reader's language is Chinese. */
  readonly zh: boolean
  /** The file itself. */
  readonly attachment: Attachment
}

/**
 * Attach one file to the message, unless this composition or session cannot take one.
 *
 * A subagent continuation refuses file parts outright, and a composition without
 * the upload service has nowhere to store the bytes; both are reported as a
 * warning and the message still goes out with its text.
 *
 * @param input - the upload seats, the parts being built, and the file.
 * @returns whether a file part now travels with the message.
 */
async function attachFile(input: AttachInput): Promise<boolean> {
  const { zh } = input
  const { noun } = input.attachment
  const fileUpload = input.fileUpload
  if (fileUpload === undefined) {
    input.warnings.push(zh
      ? `本次组合没有附件服务，${noun.zh}未随消息发送。`
      : `This composition has no upload service, so the ${noun.en} was not attached.`)
    return false
  }
  if (input.session?.address !== undefined) {
    input.warnings.push(zh
      ? `当前会话是子会话，不接受文件附件，${noun.zh}未随消息发送。`
      : `This session is a subagent continuation and takes no file attachments, so the ${noun.en} was not attached.`)
    return false
  }
  try {
    const uploaded = await fileUpload.upload(
      input.sessionId,
      new Blob([input.attachment.bytes], { type: input.attachment.mediaType }),
      input.attachment.name,
    )
    if (!uploaded.ok) throw new Error(uploaded.error.message ?? 'the upload was refused')
    // The prompt's file part carries the upload receipt, not the stored file:
    // the Host stages every receipt before the message is accepted, and refuses
    // the whole prompt (`session/attachment-invalid`) when a file part names
    // anything else. The attachment id stays in `receiptId`'s shadow on purpose.
    input.content.push({ type: 'file', receiptId: uploaded.value.receiptId })
    return true
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    input.warnings.push(zh
      ? `${noun.zh}未能随消息发送：${reason}`
      : `The ${noun.en} was not attached: ${reason}`)
    return false
  }
}

/**
 * Attach the annotated document to the message, unless this session cannot take one.
 * @param input - the delivery being composed.
 * @param session - the live session face, when one is bound.
 * @param content - parts being built, appended to when the file was attached.
 * @param warnings - warnings being collected.
 * @returns whether a file part now travels with the message.
 */
async function attachAnnotatedPdf(
  input: DeliveryInput,
  session: SessionFaceLike | undefined,
  content: unknown[],
  warnings: string[],
): Promise<boolean> {
  const bytes = input.annotatedPdf
  if (bytes === undefined) return false
  const name = input.paths.reviewPath === null
    ? `${baseNameOf(input.document.figure.path)}.annotated.pdf`
    : baseNameOf(input.paths.reviewPath)
  return await attachFile({
    fileUpload: input.fileUpload,
    session,
    sessionId: input.sessionId,
    content,
    warnings,
    zh: input.locale === 'zh',
    attachment: { bytes, mediaType: 'application/pdf', name, noun: { zh: '带批注 PDF', en: 'annotated PDF' } },
  })
}

/**
 * Hand one message to the session, whether it is live or has to be resumed.
 * @param sessions - the client sessions service.
 * @param sessionId - session the message belongs to.
 * @param session - the live session face, when one is bound.
 * @param content - the parts to send.
 * @param refusal - the message an answer without `ok` is reported with.
 * @throws {Error} when the session is unknown or refuses the prompt.
 */
async function promptSession(
  sessions: SessionsLike,
  sessionId: string,
  session: SessionFaceLike | undefined,
  content: readonly unknown[],
  refusal: string,
): Promise<void> {
  const result = session === undefined
    ? await sessions.using(sessionId, { source: 'dsh-annotator' }, async (reference) => {
      const binding = await reference.ready
      return await binding.session.prompt(content, 'queue')
    })
    : await session.prompt(content, 'queue')
  if (!result.ok) throw new Error(result.error?.message ?? refusal)
}

/**
 * Send one annotation into the session that owns the figure.
 * @param input - the document, its written files, and the pages rendered for it.
 * @returns what the delivery could not do, empty when it did everything.
 * @throws {Error} when the session is unknown or the Host refuses the prompt.
 */
export async function deliverAnnotation(input: DeliveryInput): Promise<readonly string[]> {
  const zh = input.locale === 'zh'
  const warnings: string[] = []
  const content: unknown[] = []
  const live = input.sessions.scope(input.sessionId)
  const session = live === undefined ? undefined : input.sessions.sessionOf(live)
  const attached = await attachAnnotatedPdf(input, session, content, warnings)
  const shown = input.pageImages.slice(0, MAX_PAGE_IMAGES)
  const paged = input.document.figure.pageCount !== undefined
  for (const entry of shown) {
    content.push({
      type: 'image',
      mediaType: 'image/png',
      data: await encodePng(entry.image),
      name: `${baseNameOf(input.document.figure.path)}${paged ? pageFileSuffix(entry.page) : ''}.annotated.png`,
    })
  }
  if (shown.length < input.pageImages.length) {
    const hidden = input.pageImages.length - shown.length
    warnings.push(zh ? `另有 ${hidden} 页标注未附图，请看带批注 PDF。` : `${hidden} more annotated pages are not attached as images; see the annotated PDF.`)
  }
  content.push({ type: 'text', text: buildAnnotationMessage(input.document, input.paths, input.locale, input.includeDiagnostics, attached) })
  await promptSession(input.sessions, input.sessionId, session, content, 'the session refused the annotation message')
  return warnings
}
