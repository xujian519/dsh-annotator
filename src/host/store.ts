/**
 * Reading and writing one figure's annotation sidecar.
 *
 * The marks file is JSON owned by this plugin; the review artifact is the same
 * marks applied to the figure (a PNG for a single-surface figure, a copy of the
 * document carrying native PDF annotations for one that has pages). Both are
 * written through a temporary file and a rename, so a reader never observes a
 * half-written document.
 * @module dsh-annotator/host/store
 */
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import {
  ANCHOR_KINDS,
  ANNOTATION_VERSION,
  ANNOTATION_VERSION_V2,
  ARROW_BENDS,
  MARK_INTENTS,
  MARK_STATUSES,
  MARK_WIDTHS,
  isMarkColor,
  type AnchorDiagnostics,
  type AnchorKind,
  type AnnotationDocument,
  type AnnotationMark,
  type ArrowBend,
  type FigureBox,
  type FigurePoint,
  type MarkAnchor,
  type MarkIntent,
  type MarkKind,
  type MarkStatus,
  type MarkWidth,
  type RenderedFigureFacts,
} from '../shared/annotation'
import {
  annotationCandidates,
  annotationTargetsFigure,
  figureMediaType,
  legacyPagePattern,
  reviewFileExtension,
  sidecarPaths,
  type SidecarPaths,
} from './sidecar'

/** Maximum accepted sidecar size; a document larger than this is not one we wrote. */
const MAX_ANNOTATION_BYTES = 4 * 1024 * 1024

/** Maximum accepted flattened review artifact. */
export const MAX_REVIEW_BYTES = 24 * 1024 * 1024

/** Longest element selector one anchor may carry. */
const MAX_SELECTOR_CHARS = 400

/** Longest quoted text one anchor may carry. */
export const MAX_QUOTE_CHARS = 400

/** Most per-line quote boxes one anchor may carry. */
export const MAX_QUOTE_RECTS = 16

/** Most missing font names one rendered-figure record keeps. */
export const MAX_MISSING_FONTS = 32

/** Most entries one diagnostics list may carry. */
export const MAX_DIAGNOSTIC_ITEMS = 16

/** Longest single diagnostic entry, in characters. */
export const MAX_DIAGNOSTIC_CHARS = 120

/** Kinds a mark may declare. */
const MARK_KINDS: readonly MarkKind[] = ['arrow', 'rect', 'ellipse', 'pen', 'text', 'highlight', 'mask']

/** Rename failures Windows reports while another process briefly holds the target open. */
const WINDOWS_TRANSIENT_RENAME_ERRORS: ReadonlySet<string> = new Set(['EACCES', 'EBUSY', 'EPERM'])
const RENAME_RETRY_INITIAL_MS = 20
const RENAME_RETRY_MAX_MS = 200
const RENAME_RETRY_LIMIT = 8

/**
 * Content hash of one file, read in chunks: a long PDF or Office document never
 * has to sit whole in memory just to be fingerprinted.
 * @param path - the figure to hash.
 * @returns the lowercase hex SHA-256 of the file's bytes.
 */
export async function fileDigest(path: string): Promise<string> {
  const hash = createHash('sha256')
  const chunks: AsyncIterable<Buffer> = createReadStream(path)
  for await (const chunk of chunks) hash.update(chunk)
  return hash.digest('hex')
}

/** Whether the platform reported a rename another process is only holding up for a moment. */
function isTransientWindowsRenameError(error: unknown): boolean {
  if (process.platform !== 'win32') return false
  const code = (error as NodeJS.ErrnoException).code
  return code !== undefined && WINDOWS_TRANSIENT_RENAME_ERRORS.has(code)
}

/**
 * Rename the sibling over the target, retrying only the failures Windows reports while a
 * scanner or indexer briefly holds the target: the delay doubles from {@link RENAME_RETRY_INITIAL_MS}
 * to {@link RENAME_RETRY_MAX_MS}, for at most {@link RENAME_RETRY_LIMIT} retries.
 * @param temporary - the written and flushed sibling.
 * @param target - the sidecar path.
 * @throws the failure of the last rename attempt.
 */
async function renameWithRetry(temporary: string, target: string): Promise<void> {
  let delay = RENAME_RETRY_INITIAL_MS
  let attempt = 0
  let failure = await attemptRename(temporary, target)
  while (failure !== undefined && isTransientWindowsRenameError(failure) && attempt < RENAME_RETRY_LIMIT) {
    await wait(delay)
    delay = Math.min(delay * 2, RENAME_RETRY_MAX_MS)
    attempt += 1
    failure = await attemptRename(temporary, target)
  }
  if (failure !== undefined) throw failure
}

