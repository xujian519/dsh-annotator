/**
 * Browser-local storage for unsaved annotation drafts.
 *
 * A draft is scoped to one document and is only valid for the exact file bytes
 * it was drawn on: it carries that file's SHA-256 and is discarded when the
 * file changes. The functions here are pure apart from the injected storage
 * seat, so every failure mode (missing storage, quota errors, corrupt JSON) is
 * a value the caller can decide about rather than an exception.
 * @module dsh-annotator/client/draft-storage
 */
import {
  ANCHOR_KINDS,
  ARROW_BENDS,
  MARK_WIDTHS,
  isMarkColor,
  normalizeMarks,
  type AnnotationMark,
  type FigureBox,
  type FigurePoint,
} from '../shared/annotation'

/** Prefix of every draft key in local storage. */
export const DRAFT_KEY_PREFIX = 'dsh-annotator:draft:v1:'

/** Version of the stored draft record. */
export const DRAFT_VERSION = 1

/** What one document's unsaved draft looks like in storage. */
export interface StoredDraft {
  /** Record version; a different one is an old or foreign format. */
  readonly v: 1
  /** SHA-256 of the file the draft was drawn on. */
  readonly sha256: string
  /** Every mark of the document, in draw order; paged marks carry their `page`. */
  readonly marks: readonly AnnotationMark[]
  /** Overall note of the document. */
  readonly summary: string
  /** Last page on screen, for paged documents. */
  readonly page?: number
  /** When the draft was last written, ISO-8601. */
  readonly savedAt: string
}

/** Outcome of reading one document's draft. */
export type DraftRead =
  | { readonly state: 'none' }
  | { readonly state: 'match'; readonly draft: StoredDraft }
  | { readonly state: 'stale' }
  | { readonly state: 'invalid' }
  | { readonly state: 'unavailable' }

/** The storage operations drafts use. */
export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const MARK_KINDS: readonly string[] = ['arrow', 'rect', 'ellipse', 'pen', 'text', 'highlight', 'mask']
const MARK_INTENTS: readonly string[] = ['fix', 'suggest', 'question']
const MARK_STATUSES: readonly string[] = ['open', 'sent', 'resolved']
const WIDTHS: readonly string[] = MARK_WIDTHS
const BENDS: readonly string[] = ARROW_BENDS
const MAX_QUOTE_RECTS = 16
const MAX_DIAGNOSTIC_ITEMS = 16

/**
 * The storage key one document's draft lives under.
 * @param address - the document's `dsh-resource://` address or path.
 * @returns the full local-storage key.
 */
export function draftKey(address: string): string {
  return `${DRAFT_KEY_PREFIX}${address}`
}

/**
 * A stable signature of everything a draft preserves, used to tell unsaved
 * edits from the last saved state.
 * @param marks - the document's marks.
 * @param summary - the document's overall note.
 * @returns the signature string.
 */
export function draftSignature(marks: readonly AnnotationMark[], summary: string): string {
  return JSON.stringify([summary, marks])
}

/**
 * Build a fresh draft record stamped with the current time.
 * @param sha256 - SHA-256 of the file the marks belong to.
 * @param marks - every mark of the document.
 * @param summary - the overall note.
 * @param page - last page on screen, for paged documents.
 * @returns the record to persist.
 */
