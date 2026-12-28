/**
 * Read-only preview of the outward-facing review sheet and the agent attachments.
 *
 * Nothing here writes a file: it renders the same numbers, intents, shapes and
 * native PDF object names that a save or send would produce, so the reader can
 * check what leaves the plugin before committing to it.
 * @module dsh-annotator/client/review-sheet
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  MARK_INTENTS,
  markIntent,
  markNumber,
  markStatus,
  nativeObjName,
  describeShape,
  type AnnotationMark,
  type MarkIntent,
  type SummaryLocale,
} from '../shared/annotation'
import type { FigureLayer } from './export'
import { composeReviewSvg } from './export'
import { Icon } from './icons'
import type { TranslateVars } from './annotator-contract'

/** One intent's swatch color in the sheet's metadata row. */
const INTENT_SWATCH: Readonly<Record<MarkIntent, string>> = {
  fix: '#e5484d',
  suggest: '#2563eb',
  question: '#d97706',
}

/** Copy key naming each intent's count. */
const INTENT_META: Readonly<Record<MarkIntent, string>> = {
  fix: 'reviewMetaFix',
  suggest: 'reviewMetaSuggest',
  question: 'reviewMetaQuestion',
}

/** Props of one review-sheet modal instance. */
export interface ReviewSheetProps {
  /** Absolute path of the document being previewed. */
  readonly path: string
  /** Content hash of the document, shown as a short version label. */
  readonly sha256: string
  /** Resolved media type of the document. */
  readonly mediaType: string
  /** Current page of a paged document, when this is one. */
  readonly page?: number | undefined
  /** Page count of a paged document; undefined for a single-surface figure. */
  readonly pageCount?: number | undefined
  /** All marks of the document, in draw order. */
  readonly marks: readonly AnnotationMark[]
  /** Marks of the surface currently on screen, for the preview image. */
  readonly previewMarks: readonly AnnotationMark[]
  /** Preview layer, or null for a rendered document with no flattenable image. */
  readonly layer: FigureLayer | null
  /** Surface width in document units. */
  readonly width: number
  /** Surface height in document units. */
  readonly height: number
  /** Localized copy lookup. */
  readonly t: (key: string, vars?: TranslateVars) => string
  /** Language of shape descriptions and intents. */
  readonly locale: SummaryLocale
  /** Close the modal. */
  readonly onClose: () => void
}

export type ReviewSheetData = Omit<ReviewSheetProps, 't' | 'locale' | 'onClose'>

/** ISO-like local date for the sheet's header row. */
function todayString(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

/** Last path segment, without depending on Node path helpers in the browser. */
function baseName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
}

/** One empty state block. */
function EmptyState({ title, body }: { readonly title: string; readonly body: string }): ReactNode {
  return <div className="da-mw-empty"><strong>{title}</strong><span>{body}</span></div>
}

/**
 * Render the read-only review modal.
 * @param props - the preview's document facts, marks, layer, copy and close callback.
 * @returns the modal overlay.
 */
