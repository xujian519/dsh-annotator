/**
 * The PDF renderer, mounted only once a PDF body is.
 *
 * The browser fetches `client.pdf.js` on demand, so PDF.js and the data it
 * reads never load for a session that never opens a PDF. The chunk is not
 * fetched through `react.lazy`, though: a Suspense boundary commits its
 * fallback at once, and the shell's React holds the reveal of a boundary that
 * already showed one until 300 ms after that commit (its fallback throttle).
 * Measured on both host generations, the chunk was ready about 110 ms after
 * the fallback appeared and the body still came up about 190 ms later, with
 * the main thread idle in between. One `loading` state does the same job with
 * no fallback commit, and a chunk that fails to arrive is a visible, retryable
 * state instead of an error thrown at the shell.
 * @module dsh-annotator/client/LazyPdfBody
 */
import { useEffect, useState, type ReactNode } from 'react'
import { resolveTranslate, type BodyContent, type Translate } from './annotator-contract'
import { useDocumentBytes } from './document-bytes'
import type { PdfBodyProps } from './pdf/PdfBody'

/** The chunk's module, named as a type only: its one import is dynamic. */
type PdfChunk = typeof import('./pdf/pdf')

/** Where the chunk stands for this mount. */
type ChunkState =
  | { readonly status: 'loading' }
  | { readonly status: 'failed' }
  | { readonly status: 'loaded'; readonly PdfBody: PdfChunk['PdfBody'] }

/** What the slot hands this body: the chunk's props before its copy is resolved. */
export type LazyPdfBodyProps = Omit<PdfBodyProps, 't' | 'content'> & {
  /** The owner's content, native bytes or the Blob a newer host delivers. */
  readonly content?: BodyContent | undefined
  /** Locale seat bound by the shell, when it binds one. */
  readonly t?: Translate | undefined
  /** Injected locale id used by the local fallback dictionary. */
  readonly localeId?: string | undefined
}

/**
 * Show the renderer once the chunk arrives.
 * @param props - the document's props plus the seats the entry half injects.
 * @returns the loading copy, a retry, or the chunk's renderer.
 */
export function LazyPdfBody(props: LazyPdfBodyProps): ReactNode {
  // Copy is resolved here: the chunk carries no dictionary, so nothing it needs
  // is shared with this bundle.
  const t: Translate = (key, vars) => resolveTranslate(props, key, vars)
  // The chunk only ever sees native bytes: the host's Blob, if it delivered
  // one, is read here, on this side of the split.
  const content = useDocumentBytes(props.content)
  const [state, setState] = useState<ChunkState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    // The only place the chunk is imported, and only ever dynamically: the build
    // turns this into `require.async` and fails if anything else reaches the chunk.
    void import('./pdf/pdf').then(
      chunk => { if (live) setState({ status: 'loaded', PdfBody: chunk.PdfBody }) },
      () => { if (live) setState({ status: 'failed' }) },
    )
    return () => { live = false }
  }, [attempt])
  if (state.status === 'loading') return <p className="da-hint">{t('pdfRendering')}</p>
  if (state.status === 'failed') {
    return (
      <div className="da-chunk-failed">
        <p className="da-status" data-tone="error" role="alert">{t('pdfRendererFailed')}</p>
        <button
          type="button"
          className="da-btn"
          onClick={() => {
            setState({ status: 'loading' })
            setAttempt(count => count + 1)
          }}
        >
          {t('pdfRendererRetry')}
        </button>
      </div>
    )
  }
  const Renderer = state.PdfBody
  return <Renderer {...props} content={content} t={t} />
}
