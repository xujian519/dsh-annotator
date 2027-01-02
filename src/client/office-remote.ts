/**
 * Reading the shell's Office conversion namespace without making it a hard service.
 *
 * The namespace is registered by the host-side client assembly as a remote
 * namespace, under a name that changed between host generations: DSH Patent
 * 0.2.x registers `remote.officeKit`, DSH 0.4 registers `remote:officeKit`. It
 * may be absent from narrow compositions; the annotator keeps mounting and shows
 * a visible unavailable state instead of silently dropping the Office renderer.
 *
 * Both names are read as whole keys through `ctx.get`. Reading the namespace as
 * a property of the `remote` service (`ctx.get('remote').officeKit`) is gated by
 * Cordis: property access on a service proxy walks the caller's own fiber chain,
 * where a sibling plugin's provision is invisible unless it was injected, and
 * throws `cannot get property "remote.officeKit" without inject`. The whole-key
 * read goes through the reflect store instead, which answers with the value or
 * `undefined` and never throws.
 * @module dsh-annotator/client/office-remote
 */

/** Converted PDF bytes and the facts the host reports with them. */
export interface OfficeRenderedBytes {
  /** Complete converted PDF bytes: a `Blob` from current DSH clients, a byte array from 0.4.0 and earlier. */
  readonly data: Uint8Array<ArrayBuffer> | Blob
  /** Source workspace file version the conversion corresponds to. */
  readonly version: string
  /** Font families the converter could not load. */
  readonly missingFonts: readonly string[]
  /** Converter generation, changing when the renderer/font setup changes. */
  readonly generation: string
}

/** One declared failure from the conversion remote or this plugin's lookup. */
export interface OfficeRenderFailure {
  /** Machine-readable failure code. */
  readonly code: string
  /** Optional human-readable message. */
  readonly message?: string | undefined
  /** Optional structured details. */
  readonly details?: {
    readonly reason?: string | undefined
    readonly endpoint?: string | undefined
    readonly field?: string | undefined
  } | undefined
}

/** Result of asking the host to convert one Office document. */
export type OfficeRenderResult =
  | { readonly ok: true; readonly value: OfficeRenderedBytes }
  | { readonly ok: false; readonly error: OfficeRenderFailure }

/** Target execution host and absolute Office path accepted by current DSH. */
export interface OfficeLocation {
  /** Absolute path of the source document. */
  readonly path: string
  /** Non-local execution host identifier; omitted for the local filesystem. */
  readonly hostId?: string
}

/** The conversion namespace as this plugin calls it. */
export interface OfficeKitNamespace {
  /**
   * Convert one Office file to PDF.
   *
   * Current DSH takes an `OfficeLocation` object; DSH 0.4.0 and earlier take
   * the raw path string. Callers try the location object first.
   * @param sessionId - session scope authorizing the file.
   * @param location - target host and path of the source document, or the legacy raw path.
   * @param priority - foreground conversion for a visible tab.
   * @param signal - cancels the conversion.
   * @returns converted bytes or a declared failure.
   */
  render(
    sessionId: string,
    location: OfficeLocation | string,
    priority: 'foreground',
    signal?: AbortSignal,
  ): Promise<OfficeRenderResult>
}

/** What the client context needs for this lookup. */
export interface OfficeContext {
  /** Read one service by name. */
  get(name: string): unknown
}

/** Service lookup available inside an injected callback. */
export interface OfficeLookup {
  /** Read one service by name. */
  get(name: string): unknown
}

/** The names the conversion namespace is registered under, oldest host first. */
const OFFICE_KIT_KEYS: readonly string[] = ['remote:officeKit', 'remote.officeKit']

/** Find the conversion namespace under either host generation's name. */
function lookup(source: OfficeLookup): OfficeKitNamespace | undefined {
  for (const key of OFFICE_KIT_KEYS) {
    const found = source.get(key) as OfficeKitNamespace | undefined
    if (found !== undefined) return found
  }
  return undefined
}

/** What a failed conversion turned out to be, in terms the body can explain. */
export type OfficeFailureKind =
  | 'unavailable'
  | 'busy'
  | 'timeout'
  | 'too-large'
  | 'invalid'
  | 'changed'
  | 'failed'

/** `details.reason` values a `document-render/failed` answer carries, mapped to what they mean. */
const REASON_KINDS: Readonly<Record<string, OfficeFailureKind>> = {
  unavailable: 'unavailable',
  busy: 'busy',
  timeout: 'timeout',
  'input-too-large': 'too-large',
  'output-too-large': 'too-large',
  'invalid-document': 'invalid',
  'unsupported-format': 'invalid',
  'source-changed': 'changed',
}

/** Codes that mean the namespace itself cannot be reached right now. */
const UNAVAILABLE_CODES: ReadonlySet<string> = new Set(['unavailable', 'gateway/invocation-unavailable', 'gateway/service-unavailable'])

/**
 * Classify one failed conversion.
 *
 * The host wraps every converter fault as `document-render/failed` and names
 * the cause in `details.reason`; a missing converter, a full queue and a
 * timeout are all the same code, so the reason is what tells them apart.
 * @param error - the failure the remote or this plugin's lookup reported.
 * @returns the kind of failure, `failed` when the host gave nothing specific.
 */
export function classifyOfficeFailure(error: OfficeRenderFailure): OfficeFailureKind {
  if (UNAVAILABLE_CODES.has(error.code)) return 'unavailable'
  if (error.code === 'document-render/failed') {
    const reason = error.details?.reason
    if (reason !== undefined && reason in REASON_KINDS) return REASON_KINDS[reason] as OfficeFailureKind
  }
  return 'failed'
}

/** Convert one Office source through whatever namespace the composition provides. */
export type OfficeRender = (
  sessionId: string,
  path: string,
  signal?: AbortSignal,
) => Promise<OfficeRenderResult>

/**
 * Whether the host rejected our location object only because its older `render`
 * signature binds the second wire field to a raw path string.
 */
function rejectsLocationAsPath(error: OfficeRenderFailure): boolean {
  const details = error.details
  return error.code === 'gateway/input-invalid'
    && details !== undefined
    && details.endpoint === 'officeKit/render'
    && details.field === 'path'
}

/**
 * Create the conversion callback one Office body calls.
 *
 * The namespace is looked up when a document is opened, not when the plugin
 * mounts: the remote assembly may register it after this plugin, and a lookup
 * at call time needs no inject scope to see it.
 * @param ctx - client context carrying `get`.
 * @returns the conversion callback, reporting `unavailable` when no namespace exists.
 */
export function createOfficeRender(ctx: OfficeContext): OfficeRender {
  return async (sessionId, path, signal) => {
    const officeKit = lookup(ctx)
    if (officeKit === undefined) {
      return { ok: false, error: { code: 'unavailable', message: 'Office conversion is unavailable' } }
    }
    try {
      const result = await officeKit.render(sessionId, { path }, 'foreground', signal)
      if (result.ok || !rejectsLocationAsPath(result.error)) return result
      return await officeKit.render(sessionId, path, 'foreground', signal)
    } catch (error) {
      return { ok: false, error: { code: 'failed', message: error instanceof Error ? error.message : String(error) } }
    }
  }
}