/** Rename once, answering the failure instead of throwing it, so the retry loop can look at it. */
async function attemptRename(temporary: string, target: string): Promise<unknown> {
  try {
    await rename(temporary, target)
    return undefined
  } catch (error) {
    return error
  }
}

/**
 * Replace `target` with `content` so a reader sees either the old bytes or the new ones, never half.
 *
 * The content goes to a random-suffix sibling opened with exclusive create, so two writers of one
 * figure never share a temporary file and a symlink planted at the temp path is refused; the file is
 * flushed to disk before the rename publishes it, so a crash leaves no truncated sidecar. Windows
 * renames fail transiently while a scanner or indexer holds the target, so those are retried for a
 * bounded time. On any other failure the sibling is removed and the failure is the one reported.
 * @param target - the sidecar path `sidecarPaths` derived.
 * @param content - the complete next content.
 */
async function replaceFile(target: string, content: string | Uint8Array): Promise<void> {
  const temporary = `${target}.${randomBytes(6).toString('hex')}.tmp`
  try {
    const handle = await open(temporary, 'wx')
    try {
      await handle.writeFile(content)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await renameWithRetry(temporary, target)
  } catch (error) {
    // The write failure is the one reported; a failed cleanup must not replace it.
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

/**
 * Whether a value is a finite figure coordinate pair.
 * @param value - candidate value from the wire.
 * @returns true when the value is a two-number tuple.
 */
function isPoint(value: unknown): value is FigurePoint {
  return Array.isArray(value)
    && value.length === 2
    && value.every(entry => typeof entry === 'number' && Number.isFinite(entry))
}

/**
 * Whether a value is a finite figure rectangle.
 * @param value - candidate value from the wire.
 * @returns true when the value is a four-number tuple.
 */
function isBox(value: unknown): value is FigureBox {
  return Array.isArray(value)
    && value.length === 4
    && value.every(entry => typeof entry === 'number' && Number.isFinite(entry))
}

/**
 * Validate one diagnostics string list from the wire.
 * @param value - candidate list.
 * @param field - diagnostics field name, for error messages.
 * @returns the capped list; throws when malformed.
 */
function readDiagnosticList(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_DIAGNOSTIC_ITEMS || !value.every(entry => typeof entry === 'string')) {
    throw new Error(`annotation mark anchor diagnostics ${field} must be an array of at most ${MAX_DIAGNOSTIC_ITEMS} strings`)
  }
  return value.map(entry => (entry as string).slice(0, MAX_DIAGNOSTIC_CHARS))
}

/**
 * Validate one anchor's optional diagnostics from the wire.
 * @param value - candidate diagnostics.
 * @returns the capped diagnostics, or undefined when absent; throws when malformed.
 */
function readDiagnostics(value: unknown): AnchorDiagnostics | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('annotation mark anchor diagnostics must be an object')
  }
  const raw = value as Record<string, unknown>
  return {
    classes: readDiagnosticList(raw['classes'], 'classes'),
    styles: readDiagnosticList(raw['styles'], 'styles'),
    hierarchy: readDiagnosticList(raw['hierarchy'], 'hierarchy'),
  }
}

/**
 * Validate one anchor from the wire.
 * @param value - candidate anchor.
 * @returns the anchor, or undefined when absent; throws when malformed.
 */
