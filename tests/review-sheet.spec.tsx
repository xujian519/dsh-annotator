// @vitest-environment jsdom
/** The read-only outward review sheet: both tabs, empty states, and closing. */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnnotationMark } from '../src/shared/annotation'
import { ReviewSheet, type ReviewSheetProps } from '../src/client/review-sheet'
import { fallbackTranslate } from '../src/client/locales'
import type { FigureLayer } from '../src/client/export'

const SHA = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789'
const SVG_LAYER: FigureLayer = {
  kind: 'svg',
  markup: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="10" height="10"/></svg>',
  width: 200,
  height: 100,
}

/** A mark with sensible defaults. */
function mark(overrides: Partial<AnnotationMark> & Pick<AnnotationMark, 'id' | 'kind'>): AnnotationMark {
  return {
    color: '#e5484d',
    points: [[10, 10], [40, 30]],
    intent: 'fix',
    status: 'open',
    ...overrides,
  }
}

const t = (key: string, vars?: Record<string, number | string>): string => fallbackTranslate('zh', key, vars)

/** Mount the modal and return its host and root. */
async function renderSheet(overrides: Partial<ReviewSheetProps> = {}): Promise<{
  readonly host: HTMLElement
  readonly root: Root
  readonly onClose: ReturnType<typeof vi.fn>
}> {
  const onClose = vi.fn()
  const props: ReviewSheetProps = {
    path: '/w/fig.svg',
    sha256: SHA,
    mediaType: 'image/svg+xml',
    marks: [],
    previewMarks: [],
    layer: SVG_LAYER,
    width: 200,
    height: 100,
    t,
    locale: 'zh',
    onClose,
    ...overrides,
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => { root.render(<ReviewSheet {...props} />) })
  return { host, root, onClose }
}

/** Click one element inside an act block. */
async function click(element: Element): Promise<void> {
  await act(async () => { (element as HTMLElement).click() })
}

let root: Root | null = null

beforeEach(() => { document.body.innerHTML = '' })
afterEach(() => {
  if (root !== null) act(() => { root?.unmount() })
  root = null
  document.body.innerHTML = ''
})

