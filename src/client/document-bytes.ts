/**
 * One document's bytes, whatever the host generation handed them over as.
 *
 * DSH Patent 0.2 delivers a `bytes-complete` renderer native bytes; DSH 0.4.1
 * delivers a `Blob`. Both end up as the same `BytesContent` here, so no body
 * branches on the host — and a body handed a `Blob` it has not read yet sees
 * no bytes, never half of the previous document's.
 * @module dsh-annotator/client/document-bytes
 */
import { useEffect, useState } from 'react'
import type { BodyContent, BytesContent } from './annotator-contract'

/** A `Blob` the hook has read, kept with its source so a swapped file never shows stale bytes. */
interface Resolved {
  readonly source: Blob
  readonly bytes: Uint8Array<ArrayBuffer>
}

/**
 * Read a `Blob` through `FileReader`, the one byte reader every DOM offers.
 * @param blob - the bytes as delivered.
 * @returns the bytes, or a rejection carrying the reader's error.
 */
function readBlob(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => { resolve(new Uint8Array(reader.result as ArrayBuffer)) }
    reader.onerror = () => { reject(reader.error ?? new Error('the document bytes could not be read')) }
    reader.readAsArrayBuffer(blob)
  })
}

/**
 * Resolve the owner's content to native bytes.
 *
 * Native bytes pass through on the same render, so a host that delivers them
 * costs nothing; a `Blob` resolves one read later, and until then there are no bytes.
 *
 * @param content - what the document owner delivered, when it delivered any.
 * @returns the content as native bytes, or `undefined` while nothing is readable.
 */
export function useDocumentBytes(content: BodyContent | undefined): BytesContent | undefined {
  const data = content?.kind === 'bytes' ? content.data : undefined
  const blob = data instanceof Blob ? data : undefined
  // `isView` rather than `instanceof`: bytes the shell hands over are the same
  // array whatever realm created them, which an `instanceof` across realms denies.
  const native = data !== undefined && ArrayBuffer.isView(data) ? data as Uint8Array<ArrayBuffer> : undefined
  const [resolved, setResolved] = useState<Resolved | undefined>(undefined)
  useEffect(() => {
    if (blob === undefined) return
    let live = true
    void readBlob(blob).then(
      (bytes) => {
        if (live) setResolved({ source: blob, bytes })
      },
      // A read that fails leaves the document unread, which the body already shows.
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [blob])
  if (blob === undefined) return native === undefined ? undefined : { kind: 'bytes', data: native }
  // Only bytes read from this very Blob count: a new file arriving must not
  // briefly show the previous one's.
  const read = resolved?.source === blob ? resolved : undefined
  return read === undefined ? undefined : { kind: 'bytes', data: read.bytes }
}