function readAnchor(value: unknown): MarkAnchor | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'object') throw new Error('annotation mark anchor must be an object')
  const raw = value as Record<string, unknown>
  if (typeof raw['tag'] !== 'string') throw new Error('annotation mark anchor needs a tag')
  if (!isBox(raw['bbox'])) throw new Error('annotation mark anchor needs a four-number bbox')
  const kind = raw['kind']
  if (kind !== undefined && (typeof kind !== 'string' || !(ANCHOR_KINDS as readonly string[]).includes(kind))) {
    throw new Error(`annotation mark anchor has unknown kind ${JSON.stringify(kind)}`)
  }
  const quote = raw['quote']
  if (quote !== undefined && typeof quote !== 'string') {
    throw new Error('annotation mark anchor quote must be a string')
  }
  const rawRects = raw['rects']
  let rects: FigureBox[] | undefined
  if (rawRects !== undefined) {
    if (!Array.isArray(rawRects) || rawRects.length === 0 || rawRects.length > MAX_QUOTE_RECTS || !rawRects.every(isBox)) {
      throw new Error(`annotation mark anchor rects must be one to ${MAX_QUOTE_RECTS} four-number boxes`)
    }
    rects = rawRects
  }
  const diagnostics = readDiagnostics(raw['diagnostics'])
  const anchor: MarkAnchor = {
    tag: raw['tag'],
    bbox: raw['bbox'],
    ...(kind === undefined ? {} : { kind: kind as AnchorKind }),
    ...(typeof raw['id'] === 'string' ? { id: raw['id'] } : {}),
    ...(typeof raw['title'] === 'string' ? { title: raw['title'] } : {}),
    ...(typeof raw['text'] === 'string' ? { text: raw['text'] } : {}),
    // A selector is a path into a document the browser read, so it is capped like
    // every other field the browser sends: an anchor beyond this is not one this
    // plugin wrote.
    ...(typeof raw['selector'] === 'string' ? { selector: raw['selector'].slice(0, MAX_SELECTOR_CHARS) } : {}),
    ...(quote === undefined ? {} : { quote: quote.slice(0, MAX_QUOTE_CHARS) }),
    ...(rects === undefined ? {} : { rects }),
    ...(diagnostics === undefined ? {} : { diagnostics }),
  }
  return anchor
}

/**
 * Read one optional positive integer field from the wire.
 * @param raw - the object as it arrived.
 * @param field - field name, used in the failure message.
 * @returns the number, or undefined when the field is absent.
 * @throws {Error} when the field is present but is not a positive integer.
 */
function readPositiveInteger(raw: Record<string, unknown>, field: string): number | undefined {
  const value = raw[field]
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error(`annotation ${field} must be a positive integer`)
  }
  return value
}

/**
 * Validate one mark from the wire.
 *
 * A mark names the page it was drawn on exactly when its figure is a paged
 * document: on a single-surface figure a page number would be a coordinate space
 * that does not exist, so it is refused rather than ignored.
 *
 * @param value - candidate mark.
 * @param index - position used in the failure message.
 * @param figure - the validated figure the mark belongs to.
 * @returns the validated mark.
 * @throws {Error} when a required field is missing or mistyped.
 */
function readMark(value: unknown, index: number, figure: { readonly width?: number; readonly pageCount?: number }): AnnotationMark {
  if (typeof value !== 'object' || value === null) throw new Error(`annotation mark ${index} must be an object`)
  const raw = value as Record<string, unknown>
  const kind = raw['kind']
  if (typeof kind !== 'string' || !(MARK_KINDS as readonly string[]).includes(kind)) {
    throw new Error(`annotation mark ${index} has unknown kind ${JSON.stringify(kind)}`)
  }
  if (typeof raw['id'] !== 'string' || raw['id'] === '') throw new Error(`annotation mark ${index} needs an id`)
  if (typeof raw['color'] !== 'string') throw new Error(`annotation mark ${index} needs a color`)
  if (!isMarkColor(raw['color'])) throw new Error(`annotation mark ${index} color must be a hex color`)
  const points = raw['points']
  if (!Array.isArray(points) || points.length === 0 || !points.every(isPoint)) {
    throw new Error(`annotation mark ${index} needs at least one coordinate pair`)
  }
  const page = readPositiveInteger(raw, 'page')
  if (page !== undefined && figure.width !== undefined) {
    throw new Error(`annotation mark ${index} names a page, but its figure is one surface`)
  }
  if (page !== undefined && figure.pageCount !== undefined && page > figure.pageCount) {
    throw new Error(`annotation mark ${index} is on page ${page} of a ${figure.pageCount}-page document`)
  }
  const anchor = readAnchor(raw['anchor'])
  const no = readPositiveInteger(raw, 'no')
  const intent = raw['intent']
  if (intent !== undefined && (typeof intent !== 'string' || !(MARK_INTENTS as readonly string[]).includes(intent))) {
    throw new Error(`annotation mark ${index} has unknown intent ${JSON.stringify(intent)}`)
  }
  const status = raw['status']
  if (status !== undefined && (typeof status !== 'string' || !(MARK_STATUSES as readonly string[]).includes(status))) {
    throw new Error(`annotation mark ${index} has unknown status ${JSON.stringify(status)}`)
  }
  const sentAt = raw['sentAt']
  if (sentAt !== undefined && typeof sentAt !== 'string') {
    throw new Error(`annotation mark ${index} sentAt must be a string`)
  }
  const w = raw['w']
  if (w !== undefined && (typeof w !== 'string' || !(MARK_WIDTHS as readonly string[]).includes(w))) {
    throw new Error(`annotation mark ${index} has unknown width ${JSON.stringify(w)}`)
  }
  const bend = raw['bend']
  if (bend !== undefined) {
    if (typeof bend !== 'string' || !(ARROW_BENDS as readonly string[]).includes(bend)) {
      throw new Error(`annotation mark ${index} has unknown bend ${JSON.stringify(bend)}`)
    }
    if (kind !== 'arrow' || points.length !== 3) {
      throw new Error(`annotation mark ${index} bend requires an arrow with three points`)
    }
  }
  const auto = raw['auto']
  if (auto !== undefined && typeof auto !== 'boolean') {
    throw new Error(`annotation mark ${index} auto must be a boolean`)
  }
  return {
    id: raw['id'],
    kind: kind as MarkKind,
    color: raw['color'],
    points,
    ...(typeof raw['text'] === 'string' ? { text: raw['text'] } : {}),
    ...(page === undefined ? {} : { page }),
    ...(anchor === undefined ? {} : { anchor }),
    ...(no === undefined ? {} : { no }),
    ...(intent === undefined ? {} : { intent: intent as MarkIntent }),
    ...(status === undefined ? {} : { status: status as MarkStatus }),
    ...(sentAt === undefined ? {} : { sentAt }),
    ...(w === undefined ? {} : { w: w as MarkWidth }),
    ...(bend === undefined ? {} : { bend: bend as ArrowBend }),
    ...(auto === undefined ? {} : { auto }),
  }
}

