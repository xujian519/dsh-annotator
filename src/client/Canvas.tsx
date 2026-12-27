/**
 * The drawing surface.
 *
 * It renders the marks over the figure and turns pointer input into marks. Every
 * shape is committed as a mark the parent owns; the component keeps only the mark
 * currently being drawn. Coordinates are always figure pixels, so the same mark
 * means the same thing at any zoom or pane width.
 * @module dsh-annotator/client/Canvas
 */
import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import type { AnnotationMark, FigureBox, FigurePoint, MarkAnchor } from '../shared/annotation'
import { markNumber } from '../shared/annotation'
import { anchorAtPoint } from './figure-dom'
import { BADGE_RADIUS, badgeCenter } from './mark-geometry'
import { MARK_FONT_STACK, STROKE_WIDTH, TEXT_FONT_SIZE, markPathData, textMarkBox } from './render'

/** Tools the toolbar can activate. */
export type Tool = 'select' | 'pick' | 'quote' | 'arrow' | 'rect' | 'ellipse' | 'pen' | 'text'

/** Hit width of an invisible selection stroke, in figure pixels. */
const HIT_WIDTH = 14

/** Minimum distance between recorded freehand samples, in figure pixels. */
const PEN_SAMPLE_STEP = 3

/** Props of the drawing surface. */
export interface CanvasProps {
  /** Figure width in pixels. */
  readonly width: number
  /** Figure height in pixels. */
  readonly height: number
  /** Committed marks, in draw order. */
  readonly marks: readonly AnnotationMark[]
  /** Active tool. */
  readonly tool: Tool
  /** Stroke color for new marks. */
  readonly color: string
  /** Container that holds the figure, used as the anchor hit-test origin. */
  readonly containerRef: RefObject<HTMLElement | null>
  /** Whether the figure is inlined SVG (only then can marks anchor to elements). */
  readonly anchoring: boolean
  /**
   * Name the element one figure point landed on, for a surface whose elements
   * live in a document of their own. Present exactly when {@link anchoring} is
   * absent in spirit: the two describe the same question for two kinds of
   * surface, and only one of them can be answered for any given figure.
   */
  readonly anchorAtFigurePoint?: ((x: number, y: number) => MarkAnchor | undefined) | undefined
  /** Currently selected mark. */
  readonly selectedId: string | null
  /** Mark hovered from the annotation tray, when one is. */
  readonly hoveredId?: string | null | undefined
  /** Element highlight and label while the picker tool hovers a target. */
  readonly pickHover?: { readonly bbox: FigureBox; readonly label: string } | null | undefined
  /**
   * Describe what a finished mark landed on when the anchor depends on the mark's
   * whole geometry (a box over PDF text) rather than one pointer point.
   */
  readonly anchorForMark?: ((mark: AnnotationMark) => MarkAnchor | undefined) | undefined
  /** Select one mark, or clear the selection. */
  readonly onSelect: (id: string | null) => void
  /** Commit a finished mark. */
  readonly onAdd: (mark: AnnotationMark) => void
  /** Remove one mark. */
  readonly onRemove: (id: string) => void
}

/** Monotonic id source for marks created in this session. */
let markSeq = 0

/**
 * Mint a mark id.
 * @returns an id unique within the loaded document.
 */
export function nextMarkId(): string {
  markSeq += 1
  return `m${Date.now().toString(36)}-${markSeq}`
}

/**
 * Draw the marks and collect pointer input.
 * @param props - figure geometry, marks, tool state, and callbacks.
 * @returns the overlay element.
 */
