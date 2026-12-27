/**
 * `dsh-resource://file/…` address grammar, as this plugin consumes it.
 *
 * The grammar matches the Host's:
 *
 * - `session/<sessionId>/<path>[?host=<hostId>]` names a file in a Session's
 *   workspace; the path may be relative or absolute, and `?host=` selects a
 *   non-local execution host (omitted for the local filesystem).
 * - `absolute/<path>` names a file by its absolute path with the leading `/`
 *   dropped (`absolute/tmp/a.png` is `/tmp/a.png`; `absolute/C:/x` is `C:/x`; a
 *   UNC path keeps an empty first segment, `absolute//server/share/x`).
 *
 * Query parameters and fragments after the path are not part of it. Every id
 * and path segment is percent-decoded; a malformed escape rejects the address.
 * @module dsh-annotator/shared/address
 */

/** One parsed file address. */
export type FileAddress =
  | {
    /** Session scope of the address. */
    readonly scope: 'session'
    /** The Session whose workspace resolves the path. */
    readonly sessionId: string
    /** Path as carried by the address: relative, or absolute with a leading `/`. */
    readonly path: string
    /** Non-local execution host identifier; absent for the local filesystem. */
    readonly hostId?: string
  }
  | {
    /** Session-less absolute scope. */
    readonly scope: 'absolute'
    /** Absolute path: `/a/b` on POSIX, `C:/a/b` for a drive, `//server/share/a` for UNC. */
    readonly path: string
  }

/** Documented prefix of every file address. */
const PREFIX = 'dsh-resource://file/'

/**
 * Whether a decoded first segment is a Windows drive (`C:`).
 * @param segment - decoded path segment.
 * @returns true for a single ASCII letter followed by a colon.
 */
function isDriveSegment(segment: string): boolean {
  return /^[A-Za-z]:$/u.test(segment)
}

/**
 * Read the `host` query parameter when present before any `#` fragment.
 * @param address - the complete address.
 * @param suffixStart - index of the first `?` or `#`, or -1 when absent.
 * @returns the decoded non-empty host id, or undefined.
 */
function parseHostQuery(address: string, suffixStart: number): string | undefined {
  if (suffixStart === -1 || address[suffixStart] !== '?') return undefined
  const hash = address.indexOf('#', suffixStart + 1)
  const query = address.slice(suffixStart + 1, hash === -1 ? undefined : hash)
  for (const part of query.split('&')) {
    if (!part.startsWith('host=')) continue
    const decoded = decodeURIComponent(part.slice('host='.length))
    return decoded.length > 0 ? decoded : undefined
  }
  return undefined
}

/**
 * Parse a `dsh-resource://file/…` address.
 * @param address - the address string taken from a preview tab.
 * @returns the parsed address, or undefined when the string is not a valid file address.
 */
export function parseFileAddress(address: string): FileAddress | undefined {
  try {
    if (!address.startsWith(PREFIX)) return undefined
    const end = address.search(/[?#]/u)
    const [scope, ...rest] = address.slice(PREFIX.length, end === -1 ? undefined : end).split('/')
    if (scope === 'session') {
      const [id, ...segments] = rest
      if (id === undefined || id === '' || segments.length === 0) return undefined
      const hostId = parseHostQuery(address, end)
      const path = segments.map(segment => decodeURIComponent(segment)).join('/')
      return {
        scope,
        sessionId: decodeURIComponent(id),
        path,
        ...(hostId === undefined ? {} : { hostId }),
      }
    }
    if (scope === 'absolute') {
      const unc = rest[0] === '' && rest.length > 1
      const decoded = (unc ? rest.slice(1) : rest).map(segment => decodeURIComponent(segment))
      const [first] = decoded
      if (first === undefined || first === '') return undefined
      if (unc) return { scope, path: `//${decoded.join('/')}` }
      return { scope, path: isDriveSegment(first) ? decoded.join('/') : `/${decoded.join('/')}` }
    }
    return undefined
  } catch {
    // `decodeURIComponent` throws URIError on a malformed escape.
    return undefined
  }
}

/**
 * Whether a path is absolute on a POSIX or Windows filesystem.
 * @param path - path text, possibly percent-decoded from an address.
 * @returns true for a leading slash, a drive letter, or a UNC prefix.
 */
export function isAbsoluteFilePath(path: string): boolean {
  return /^(?:\/|\\\\|[A-Za-z]:[/\\])/u.test(path)
}

/**
 * The last segment of a path, whatever separators it uses.
 * @param path - a POSIX- or Windows-separated path.
 * @returns the path's file name.
 */
export function baseNameOf(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
}