/**
 * Validate the optional converter facts an Office annotation carries.
 * @param value - candidate rendered facts.
 * @returns the facts, or undefined when absent; throws when malformed.
 */
function readRendered(value: unknown): RenderedFigureFacts | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'object' || value === null) {
    throw new Error('annotation figure rendered must be an object')
  }
  const raw = value as Record<string, unknown>
  if (raw['via'] !== 'officeKit') {
    throw new Error(`annotation figure rendered has unknown converter ${JSON.stringify(raw['via'])}`)
  }
  if (typeof raw['generation'] !== 'string' || raw['generation'] === '') {
    throw new Error('annotation figure rendered needs a generation')
  }
  if (typeof raw['sha256'] !== 'string' || raw['sha256'] === '') {
    throw new Error('annotation figure rendered needs a sha256')
  }
  const fonts = raw['missingFonts']
  if (!Array.isArray(fonts) || !fonts.every(font => typeof font === 'string')) {
    throw new Error('annotation figure rendered missingFonts must be a string array')
  }
  return {
    via: 'officeKit',
    generation: raw['generation'],
    sha256: raw['sha256'],
    missingFonts: (fonts as string[]).slice(0, MAX_MISSING_FONTS),
  }
}

/**
 * Validate a whole annotation document from the wire.
 * @param value - parsed request body.
 * @returns the validated document.
 * @throws {Error} when the body is not a document this plugin wrote.
 */
export function readAnnotationDocument(value: unknown): AnnotationDocument {
  if (typeof value !== 'object' || value === null) throw new Error('annotation document must be an object')
  const raw = value as Record<string, unknown>
  if (raw['version'] !== ANNOTATION_VERSION) {
    throw new Error(`annotation document version ${JSON.stringify(raw['version'])} is not ${ANNOTATION_VERSION}`)
  }
  const figure = raw['figure']
  if (typeof figure !== 'object' || figure === null) throw new Error('annotation document needs a figure')
  const figureRaw = figure as Record<string, unknown>
  for (const field of ['address', 'path', 'mediaType', 'sha256'] as const) {
    if (typeof figureRaw[field] !== 'string' || figureRaw[field] === '') {
      throw new Error(`annotation figure needs ${field}`)
    }
  }
  const width = readSize(figureRaw, 'width')
  const height = readSize(figureRaw, 'height')
  if ((width === undefined) !== (height === undefined)) {
    throw new Error('annotation figure needs both its width and its height, or neither')
  }
  const pageCount = readPositiveInteger(figureRaw, 'pageCount')
  const rendered = readRendered(figureRaw['rendered'])
  if (pageCount !== undefined && width !== undefined) {
    // A document with pages has no single size, and a single surface has no pages:
    // a document carrying both would leave a reader guessing which one the mark
    // coordinates are measured in.
    throw new Error('annotation figure is a paged document, so it cannot carry width and height')
  }
  const marks = raw['marks']
  if (!Array.isArray(marks)) throw new Error('annotation document needs a marks array')
  const updatedAt = typeof raw['updatedAt'] === 'string' ? raw['updatedAt'] : new Date().toISOString()
  return {
    version: ANNOTATION_VERSION,
    figure: {
      address: figureRaw['address'] as string,
      path: figureRaw['path'] as string,
      mediaType: figureRaw['mediaType'] as string,
      sha256: figureRaw['sha256'] as string,
      ...(width !== undefined && height !== undefined ? { width, height } : {}),
      ...(pageCount === undefined ? {} : { pageCount }),
      ...(rendered === undefined ? {} : { rendered }),
    },
    createdAt: typeof raw['createdAt'] === 'string' ? raw['createdAt'] : updatedAt,
    updatedAt,
    marks: marks.map((mark, index) => readMark(mark, index, { ...(width === undefined ? {} : { width }), ...(pageCount === undefined ? {} : { pageCount }) })),
    ...(typeof raw['summary'] === 'string' && raw['summary'] !== '' ? { summary: raw['summary'] } : {}),
  }
}