export function Canvas(props: CanvasProps): ReactNode {
  const { width, height, marks, tool, color, containerRef, anchoring } = props
  const [draft, setDraft] = useState<AnnotationMark | null>(null)
  const drawing = useRef(false)

  /** Convert one pointer event to figure pixels. */
  const toFigure = (event: ReactPointerEvent<SVGSVGElement>): FigurePoint => {
    // The handler is bound to the surface itself, so `currentTarget` is always
    // the element whose box the coordinates are measured in.
    const rect = event.currentTarget.getBoundingClientRect()
    // A collapsed pane reports a zero-size box; treating it as 1:1 keeps a drag
    // from committing infinite coordinates.
    const scaleX = rect.width === 0 ? 1 : width / rect.width
    const scaleY = rect.height === 0 ? 1 : height / rect.height
    return [
      (event.clientX - rect.left) * scaleX,
      (event.clientY - rect.top) * scaleY,
    ]
  }

  /**
   * Describe what the mark landed on.
   *
   * A rendered document reports its elements in its own layout pixels, which are
   * the figure units already, so it names them from the point. An inline SVG is
   * hit-tested against client coordinates instead, because its elements live in
   * the same document as this overlay and their boxes are the browser's own.
   */
  const anchorFor = (event: ReactPointerEvent<SVGSVGElement>, point: FigurePoint): MarkAnchor | undefined => {
    if (props.anchorAtFigurePoint !== undefined) return props.anchorAtFigurePoint(point[0], point[1])
    const container = containerRef.current
    if (!anchoring || container === null) return undefined
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return undefined
    return anchorAtPoint(container, event.clientX, event.clientY, width / rect.width, height / rect.height)
  }

  const start = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (tool === 'select' || tool === 'pick' || tool === 'quote') return
    event.preventDefault()
    const point = toFigure(event)
    if (tool === 'text') {
      const mark: AnnotationMark = {
        id: nextMarkId(),
        kind: 'text',
        color,
        points: [point],
        text: '',
      }
      props.onAdd(mark)
      props.onSelect(mark.id)
      return
    }
    drawing.current = true
    if (typeof event.currentTarget.setPointerCapture === 'function' && event.pointerId !== undefined) {
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    // A drag-shaped mark needs its two corners from the start; a freehand stroke
    // starts as the single sample it is, so no duplicate point enters the path.
    const seed: FigurePoint[] = tool === 'pen' ? [point] : [point, point]
    setDraft({ id: nextMarkId(), kind: tool, color, points: seed })
  }

  const move = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (!drawing.current || draft === null) return
    const point = toFigure(event)
    if (draft.kind === 'pen') {
      const last = draft.points[draft.points.length - 1]
      if (last !== undefined && Math.hypot(point[0] - last[0], point[1] - last[1]) < PEN_SAMPLE_STEP) return
      setDraft({ ...draft, points: [...draft.points, point] })
      return
    }
    setDraft({ ...draft, points: [draft.points[0] as FigurePoint, point] })
  }

  const finish = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (!drawing.current || draft === null) return
    drawing.current = false
    if (typeof event.currentTarget.hasPointerCapture === 'function'
      && event.pointerId !== undefined
      && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    setDraft(null)
    if (draft.points.length < 2) return
    // The length check above already guarantees both endpoints; indexing is the
    // only way to read them without a second, unreachable guard.
    const first = draft.points[0] as FigurePoint
    const last = draft.points[draft.points.length - 1] as FigurePoint
    if (draft.kind !== 'pen' && Math.hypot(last[0] - first[0], last[1] - first[1]) < 4) return
    const base: AnnotationMark = { ...draft }
    const anchor = props.anchorForMark?.(base) ?? anchorFor(event, last)
    const mark: AnnotationMark = anchor === undefined ? base : { ...base, anchor }
    props.onAdd(mark)
    // Selecting the new mark puts the note box on it, so the sentence that makes
    // the mark actionable can be typed without a second gesture.
    props.onSelect(mark.id)
  }

  const renderMark = (mark: AnnotationMark, isDraft: boolean, index: number): ReactNode => {
    const path = markPathData(mark)
    // Only the text tool draws its note on the figure; a stroke mark's note lives
    // in the tray and the inline composer, so long sentences stay readable.
    const box = mark.kind === 'text' ? textMarkBox(mark) : undefined
    const selected = props.selectedId === mark.id
    const hovered = props.hoveredId === mark.id
    const emphasized = selected || hovered
    const [badgeX, badgeY] = badgeCenter(mark, width, height)
    const opacity = isDraft ? 0.75 : mark.status === 'resolved' ? 0.35 : 1
    const anchor = mark.anchor
    let quoteBoxes: readonly FigureBox[] | undefined
    // An anchor whose kind is text only records a quote; the drawn shape stays visible.
    if (anchor !== undefined && anchor.quote !== undefined && anchor.kind !== 'text') quoteBoxes = anchor.rects ?? [anchor.bbox]
    let quoteBounds: FigureBox = [0, 0, 0, 0]
    if (quoteBoxes !== undefined) {
      let minX = Number.POSITIVE_INFINITY
      let minY = Number.POSITIVE_INFINITY
      let maxX = Number.NEGATIVE_INFINITY
      let maxY = Number.NEGATIVE_INFINITY
      for (const box_ of quoteBoxes) {
        minX = Math.min(minX, box_[0])
        minY = Math.min(minY, box_[1])
        maxX = Math.max(maxX, box_[0] + box_[2])
        maxY = Math.max(maxY, box_[1] + box_[3])
      }
      quoteBounds = [minX, minY, maxX - minX, maxY - minY]
    }
    return (
      <g key={mark.id} opacity={opacity}>
        {quoteBoxes !== undefined ? (
          <>
            {quoteBoxes.map((quoteBox, quoteIndex) => (
              <g key={`${mark.id}-q${quoteIndex}`}>
                <rect x={quoteBox[0]} y={quoteBox[1]} width={quoteBox[2]} height={quoteBox[3]}
                  fill={mark.color} fillOpacity={0.16} />
                <line x1={quoteBox[0]} y1={quoteBox[1] + quoteBox[3]}
                  x2={quoteBox[0] + quoteBox[2]} y2={quoteBox[1] + quoteBox[3]}
                  stroke={mark.color} strokeWidth={2} strokeLinecap="round" />
                <rect x={quoteBox[0]} y={quoteBox[1]} width={quoteBox[2]} height={quoteBox[3]}
                  fill="transparent" style={{ pointerEvents: 'all', cursor: 'pointer' }}
                  onPointerDown={(event) => { event.stopPropagation(); props.onSelect(mark.id) }}
                  onDoubleClick={(event) => { event.stopPropagation(); props.onRemove(mark.id) }} />
              </g>
            ))}
            {emphasized ? (
              <rect x={quoteBounds[0] - 4} y={quoteBounds[1] - 4} width={quoteBounds[2] + 8} height={quoteBounds[3] + 8}
                rx={4} fill="none" stroke="#4c8dff" strokeWidth={1} strokeDasharray={selected ? '4 3' : '2 3'}
                opacity={selected ? 1 : 0.55} />
            ) : null}
          </>
        ) : path === undefined ? null : (
          <>
            <path d={path} fill="none" stroke="#ffffff" strokeWidth={STROKE_WIDTH + 2.5}
              strokeLinecap="round" strokeLinejoin="round" />
            <path d={path} fill="none" stroke={mark.color} strokeWidth={STROKE_WIDTH}
              strokeLinecap="round" strokeLinejoin="round" />
            {isDraft ? null : (
              <path d={path} fill="none" stroke="transparent" strokeWidth={HIT_WIDTH}
                style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                onPointerDown={(event) => { event.stopPropagation(); props.onSelect(mark.id) }}
                onDoubleClick={(event) => { event.stopPropagation(); props.onRemove(mark.id) }} />
            )}
            {emphasized ? (
              <path d={path} fill="none" stroke="#4c8dff" strokeWidth={1}
                strokeDasharray={selected ? '4 3' : '2 3'} opacity={selected ? 1 : 0.55} />
            ) : null}
          </>
        )}
        {box === undefined ? null : (
          <>
            <rect x={box.x - 4} y={box.y - TEXT_FONT_SIZE} width={box.width} height={box.height} rx={3}
              fill="#ffffff" stroke={mark.color} strokeWidth={1} />
            <text x={box.x} y={box.y} fontFamily={MARK_FONT_STACK} fontSize={TEXT_FONT_SIZE} fill={mark.color}>
              {box.text}
            </text>
            {/* No draft guard here: a box needs a label, and a draft has none. */}
            <rect x={box.x - 6} y={box.y - TEXT_FONT_SIZE - 2} width={box.width + 4} height={box.height + 4}
              fill="transparent" style={{ pointerEvents: 'all', cursor: 'pointer' }}
              onPointerDown={(event) => { event.stopPropagation(); props.onSelect(mark.id) }}
              onDoubleClick={(event) => { event.stopPropagation(); props.onRemove(mark.id) }} />
            {emphasized ? (
              <rect x={box.x - 6} y={box.y - TEXT_FONT_SIZE - 2} width={box.width + 4} height={box.height + 4}
                fill="none" stroke="#4c8dff" strokeWidth={1} strokeDasharray={selected ? '4 3' : '2 3'}
                opacity={selected ? 1 : 0.55} />
            ) : null}
          </>
        )}
        {isDraft ? null : (
          <g className="da-badge" pointerEvents="none">
            <circle cx={badgeX} cy={badgeY} r={BADGE_RADIUS} fill={mark.color} stroke="#ffffff" strokeWidth={2} />
            <text x={badgeX} y={badgeY} textAnchor="middle" dominantBaseline="central"
              fontFamily={MARK_FONT_STACK} fontSize={11} fontWeight={700} fill="#ffffff">
              {markNumber(mark, index)}
            </text>
          </g>
        )}
      </g>
    )
  }

  const hover = props.pickHover
  let hoverLayer: ReactNode = null
  if (hover !== undefined && hover !== null) {
    const [x, y, w, h] = hover.bbox
    const labelWidth = Math.min(Math.max(48, hover.label.length * 12 + 14), Math.max(48, width - 4))
    const labelX = Math.min(Math.max(x, 2), Math.max(2, width - labelWidth - 2))
    const labelY = y >= 24 ? y - 22 : y + h + 2
    hoverLayer = (
      <g className="da-pick-hover" pointerEvents="none">
        <rect x={x} y={y} width={w} height={h} rx={3}
          fill="rgba(37,99,235,0.10)" stroke="#2563eb" strokeWidth={1.6} />
        <rect x={labelX} y={labelY} width={labelWidth} height={20} rx={4} fill="#2563eb" />
        <text x={labelX + 6} y={labelY + 14} fontFamily={MARK_FONT_STACK} fontSize={12} fontWeight={600} fill="#ffffff">
          {hover.label}
        </text>
      </g>
    )
  }

  return (
    <svg
      className="da-overlay"
      data-da-overlay=""
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      data-tool={tool}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={finish}
      onPointerCancel={finish}
      onClick={() => { if (tool === 'select') props.onSelect(null) }}
    >
      {marks.map((mark, index) => renderMark(mark, false, index))}
      {draft === null ? null : renderMark(draft, true, 0)}
      {hoverLayer}
    </svg>
  )
}