export function ReviewSheet(props: ReviewSheetProps): ReactNode {
  const { path, sha256, mediaType, page, pageCount, marks, previewMarks, layer, width, height, t, locale, onClose } = props
  const [tab, setTab] = useState<'sheet' | 'attach'>('sheet')
  const paged = pageCount !== undefined
  const activePage = page ?? 1
  const html = mediaType === 'text/html'
  const entries = marks
    .map((mark, index) => ({ mark, index }))
    .filter(entry => markStatus(entry.mark) !== 'resolved')
  const intentCounts: Record<MarkIntent, number> = { fix: 0, suggest: 0, question: 0 }
  for (const entry of entries) intentCounts[markIntent(entry.mark)] += 1
  const previewActiveCount = previewMarks.filter(mark => markStatus(mark) !== 'resolved').length
  const previewSvg = useMemo(
    () => (layer === null ? null : composeReviewSvg(layer, previewMarks)),
    [layer, previewMarks],
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => { window.removeEventListener('keydown', onKeyDown, true) }
  }, [onClose])

  const pageLabel = paged
    ? t('reviewPageLabel', { page: activePage, pages: pageCount })
    : t('reviewFigureLabel', { width: Math.round(width), height: Math.round(height) })
  const base = baseName(path)
  const annotationName = `${base}.annot.json`
  const artifactName = `${base}${paged ? '.annotated.pdf' : '.annotated.png'}`
  const attachTitleKey = paged ? 'reviewAttachPdfTitle' : html ? 'reviewAttachHtmlTitle' : 'reviewAttachImageTitle'

  const renderSheet = (): ReactNode => {
    if (entries.length === 0) {
      return <EmptyState title={t('reviewSheetEmptyTitle')} body={t('reviewSheetEmptyBody')} />
    }
    const hasMask = entries.some(entry => entry.mark.kind === 'mask')
    return (
      <div className="da-sheet">
        <div className="da-sheet-head">
          <div className="da-sh-title">
            <h2>{t('reviewSheetHeading')}</h2>
            <div className="da-sh-sub">{`${path} · ${pageLabel}`}</div>
          </div>
          <span className="da-sh-seal">{t('reviewSeal')}</span>
        </div>
        <div className="da-sheet-meta">
          <span>{t('reviewMetaDate', { date: todayString() })}</span>
          <span>{t('reviewMetaMarks', { count: entries.length })}</span>
          {MARK_INTENTS.map(intent => (
            <span key={intent} className="da-intent-stat">
              <i className="da-intent-sw" style={{ background: INTENT_SWATCH[intent] }} />
              {t(INTENT_META[intent], { count: intentCounts[intent] })}
            </span>
          ))}
          <span>{t('reviewMetaVersion', { version: sha256.slice(0, 8) })}</span>
        </div>
        <div className="da-sheet-preview">
          {previewSvg === null ? (
            <EmptyState title={t('reviewHtmlPreviewTitle')} body={t('reviewHtmlPreviewBody')} />
          ) : (
            <>
              <div className="da-sheet-img" dangerouslySetInnerHTML={{ __html: previewSvg }} />
              <div className="da-sp-cap">
                <span>{t('reviewPreviewCaption', { label: pageLabel, count: previewActiveCount })}</span>
                <span>{t('reviewPreviewHint')}</span>
              </div>
            </>
          )}
        </div>
        <div className="da-sheet-legend">
          <h4>{t('reviewLegend')}</h4>
          {entries.map(({ mark, index }) => {
            const note = mark.text?.trim() ?? ''
            const pageSuffix = paged ? t('reviewPageSuffix', { page: mark.page ?? activePage }) : ''
            return (
              <div key={mark.id} className="da-sl-item">
                <span className="da-sl-num" style={{ background: mark.color }}>{markNumber(mark, index)}</span>
                <div className="da-sl-body">
                  <div className="da-sl-top">
                    <span className={`da-sl-intent da-intent-${markIntent(mark)}`}>{t(INTENT_META[markIntent(mark)])}</span>
                    <span className="da-sl-kind">{`${describeShape(mark, locale)}${pageSuffix}`}</span>
                  </div>
                  <div className={`da-sl-text${note === '' ? ' da-empty' : ''}`}>{note === '' ? t('reviewNoNote') : note}</div>
                </div>
              </div>
            )
          })}
        </div>
        <div className="da-sheet-foot">
          <div>{t('reviewSheetFootnote')}</div>
          {hasMask ? <div>{t('reviewMaskFootnote')}</div> : null}
          <div>{t('reviewPreviewFootnote')}</div>
        </div>
      </div>
    )
  }

  const renderAttach = (): ReactNode => {
    if (entries.length === 0) {
      return <EmptyState title={t('reviewAttachEmptyTitle')} body={t('reviewAttachEmptyBody')} />
    }
    return (
      <>
        <p className="da-mw-note"><Icon name="pin" /><span>{t('reviewAttachNote')}</span></p>
        <div className="da-att-grid">
          <div className="da-att-card">
            <div className="da-ac-bar">
              <Icon name={html ? 'sheet' : paged ? 'file' : 'image'} />
              {t(attachTitleKey)}
              <span className="da-chip">{html ? annotationName : artifactName}</span>
            </div>
            <div className="da-att-body">
              {previewSvg === null ? (
                <EmptyState title={t('reviewHtmlPreviewTitle')} body={t('reviewHtmlPreviewBody')} />
              ) : (
                <div className="da-att-svg" dangerouslySetInnerHTML={{ __html: previewSvg }} />
              )}
            </div>
            {previewSvg === null ? null : (
              <div className="da-att-line da-att-cap">
                <Icon name="pin" />
                <span>{t(paged ? 'reviewAttachCaptionPdf' : 'reviewAttachCaptionImage')}</span>
              </div>
            )}
          </div>
          <div className="da-att-side">
            <div className="da-att-card">
              <div className="da-ac-bar"><Icon name="pin" />{t('reviewAttachNumberMap')}<span className="da-chip">{t('reviewAttachNumberChip')}</span></div>
              <div className="da-att-marks">
                {entries.map(({ mark, index }) => {
                  const native = paged ? ` · ${nativeObjName(mark)}` : ''
                  const pageText = paged ? ` · ${t('reviewPageShort', { page: mark.page ?? activePage })}` : ''
                  return (
                    <div key={mark.id} className="da-apm">
                      <span className="da-sl-num da-sm" style={{ background: mark.color }}>{markNumber(mark, index)}</span>
                      <span>{`${describeShape(mark, locale)}${native}${pageText}`}</span>
                    </div>
                  )
                })}
              </div>
            </div>
            <div className="da-att-card">
              <div className="da-ac-bar"><Icon name="sheet" />{t('reviewAttachList')}</div>
              <div className="da-att-lines">
                {html ? (
                  <div className="da-att-line"><Icon name="file" /><span>{t('reviewAttachHtmlLine', { name: annotationName })}</span></div>
                ) : (
                  <>
                    <div className="da-att-line"><Icon name={paged ? 'file' : 'image'} /><span>{artifactName}<b>{t('reviewAttachBadge')}</b></span></div>
                    {paged ? (
                      <div className="da-att-line"><Icon name="image" /><span>{t('reviewAttachBitmapLine', { page: activePage })}</span></div>
                    ) : null}
                  </>
                )}
                <div className="da-att-foot-note">{t('reviewAttachFootnote')}</div>
              </div>
            </div>
          </div>
        </div>
      </>
    )
  }

  return (
    <div className="da-modal-root da-review-root" onClick={(event) => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <div className="da-modal da-review-modal" role="dialog" aria-modal="true" aria-label={t('reviewSheetTitle')}>
        <div className="da-mw-head">
          <div className="da-mw-title">
            <h3>{t('reviewSheetTitle')}</h3>
            <div className="da-mw-sub">{t('reviewSheetSub', { path })}</div>
          </div>
          <div className="da-mw-tabs" role="tablist">
            <button type="button" role="tab" data-review-tab="sheet" className={tab === 'sheet' ? 'da-on' : ''}
              aria-selected={tab === 'sheet'} onClick={() => { setTab('sheet') }}>
              {t('reviewTabSheet')}
            </button>
            <button type="button" role="tab" data-review-tab="attach" className={tab === 'attach' ? 'da-on' : ''}
              aria-selected={tab === 'attach'} onClick={() => { setTab('attach') }}>
              {t('reviewTabAttach')}
            </button>
          </div>
          <button type="button" className="da-icon-btn da-review-close" aria-label={t('close')} title={t('close')}
            onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="da-mw-body">{tab === 'sheet' ? renderSheet() : renderAttach()}</div>
      </div>
    </div>
  )
}
