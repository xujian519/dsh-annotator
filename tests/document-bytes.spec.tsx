// @vitest-environment jsdom
/** One document's bytes on either host generation: native as delivered, or read from the Blob a newer DSH hands over. */
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BodyContent } from '../src/client/annotator-contract'
import { useDocumentBytes } from '../src/client/document-bytes'
// For its side effect: React only flushes a lazy boundary from act() when the
// environment says the test is an act environment, and that flag is global.
import './dom'

/** Render what the hook resolved, as text. */
function Probe(props: { readonly content: BodyContent | undefined }): ReactNode {
  const resolved = useDocumentBytes(props.content)
  return <span>{resolved === undefined ? 'none' : `${resolved.kind}:${Array.from(resolved.data).join(',')}`}</span>
}

let roots: Root[] = []

/** Render the probe once and return its host. */
function render(content: BodyContent | undefined): HTMLElement {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  act(() => {
    root.render(<Probe content={content} />)
  })
  return host
}

/** Let a Blob read, and the render it causes, finish. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) {
    await act(async () => {
      await new Promise(resolve => { setTimeout(resolve, 0) })
    })
  }
}

afterEach(() => {
  for (const root of roots) root.unmount()
  roots = []
  document.body.innerHTML = ''
})

describe('document bytes on either host generation', () => {
  it('passes native bytes through on the same render', () => {
    const data = new Uint8Array([1, 2, 3])
    const host = render({ kind: 'bytes', data })
    expect(host.textContent).toBe('bytes:1,2,3')
  })

  it('resolves nothing when the owner delivered none', () => {
    expect(render(undefined).textContent).toBe('none')
    // A `bytes` kind with no data is the same as none, and so is any other kind.
    expect(render({ kind: 'bytes' }).textContent).toBe('none')
    expect(render({ kind: 'text' }).textContent).toBe('none')
  })

  it('reads a Blob one render later, which is what DSH 0.4.1 delivers', async () => {
    const host = render({ kind: 'bytes', data: new Blob([new Uint8Array([7, 8])]) })
    expect(host.textContent).toBe('none')
    await settle()
    expect(host.textContent).toBe('bytes:7,8')
  })

  it('never shows the previous file while a new Blob is being read', async () => {
    const host = render({ kind: 'bytes', data: new Blob([new Uint8Array([1])]) })
    await settle()
    expect(host.textContent).toBe('bytes:1')
    act(() => {
      roots[0]?.render(<Probe content={{ kind: 'bytes', data: new Blob([new Uint8Array([2])]) }} />)
    })
    expect(host.textContent).toBe('none')
    await settle()
    expect(host.textContent).toBe('bytes:2')
  })

  it('leaves a Blob unreadable when its read fails, without an unhandled rejection', async () => {
    // A reader that fails without recording why, so the hook's own reason is exercised.
    vi.spyOn(FileReader.prototype, 'readAsArrayBuffer').mockImplementation(function (this: FileReader) {
      // The DOM types narrow the handler's event to the reader; the event itself carries nothing here.
      queueMicrotask(() => { this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>) })
    })
    const host = render({ kind: 'bytes', data: new Blob([new Uint8Array([9])]) })
    await settle()
    expect(host.textContent).toBe('none')
  })

  it('ignores a read that finishes after the body unmounted', async () => {
    const host = render({ kind: 'bytes', data: new Blob([new Uint8Array([3])]) })
    act(() => {
      roots[0]?.unmount()
    })
    roots = []
    await settle()
    expect(host.textContent).toBe('')
  })
})