/**
 * Read one optional positive size from the wire.
 * @param raw - the figure object as it arrived.
 * @param field - field name, used in the failure message.
 * @returns the size, or undefined when the field is absent.
 * @throws {Error} when the field is present but is not a positive number.
 */
function readSize(raw: Record<string, unknown>, field: 'width' | 'height'): number | undefined {
  const value = raw[field]
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`annotation figure ${field} must be a positive number`)
  }
  return value
}

/**
 * Read one figure's saved annotation.
 *
 * The current sidecar name is tried first, then the legacy base-name one, and a
 * document that names a different figure is skipped — two figures in one directory
 * that share a base name would otherwise read each other's marks.
 *
 * @param figurePath - absolute path of the figure.
 * @returns the document, or null when none was stored or it is unreadable.
 */
export async function readAnnotation(figurePath: string): Promise<AnnotationDocument | null> {
  for (const candidate of annotationCandidates(figurePath)) {
    const document = await readSidecar(candidate)
    if (document !== null && annotationTargetsFigure(document, figurePath)) return document
  }
  if (figureMediaType(figurePath) !== 'application/pdf') return null
  return await readLegacyPages(figurePath)
}

/**
 * Restate the per-page sidecars an earlier version wrote as one document.
 *
 * That version annotated one page at a time and stored each page as its own file,
 * so a figure annotated then has no whole-figure sidecar. Reading them merged
 * keeps those marks visible; the files are left untouched, and the next save
 * writes the unified name.
 *
 * The page count is the highest page found, since the per-page files do not
 * record it — the browser half replaces it with the document's real count the next
 * time it saves.
 *
 * @param figurePath - absolute path of the figure.
 * @returns the merged document, or null when no readable page file exists.
 */
async function readLegacyPages(figurePath: string): Promise<AnnotationDocument | null> {
  const directory = dirname(figurePath)
  const pattern = legacyPagePattern(figurePath)
  let entries: string[]
  try {
    entries = await readdir(directory)
  } catch {
    return null
  }
  const pages = entries
    .map(name => ({ name, page: Number(pattern.exec(name)?.[1]) }))
    .filter(entry => Number.isInteger(entry.page) && entry.page > 0)
    .sort((left, right) => left.page - right.page)
  const read: { readonly page: number; readonly document: AnnotationDocument }[] = []
  for (const entry of pages) {
    const document = await readSidecar(join(directory, entry.name))
    if (document !== null && annotationTargetsFigure(document, figurePath)) read.push({ page: entry.page, document })
  }
  const first = read[0]
  if (first === undefined) return null
  let summary: string | undefined
  for (const entry of read) {
    if (entry.document.summary !== undefined) summary = entry.document.summary
  }
  return {
    version: ANNOTATION_VERSION,
    figure: {
      address: first.document.figure.address,
      path: first.document.figure.path,
      mediaType: first.document.figure.mediaType,
      sha256: first.document.figure.sha256,
      pageCount: read.reduce((highest, entry) => Math.max(highest, entry.page), first.page),
    },
    createdAt: read.reduce((earliest, entry) => (entry.document.createdAt < earliest ? entry.document.createdAt : earliest), first.document.createdAt),
    updatedAt: read.reduce((latest, entry) => (entry.document.updatedAt > latest ? entry.document.updatedAt : latest), first.document.updatedAt),
    marks: read.flatMap(entry => entry.document.marks.map(mark => ({ ...mark, page: entry.page }))),
    ...(summary === undefined ? {} : { summary }),
  }
}