export function createDraft(
  sha256: string,
  marks: readonly AnnotationMark[],
  summary: string,
  page?: number,
): StoredDraft {
  return {
    v: DRAFT_VERSION,
    sha256,
    marks: [...marks],
    summary,
    ...(page === undefined ? {} : { page }),
    savedAt: new Date().toISOString(),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

function isPoint(value: unknown): value is FigurePoint {
  return Array.isArray(value) && value.length === 2 && isFiniteNumber(value[0]) && isFiniteNumber(value[1])
}

function isBox(value: unknown): value is FigureBox {
  return Array.isArray(value)
    && value.length === 4
    && isFiniteNumber(value[0])
    && isFiniteNumber(value[1])
    && isFiniteNumber(value[2])
    && isFiniteNumber(value[3])
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string'
}

function isStringList(value: unknown): boolean {
  return Array.isArray(value)
    && value.length <= MAX_DIAGNOSTIC_ITEMS
    && value.every(entry => typeof entry === 'string')
}

function isAnchor(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (typeof value.tag !== 'string' || !isBox(value.bbox)) return false
  if (value.kind !== undefined && (typeof value.kind !== 'string' || !(ANCHOR_KINDS as readonly string[]).includes(value.kind))) return false
  if (!isOptionalString(value.id) || !isOptionalString(value.title) || !isOptionalString(value.text)
    || !isOptionalString(value.selector) || !isOptionalString(value.quote)) return false
  const rects = value.rects
  if (rects !== undefined) {
    if (!Array.isArray(rects) || rects.length === 0 || rects.length > MAX_QUOTE_RECTS || !rects.every(isBox)) return false
  }
  const diagnostics = value.diagnostics
  if (diagnostics !== undefined) {
    if (!isRecord(diagnostics) || !isStringList(diagnostics.classes)
      || !isStringList(diagnostics.styles) || !isStringList(diagnostics.hierarchy)) return false
  }
  return true
}

function isMark(value: unknown): value is AnnotationMark {
  if (!isRecord(value)) return false
  if (typeof value.id !== 'string' || value.id === '') return false
  if (typeof value.kind !== 'string' || !MARK_KINDS.includes(value.kind)) return false
  if (!isMarkColor(value.color)) return false
  if (!Array.isArray(value.points) || value.points.length === 0 || !value.points.every(isPoint)) return false
  if (value.text !== undefined && typeof value.text !== 'string') return false
  if (value.page !== undefined && !isPositiveInteger(value.page)) return false
  if (value.no !== undefined && !isPositiveInteger(value.no)) return false
  if (value.intent !== undefined && (typeof value.intent !== 'string' || !MARK_INTENTS.includes(value.intent))) return false
  if (value.status !== undefined && (typeof value.status !== 'string' || !MARK_STATUSES.includes(value.status))) return false
  if (value.w !== undefined && (typeof value.w !== 'string' || !WIDTHS.includes(value.w))) return false
  if (value.auto !== undefined && typeof value.auto !== 'boolean') return false
  if (value.sentAt !== undefined && typeof value.sentAt !== 'string') return false
  if (value.bend !== undefined) {
    if (typeof value.bend !== 'string' || !BENDS.includes(value.bend)) return false
    if (value.kind !== 'arrow' || value.points.length !== 3) return false
  }
  if (value.anchor !== undefined && !isAnchor(value.anchor)) return false
  return true
}

/**
 * Parse and validate one stored draft record.
 * @param raw - the raw string from storage.
 * @returns the normalized draft, or null when the record is corrupt or old.
 */
export function parseDraft(raw: string): StoredDraft | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(value)) return null
  if (value.v !== DRAFT_VERSION) return null
  if (typeof value.sha256 !== 'string' || value.sha256 === '') return null
  if (typeof value.summary !== 'string') return null
  if (typeof value.savedAt !== 'string' || value.savedAt === '') return null
  const marks = value.marks
  if (!Array.isArray(marks) || !marks.every(isMark)) return null
  if (value.page !== undefined && !isPositiveInteger(value.page)) return null
  return {
    v: DRAFT_VERSION,
    sha256: value.sha256,
    marks: normalizeMarks(marks),
    summary: value.summary,
    ...(value.page === undefined ? {} : { page: value.page }),
    savedAt: value.savedAt,
  }
}

/**
 * Reach the browser's local storage, or null when it is denied outright.
 * @returns the storage seat, or null.
 */
export function localDraftStorage(): DraftStorage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

/**
 * Read one document's draft and judge it against the current file hash.
 *
 * A stale or corrupt record is removed so it cannot resurface; a matching one
 * is returned normalized. Storage failures are reported, never thrown.
 * @param address - the document's address.
 * @param sha256 - current SHA-256 of the file.
 * @param storage - the storage seat, or null when unavailable.
 * @returns the read outcome.
 */
export function readDraft(address: string, sha256: string, storage: DraftStorage | null): DraftRead {
  if (storage === null) return { state: 'unavailable' }
  let raw: string | null
  try {
    raw = storage.getItem(draftKey(address))
  } catch {
    return { state: 'unavailable' }
  }
  if (raw === null) return { state: 'none' }
  const draft = parseDraft(raw)
  if (draft === null) {
    clearDraft(address, storage)
    return { state: 'invalid' }
  }
  if (draft.sha256 !== sha256) {
    clearDraft(address, storage)
    return { state: 'stale' }
  }
  return { state: 'match', draft }
}

/**
 * Write one document's draft.
 * @param address - the document's address.
 * @param draft - the record to store.
 * @param storage - the storage seat, or null when unavailable.
 * @returns whether the write succeeded.
 */
export function writeDraft(address: string, draft: StoredDraft, storage: DraftStorage | null): boolean {
  if (storage === null) return false
  try {
    storage.setItem(draftKey(address), JSON.stringify(draft))
    return true
  } catch {
    return false
  }
}

/**
 * Remove one document's draft, ignoring a storage that refuses or is missing.
 * @param address - the document's address.
 * @param storage - the storage seat, or null when unavailable.
 */
export function clearDraft(address: string, storage: DraftStorage | null): void {
  if (storage === null) return
  try {
    storage.removeItem(draftKey(address))
  } catch {
    // Clearing a draft is best-effort; a storage that refuses it cannot hold one either.
  }
}