describe('the outward review sheet', () => {
  it('renders the sheet tab with metadata, preview, mark list and mask footnote', async () => {
    const marks: AnnotationMark[] = [
      mark({ id: 'm1', kind: 'arrow', color: '#e5484d', no: 1, text: '改这里' }),
      mark({ id: 'm2', kind: 'rect', color: '#2563eb', intent: 'suggest', no: 2 }),
      mark({ id: 'm3', kind: 'mask', color: '#d97706', intent: 'question', no: 3, text: '遮住', points: [[5, 5], [50, 40]] }),
      mark({ id: 'm4', kind: 'highlight', color: '#e5484d', no: 4, text: '  高亮  ', points: [[1, 2], [8, 9]] }),
      mark({ id: 'm5', kind: 'ellipse', color: '#16a34a', no: 5, text: '已解决', status: 'resolved' }),
    ]
    const mounted = await renderSheet({ marks, previewMarks: marks })
    root = mounted.root
    const host = mounted.host

    const dialog = host.querySelector('[role="dialog"]')
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    expect(dialog?.getAttribute('aria-label')).toBe('对外产物预览')
    expect(host.textContent).toContain('当前文件：/w/fig.svg · 只做预览，不写入文件')
    expect(host.querySelector('[data-review-tab="sheet"]')?.getAttribute('aria-selected')).toBe('true')
    expect(host.querySelector('[data-review-tab="attach"]')?.getAttribute('aria-selected')).toBe('false')

    expect(host.querySelector('.da-sheet-head h2')?.textContent).toBe('标注评审单')
    expect(host.querySelector('.da-sh-sub')?.textContent).toBe('/w/fig.svg · 图面 200×100')
    expect(host.querySelector('.da-sh-seal')?.textContent).toBe('对外交付')
    const meta = host.querySelector('.da-sheet-meta')?.textContent ?? ''
    expect(meta).toMatch(/日期 \d{4}-\d{2}-\d{2}/u)
    expect(meta).toContain('标注 4 条')
    expect(meta).toContain('修改 2')
    expect(meta).toContain('建议 1')
    expect(meta).toContain('疑问 1')
    expect(meta).toContain('文件版本 abcdef01')

    expect(host.querySelector('.da-sheet-img svg')).not.toBeNull()
    expect(host.querySelector('.da-sp-cap')?.textContent).toContain('图面 200×100 · 本页标注 4 条')
    expect(host.querySelector('.da-sp-cap')?.textContent).toContain('与画布同样式渲染，编号对应下方清单')

    const items = [...host.querySelectorAll('.da-sl-item')]
    expect(items).toHaveLength(4)
    expect(items[0]?.textContent).toContain('修改')
    expect(items[0]?.textContent).toContain('改这里')
    expect(items[0]?.querySelector('.da-sl-num')?.textContent).toBe('1')
    expect(items[1]?.querySelector('.da-sl-text')?.classList.contains('da-empty')).toBe(true)
    expect(items[1]?.textContent).toContain('（未写说明）')
    expect(items[2]?.textContent).toContain('遮挡 (5,5)-(50,40)')
    expect(items[3]?.textContent).toContain('高亮')
    expect(host.textContent).not.toContain('已解决')

    expect(host.textContent).toContain('遮挡为视觉遮挡，仅覆盖显示，不含真删像素的脱敏副本。')
    expect(host.textContent).toContain('本页由 dsh-annotator 生成（预览，未写入磁盘）。')

    await click(host.querySelector('[data-review-tab="attach"]') as HTMLElement)
    expect(host.querySelector('[data-review-tab="attach"]')?.getAttribute('aria-selected')).toBe('true')
    expect(host.querySelector('.da-sheet')).toBeNull()
    expect(host.textContent).toContain('发给 agent 的附件只有图和编号')
    expect(host.querySelector('.da-ac-bar')?.textContent).toContain('标注图')
    expect(host.querySelector('.da-chip')?.textContent).toBe('fig.svg.annotated.png')
    expect(host.querySelector('.da-att-svg svg')).not.toBeNull()
    expect(host.textContent).toContain('编号徽标已合成进图，不含文字说明。')
    const rows = [...host.querySelectorAll('.da-apm')]
    expect(rows).toHaveLength(4)
    expect(rows[0]?.textContent).not.toContain('/Line')
    expect(rows[0]?.textContent).toContain('箭头 (10,10) → (40,30)')
    expect(host.textContent).toContain('fig.svg.annotated.png附件 1')
    expect(host.textContent).not.toContain('标注位图')
    expect(host.textContent).toContain('文字说明只出现在消息正文的 ① ② 条目与对外评审单里。')

    await click(host.querySelector('[data-review-tab="sheet"]') as HTMLElement)
    expect(host.querySelector('.da-sheet')).not.toBeNull()

    await click(host.querySelector('.da-review-close') as HTMLElement)
    expect(mounted.onClose).toHaveBeenCalledTimes(1)
  })

  it('renders a paged PDF with page labels, native object names and both attachments', async () => {
    const marks: AnnotationMark[] = [
      mark({ id: 'm1', kind: 'arrow', no: 1, page: 2, text: '箭头' }),
      mark({ id: 'm2', kind: 'mask', no: 2, page: 1, intent: 'suggest', points: [[1, 1], [20, 20]] }),
      mark({ id: 'm3', kind: 'rect', no: 3, intent: 'question', text: '无页码' }),
    ]
    const previewMarks: AnnotationMark[] = [marks[0] as AnnotationMark, marks[2] as AnnotationMark]
    const mounted = await renderSheet({
      path: '/w/report.pdf',
      mediaType: 'application/pdf',
      page: 2,
      pageCount: 3,
      marks,
      previewMarks,
      layer: { kind: 'raster', dataUrl: 'data:image/png;base64,page2', width: 600, height: 800 },
      width: 600,
      height: 800,
    })
    root = mounted.root
    const host = mounted.host

    expect(host.querySelector('.da-sh-sub')?.textContent).toBe('/w/report.pdf · 第 2 页 / 共 3 页')
    const meta = host.querySelector('.da-sheet-meta')?.textContent ?? ''
    expect(meta).toContain('标注 3 条')
    expect(meta).toContain('修改 1')
    expect(meta).toContain('建议 1')
    expect(meta).toContain('疑问 1')
    expect(host.querySelector('.da-sp-cap')?.textContent).toContain('第 2 页 / 共 3 页 · 本页标注 2 条')
    const items = [...host.querySelectorAll('.da-sl-item')]
    expect(items.map(item => item.textContent)).toEqual([
      expect.stringContaining('· 第 2 页'),
      expect.stringContaining('· 第 1 页'),
      expect.stringContaining('· 第 2 页'),
    ])
    expect(host.textContent).toContain('遮挡为视觉')

    await click(host.querySelector('[data-review-tab="attach"]') as HTMLElement)
    expect(host.textContent).toContain('带批注 PDF')
    expect(host.querySelector('.da-chip')?.textContent).toBe('report.pdf.annotated.pdf')
    expect(host.textContent).toContain('编号徽标绘入页面，原生注释对象另带外观流；不含文字说明。')
    const rows = [...host.querySelectorAll('.da-apm')].map(row => row.textContent ?? '')
    expect(rows[0]).toContain('/Line（箭头外观流）')
    expect(rows[0]).toContain('第 2 页')
    expect(rows[1]).toContain('/Square（实心填充）')
    expect(rows[1]).toContain('第 1 页')
    expect(rows[2]).toContain('/Square')
    expect(rows[2]).toContain('第 2 页')
    expect(host.textContent).toContain('report.pdf.annotated.pdf附件 1')
    expect(host.textContent).toContain('标注位图 · 第 2 页（送模型用）')
  })

  it('defaults a paged document without a current page to page one', async () => {
    const marks = [mark({ id: 'm1', kind: 'arrow', no: 1 })]
    const mounted = await renderSheet({
      path: '/w/scan.pdf',
      mediaType: 'application/pdf',
      pageCount: 2,
      marks,
      previewMarks: marks,
    })
    root = mounted.root
    expect(mounted.host.querySelector('.da-sh-sub')?.textContent).toBe('/w/scan.pdf · 第 1 页 / 共 2 页')
    expect(mounted.host.querySelector('.da-sl-item')?.textContent).toContain('· 第 1 页')
  })

  it('explains HTML has no annotated image in both tabs', async () => {
    const marks = [mark({ id: 'm1', kind: 'rect', no: 1, text: '元素上' })]
    const mounted = await renderSheet({
      path: '/w/page.html',
      mediaType: 'text/html',
      marks,
      previewMarks: marks,
      layer: null,
      width: 1024,
      height: 800,
    })
    root = mounted.root
    const host = mounted.host
    expect(host.textContent).toContain('HTML 不生成标注图')
    expect(host.textContent).toContain('HTML 渲染面无法栅格化，只保存标注文件；给 agent 的消息里没有图片附件。')
    expect(host.querySelector('.da-sheet-img')).toBeNull()

    await click(host.querySelector('[data-review-tab="attach"]') as HTMLElement)
    expect(host.querySelector('.da-ac-bar')?.textContent).toContain('标注文件')
    expect(host.querySelector('.da-chip')?.textContent).toBe('page.html.annot.json')
    expect(host.querySelector('.da-att-svg')).toBeNull()
    expect(host.querySelector('.da-att-cap')).toBeNull()
    expect(host.textContent).toContain('HTML 只写标注文件 page.html.annot.json，不生成标注图或带批注 PDF')
    expect(host.textContent).not.toContain('page.html.annotated.png')
    expect(host.querySelector('.da-apm')?.textContent).toContain('矩形 (10,10)-(40,30)')
  })

  it('shows both empty states when there are no unresolved marks', async () => {
    const resolved = mark({ id: 'm1', kind: 'arrow', no: 1, status: 'resolved', text: '已完成' })
    const marks = [resolved]
    const mounted = await renderSheet({ marks, previewMarks: marks })
    root = mounted.root
    const host = mounted.host
    expect(host.textContent).toContain('这份文件还没有标注')
    expect(host.textContent).toContain('先在画布上圈画几条、写好说明，再回到这里查看对外评审单的样子。')

    await click(host.querySelector('[data-review-tab="attach"]') as HTMLElement)
    expect(host.textContent).toContain('还没有可发给 agent 的附件')
    expect(host.textContent).toContain('标注之后，这里会预览标注图或带批注 PDF 的样子——只有编号，不带说明文字。')
  })

  it('closes from the backdrop and Escape but not from clicks inside the dialog', async () => {
    const mounted = await renderSheet()
    root = mounted.root
    const host = mounted.host
    const backdrop = host.querySelector('.da-review-root') as HTMLElement
    const dialog = host.querySelector('.da-review-modal') as HTMLElement

    await click(dialog)
    expect(mounted.onClose).not.toHaveBeenCalled()
    await click(backdrop)
    expect(mounted.onClose).toHaveBeenCalledTimes(1)

    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })) })
    expect(mounted.onClose).toHaveBeenCalledTimes(1)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(mounted.onClose).toHaveBeenCalledTimes(2)
  })
})