/**
 * Parse one marks file into this plugin's document shape.
 * @param sidecarPath - absolute path of the marks file.
 * @returns the document, or null when the file is missing, oversized, or unreadable.
 */
async function readSidecar(sidecarPath: string): Promise<AnnotationDocument | null> {
  let text: string
  try {
    const info = await stat(sidecarPath)
    if (info.size > MAX_ANNOTATION_BYTES) return null
    text = await readFile(sidecarPath, 'utf8')
  } catch {
    // A missing sidecar is the ordinary "never annotated" state.
    return null
  }
  try {
    return readStoredDocument(JSON.parse(text) as unknown)
  } catch {
    // A sidecar this plugin cannot parse is reported as "no annotation" so the
    // user can start over instead of the preview failing to open.
    return null
  }
}

/**
 * Read a stored sidecar document in either schema version this workbench sees.
 * @param value - parsed marks file content.
 * @returns the document in this plugin's shape, or null when it is neither version.
 */
function readStoredDocument(value: unknown): AnnotationDocument | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  if (raw['version'] === ANNOTATION_VERSION) return readAnnotationDocument(raw)
  if (raw['version'] === ANNOTATION_VERSION_V2) return readAnnotationDocument(bridgeV2Document(raw))
  return null
}

/**
 * Restate a v2 document as the v1 shape this plugin validates and writes.
 *
 * Both versions carry the same marks and the same figure facts. v2 names the figure
 * `target`, adds fields this plugin does not model (`kind` on the target, per-mark
 * `targetFingerprint`, `nodeId`/`ref` on an anchor — the v1 reader then drops them),
 * and omits `address`, the one v1 field it has no counterpart for: the figure's own
 * path stands in, and the browser half replaces it with the live preview address the
 * next time it saves.
 *
 * @param raw - parsed v2 document.
 * @returns the same document as a v1 shape.
 * @throws {Error} when the document carries no target object.
 */
function bridgeV2Document(raw: Record<string, unknown>): unknown {
  const target = raw['target']
  if (typeof target !== 'object' || target === null) throw new Error('annotation document needs a target')
  const figure = target as Record<string, unknown>
  return {
    version: ANNOTATION_VERSION,
    figure: {
      address: figure['path'],
      path: figure['path'],
      mediaType: figure['mediaType'],
      width: figure['width'],
      height: figure['height'],
      sha256: figure['sha256'],
    },
    createdAt: raw['createdAt'],
    updatedAt: raw['updatedAt'],
    marks: raw['marks'],
    summary: raw['summary'],
  }
}

/** The flattened artifact written beside the marks, and what it is. */
export interface ReviewArtifact {
  /** File kind, which must match what the figure's own suffix calls for. */
  readonly kind: 'image' | 'pdf'
  /** Artifact bytes. */
  readonly bytes: Uint8Array
}

/** Outcome of one sidecar save. */
export interface SaveResult {
  /** Sidecar paths the save wrote. */
  readonly paths: SidecarPaths
  /** Whether a flattened review artifact was written too. */
  readonly wroteReview: boolean
}

/**
 * Write one figure's annotation, and optionally its flattened review artifact.
 * @param figurePath - absolute path of the annotated figure.
 * @param document - validated document to persist.
 * @param review - the flattened artifact, when the browser exported one.
 * @returns the written paths.
 * @throws {Error} when the artifact's kind contradicts the figure's own kind.
 */
export async function writeAnnotation(
  figurePath: string,
  document: AnnotationDocument,
  review?: ReviewArtifact,
): Promise<SaveResult> {
  const paths = sidecarPaths(figurePath)
  if (review !== undefined && review.kind !== (reviewFileExtension(figurePath) === '.pdf' ? 'pdf' : 'image')) {
    throw new Error(`a ${reviewFileExtension(figurePath)} review artifact cannot be written from ${review.kind} bytes`)
  }
  await mkdir(dirname(paths.annotation), { recursive: true })
  await replaceFile(paths.annotation, `${JSON.stringify(document, null, 2)}\n`)
  if (review === undefined) return { paths, wroteReview: false }
  await replaceFile(paths.review, review.bytes)
  return { paths, wroteReview: true }
}
