/**
 * Reading the shell's Office conversion namespace without making it a hard service.
 *
 * The namespace is registered by the host-side client assembly as `remote:officeKit`.
 * It may be absent from narrow compositions; the annotator keeps mounting and shows
 * a visible unavailable state instead of silently dropping the Office renderer.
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
  /** Start a callback once the named services are available. */
  inject(deps: readonly string[], callback: (scope: OfficeLookup) => void): unknown
}

/** Service lookup available inside an injected callback. */
export interface OfficeLookup {
  /** Read one service by name. */
  get(name: string): unknown
}

/** Convert one Office source through whatever namespace the composition provides. */
export type OfficeRender = (
  sessionId: string,
  path: string,
  signal?: AbortSignal,
) => Promise<OfficeRenderResult>

/** Find the conversion namespace directly or under the `remote` service. */
function lookup(source: OfficeLookup): OfficeKitNamespace | undefined {
  const direct = source.get('remote:officeKit') as OfficeKitNamespace | undefined
  if (direct !== undefined) return direct
  const remote = source.get('remote') as { readonly officeKit?: OfficeKitNamespace } | undefined
  return remote?.officeKit
}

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
 * @param ctx - client context carrying `get` and `inject`.
 * @returns the conversion callback, reporting `unavailable` when no namespace exists.
 */
export function createOfficeRender(ctx: OfficeContext): OfficeRender {
  let officeKit = lookup(ctx)
  ctx.inject(['remote', 'remote:officeKit'], (scope) => {
    officeKit = lookup(scope) ?? officeKit
  })
  return async (sessionId, path, signal) => {
    officeKit ??= lookup(ctx)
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
