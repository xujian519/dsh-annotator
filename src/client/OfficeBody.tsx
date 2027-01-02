/**
 * The Office body: convert through the host's officeKit namespace, then hand the
 * converted PDF bytes to the same paged annotator PDF documents use.
 *
 * The source file stays the document being annotated: the sidecar, sha256 and
 * written review copy all name the original file, while the page geometry and
 * marks live in the converted PDF's page units.
 * @module dsh-annotator/client/OfficeBody
 */
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { isAbsoluteFilePath, parseFileAddress } from '../shared/address'
import type { RenderedFigureFacts } from '../shared/annotation'
import { resolveTranslate, type AnnotatorBodyProps, type BodyContent, type Translate } from './annotator-contract'
import type { DocumentSeat } from './document-seat'
import { LazyPdfBody } from './LazyPdfBody'
import { classifyOfficeFailure, type OfficeFailureKind, type OfficeRender, type OfficeRenderFailure } from './office-remote'

/** Copy key explaining each converter fault the host names a reason for. */
const FAILURE_COPY: Readonly<Record<Exclude<OfficeFailureKind, 'unavailable' | 'failed'>, string>> = {
  busy: 'officeBusy',
  timeout: 'officeTimeout',
  'too-large': 'officeTooLarge',
  invalid: 'officeInvalid',
  changed: 'officeChanged',
}

/** Seats the entry half injects into the Office body. */
export interface OfficeBodyInjected {
  /** Session this tab belongs to. */
  readonly sessionId: string
  /** Active locale id used by the fallback dictionary. */
  readonly localeId: string
  /** The annotator body handed to the PDF chunk for each page. */
  readonly AnnotatorBody: ComponentType<AnnotatorBodyProps>
  /** The entry half's read/save/deliver seat for the whole document. */
  readonly seat: DocumentSeat
  /** Conversion callback bound to the client composition's officeKit namespace. */
  readonly renderOffice: OfficeRender
}

/** Everything the Office body renders with. */
export interface OfficeBodyProps extends OfficeBodyInjected {
  /** Renderer-owned loading request delivered by the document owner. */
  readonly content?: BodyContent | undefined
  /** The tab's `dsh-resource://file/…` address. */
  readonly resourceAddress?: string | undefined
  /** Owner callback that registers the body's scrollport. */
  readonly scrollportRef?: ((element: HTMLElement | null) => void) | undefined
  /** Copy seat bound by the shell when the namespace is registered. */
  readonly t?: Translate | undefined
}

/** The renderer-owned content shape the owner sends to a `renderer` body. */
interface OfficeRequest {
  readonly kind: 'renderer'
  readonly revision: number
  readonly loaded: (version: string) => void
  readonly failed: () => void
  readonly reload: () => void
}

/** One conversion attempt, as the body renders it. */
type OfficeState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly unavailable: boolean; readonly detail: string }
  | { readonly kind: 'ready'; readonly data: Uint8Array<ArrayBuffer>; readonly rendered: RenderedFigureFacts }

/** Narrow the owner's loose content shape to the renderer request it really is. */
function officeRequest(content: BodyContent | undefined): OfficeRequest | undefined {
  return content?.kind === 'renderer' ? content as unknown as OfficeRequest : undefined
}

/** A short message for one failed conversion result the host gave no reason for. */
function failureDetail(error: OfficeRenderFailure): string {
  return error.message !== undefined && error.message !== '' ? error.message : error.code
}

/** The failure state one classified conversion result renders as. */
function failureState(error: OfficeRenderFailure, t: Translate): OfficeState {
  const kind = classifyOfficeFailure(error)
  if (kind === 'unavailable') return { kind: 'failed', unavailable: true, detail: '' }
  return { kind: 'failed', unavailable: false, detail: kind === 'failed' ? failureDetail(error) : t(FAILURE_COPY[kind]) }
}

/** Hex SHA-256 of the converted bytes, using the browser's WebCrypto digest. */
async function digestHex(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data)
  let hex = ''
  for (const byte of new Uint8Array(digest)) hex += byte.toString(16).padStart(2, '0')
  return hex
}

/**
 * Convert one Office document and render it with the shared paged annotator.
 * @param props - owner content and address, copy, and injected seats.
 * @returns the conversion state, retry view, or the paged annotator.
 */
export function OfficeAnnotatorBody(props: OfficeBodyProps): ReactNode {
  const t: Translate = (key, vars) => resolveTranslate(props, key, vars)
  const request = officeRequest(props.content)
  const revision = request?.revision
  const address = props.resourceAddress ?? ''
  const { renderOffice, sessionId } = props
  // Read at call time so a rebuilt seat does not restart the conversion effect.
  const seatRef = useRef(props.seat)
  seatRef.current = props.seat
  const [state, setState] = useState<OfficeState>({ kind: 'loading' })

  useEffect(() => {
    if (request === undefined) return
    const controller = new AbortController()
    let live = true
    setState({ kind: 'loading' })
    const parsed = parseFileAddress(address)
    const sourcePath = parsed?.path
    const remoteHost = parsed?.scope === 'session' && parsed.hostId !== undefined
    const scope = parsed?.scope === 'session' ? parsed.sessionId : sessionId
    if (sourcePath === undefined || remoteHost) {
      setState({ kind: 'failed', unavailable: true, detail: '' })
      request.failed()
      return () => { live = false; controller.abort() }
    }
    void (async () => {
      try {
        // officeKit renders only the absolute source path; a session-relative
        // address is resolved to that path by the Host's annotation route first.
        let path = sourcePath
        if (!isAbsoluteFilePath(path)) {
          const loaded = await seatRef.current.load(address, controller.signal)
          if (!live) return
          path = loaded.path
        }
        const result = await renderOffice(scope, path, controller.signal)
        if (!live) return
        if (!result.ok) {
          setState(failureState(result.error, t))
          request.failed()
          return
        }
        const raw = result.value.data
        const data = raw instanceof Blob ? new Uint8Array(await raw.arrayBuffer()) : new Uint8Array(raw)
        const sha256 = await digestHex(data)
        if (!live) return
        setState({
          kind: 'ready',
          data,
          rendered: {
            via: 'officeKit',
            generation: result.value.generation,
            sha256,
            missingFonts: [...result.value.missingFonts],
          },
        })
        request.loaded(result.value.version)
      } catch (error) {
        if (!live) return
        setState({
          kind: 'failed',
          unavailable: false,
          detail: error instanceof Error ? error.message : String(error),
        })
        request.failed()
      }
    })()
    return () => { live = false; controller.abort() }
  }, [address, renderOffice, revision, sessionId])

  if (request === undefined || state.kind === 'loading') {
    return <p className="da-hint">{t('officeLoading')}</p>
  }
  if (state.kind === 'failed') {
    return (
      <div className="da-office-failed">
        <p className="da-status" data-tone="error" role="alert">
          {state.unavailable ? t('officeUnavailable') : `${t('officeFailed')}${state.detail}`}
        </p>
        <button type="button" className="da-btn" onClick={() => { request.reload() }}>
          {t('officeRetry')}
        </button>
      </div>
    )
  }
  return (
    <LazyPdfBody
      AnnotatorBody={props.AnnotatorBody}
      seat={props.seat}
      content={{ kind: 'bytes', data: state.data }}
      resourceAddress={props.resourceAddress}
      scrollportRef={props.scrollportRef}
      rendered={state.rendered}
      missingFonts={state.rendered.missingFonts}
      t={t}
      localeId={props.localeId}
    />
  )
}
