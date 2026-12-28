/**
 * The drawing surface.
 *
 * It renders the marks over the figure and turns pointer input into marks. Every
 * shape is committed as a mark the parent owns; the component keeps only the mark
 * currently being drawn. Coordinates are always figure pixels, so the same mark
 * means the same thing at any zoom or pane width.
 * @module dsh-annotator/client/Canvas
 */
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import type { AnnotationMark, FigureBox, FigurePoint, MarkAnchor, MarkWidth } from '../shared/annotation'
import { markNumber } from '../shared/annotation'
import { anchorAtPoint } from './figure-dom'
import { BADGE_RADIUS, applyEdit, badgeCenter, canMove, clampHandleRadius, markHandles, type EditTarget } from './mark-geometry'
import { MARK_FONT_STACK, HIGHLIGHT_OPACITY, MASK_FILL, markPathData, rectBox, textMarkBox, widthOf } from './render'

/** Tools the toolbar can activate. */
export type Tool = 'select' | 'pick' | 'quote' | 'arrow' | 'rect' | 'ellipse' | 'highlight' | 'mask' | 'pen' | 'text'

/** Hit width of an invisible selection stroke, in figure pixels. */
const HIT_WIDTH = 14

/** Minimum distance between recorded freehand samples, in figure pixels. */
const PEN_SAMPLE_STEP = 3

/** How long a freshly added badge carries its entry animation. */
const BADGE_POP_MS = 320

/** Whether the reader asked the platform to suppress motion. */
function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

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
  /** Width tier for a mark being drawn; defaults to `mid`. */
  readonly markWidth?: MarkWidth | undefined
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
  /** Commit one select-mode drag as a single edit. */
  readonly onEdit: (mark: AnnotationMark, action: EditAction) => void
}

/** What kind of select-mode edit finished. */
export type EditAction = 'move' | 'resize' | 'bend'

/** One select-mode drag in progress. */
interface EditState {
  /** Mark as it stood before the drag began. */
  readonly before: AnnotationMark
  /** Latest preview of the edited mark. */
  readonly mark: AnnotationMark
  /** What the drag is changing. */
  readonly target: EditTarget
  /** Figure point where the drag began. */
  readonly origin: FigurePoint
  /** Whether the pointer has travelled past the drag threshold. */
  readonly moved: boolean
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
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [viewScale, setViewScale] = useState(1)
  const [edit, setEdit] = useState<EditState | null>(null)
  // A drag ends with a click whose target is the captured surface; that click
  // must not clear the selection the drag was editing.
  const suppressClick = useRef(false)
  const [popId, setPopId] = useState<string | null>(null)
  const popTimer = useRef<number | null>(null)
  useEffect(() => () => {
    if (popTimer.current !== null) window.clearTimeout(popTimer.current)
  }, [])

  /** Start the fresh-badge pop animation unless reduced motion is requested. */
  const popBadge = (id: string): void => {
    if (prefersReducedMotion()) return
    setPopId(id)
    if (popTimer.current !== null) window.clearTimeout(popTimer.current)
    popTimer.current = window.setTimeout(() => {
      popTimer.current = null
      setPopId(null)
    }, BADGE_POP_MS)
  }

  /** Convert one client point on the overlay to figure pixels. */
  const toFigureAt = (node: SVGSVGElement, clientX: number, clientY: number): FigurePoint => {
    const rect = node.getBoundingClientRect()
    // A collapsed pane reports a zero-size box; treating it as 1:1 keeps a drag
    // from committing infinite coordinates.
    const scaleX = rect.width === 0 ? 1 : width / rect.width
    const scaleY = rect.height === 0 ? 1 : height / rect.height
    if (rect.width > 0 && width > 0) {
      const nextScale = rect.width / width
      if (nextScale !== viewScale) setViewScale(nextScale)
    }
    return [
      (clientX - rect.left) * scaleX,
      (clientY - rect.top) * scaleY,
    ]
  }

  /** Convert one pointer event to figure pixels. */
  const toFigure = (event: ReactPointerEvent<SVGSVGElement>): FigurePoint =>
    toFigureAt(event.currentTarget, event.clientX, event.clientY)

  /** Start selecting or editing a mark through its hit area or handle. */
  const beginDrag = (event: ReactPointerEvent<SVGElement>, mark: AnnotationMark, target: EditTarget): void => {
    event.stopPropagation()
    if (tool !== 'select' || !canMove(mark)) {
      props.onSelect(mark.id)
      return
    }
    event.preventDefault()
    props.onSelect(mark.id)
    const svg = svgRef.current as SVGSVGElement
    if (typeof svg.setPointerCapture === 'function' && event.pointerId !== undefined) svg.setPointerCapture(event.pointerId)
    setEdit({
      before: mark,
      mark,
      target,
      origin: toFigureAt(svg, event.clientX, event.clientY),
      moved: false,
    })
  }

  /** Name the edit action a finished drag performed. */
  const actionFor = (target: EditTarget): EditAction => {
    if (target === 'move') return 'move'
    return target === 'mid' ? 'bend' : 'resize'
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
    suppressClick.current = false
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
      popBadge(mark.id)
      return
    }
    drawing.current = true
    if (typeof event.currentTarget.setPointerCapture === 'function' && event.pointerId !== undefined) {
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    // A drag-shaped mark needs its two corners from the start; a freehand stroke
    // starts as the single sample it is, so no duplicate point enters the path.
    const freehand = tool === 'pen' || tool === 'highlight'
    const seed: FigurePoint[] = freehand ? [point] : [point, point]
    setDraft({ id: nextMarkId(), kind: tool, color, points: seed, w: props.markWidth ?? 'mid' })
  }

  const move = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (edit !== null) {
      const point = toFigure(event)
      if (!edit.moved && Math.hypot(point[0] - edit.origin[0], point[1] - edit.origin[1]) < 2) return
      const updated = applyEdit(edit.before, edit.target, edit.origin, point, event.shiftKey)
      setEdit({ ...edit, mark: updated, moved: true })
      return
    }
    if (!drawing.current || draft === null) return
    const point = toFigure(event)
    if (draft.kind === 'pen' || draft.kind === 'highlight') {
      const last = draft.points[draft.points.length - 1]
      if (last !== undefined && Math.hypot(point[0] - last[0], point[1] - last[1]) < PEN_SAMPLE_STEP) return
      setDraft({ ...draft, points: [...draft.points, point] })
      return
    }
    setDraft({ ...draft, points: [draft.points[0] as FigurePoint, point] })
  }

  const finish = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (edit !== null) {
      const svg = svgRef.current as SVGSVGElement
      if (typeof svg.hasPointerCapture === 'function'
        && event.pointerId !== undefined
        && svg.hasPointerCapture(event.pointerId)) {
        svg.releasePointerCapture(event.pointerId)
      }
      setEdit(null)
      if (edit.moved) {
        suppressClick.current = true
        props.onEdit(edit.mark, actionFor(edit.target))
      }
      return
    }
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
    if (draft.kind !== 'pen' && draft.kind !== 'highlight' && Math.hypot(last[0] - first[0], last[1] - first[1]) < 4) return
    const base: AnnotationMark = { ...draft }
    const anchor = props.anchorForMark?.(base) ?? anchorFor(event, last)
    const mark: AnnotationMark = anchor === undefined ? base : { ...base, anchor }
    props.onAdd(mark)
    // Selecting the new mark puts the note box on it, so the sentence that makes
    // the mark actionable can be typed without a second gesture.
    props.onSelect(mark.id)
    popBadge(mark.id)
  }

  const renderMark = (mark: AnnotationMark, isDraft: boolean, index: number): ReactNode => {
    const path = markPathData(mark)
    const spec = widthOf(mark)
    // Only the text tool draws its note on the figure; a stroke mark's note lives
    // in the tray and the inline composer, so long sentences stay readable.
    const box = mark.kind === 'text' ? textMarkBox(mark) : undefined
    const maskBox = mark.kind === 'mask' && mark.points[0] !== undefined && mark.points[1] !== undefined
      ? rectBox(mark.points[0], mark.points[1])
      : undefined
    const selected = props.selectedId === mark.id
    const hovered = props.hoveredId === mark.id
    const emphasized = selected || hovered
    const [badgeX, badgeY] = badgeCenter(mark, width, height)
    const opacity = isDraft ? 0.75 : mark.status === 'resolved' ? 0.35 : 1
    const anchor = mark.anchor
    const handles = selected && !isDraft ? markHandles(mark) : []
    const handleRadius = clampHandleRadius(viewScale)
    const hitProps = {
      onPointerDown: (event: ReactPointerEvent<SVGElement>) => { beginDrag(event, mark, 'move') },
      onDoubleClick: (event: ReactMouseEvent<SVGElement>) => {
        event.stopPropagation()
        setEdit(null)
        props.onRemove(mark.id)
      },
    }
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
                  {...hitProps} />
              </g>
            ))}
            {emphasized ? (
              <rect x={quoteBounds[0] - 4} y={quoteBounds[1] - 4} width={quoteBounds[2] + 8} height={quoteBounds[3] + 8}
                rx={4} fill="none" stroke="#4c8dff" strokeWidth={1} strokeDasharray={selected ? '4 3' : '2 3'}
                opacity={selected ? 1 : 0.55} />
            ) : null}
          </>
        ) : mark.kind === 'mask' ? (maskBox === undefined ? null : (
          <>
            <rect x={maskBox[0]} y={maskBox[1]} width={maskBox[2]} height={maskBox[3]} fill={MASK_FILL}
              opacity={isDraft ? 0.6 : 1} />
            {isDraft ? (
              <rect x={maskBox[0]} y={maskBox[1]} width={maskBox[2]} height={maskBox[3]}
                fill="none" stroke={mark.color} strokeWidth={1.5} strokeDasharray="4 3" />
            ) : (
              <>
                <rect x={maskBox[0]} y={maskBox[1]} width={maskBox[2]} height={maskBox[3]}
                  fill="transparent" style={{ pointerEvents: 'all', cursor: 'pointer' }}
                  {...hitProps} />
                {emphasized ? (
                  <rect x={maskBox[0] - 4} y={maskBox[1] - 4} width={maskBox[2] + 8} height={maskBox[3] + 8}
                    rx={4} fill="none" stroke="#4c8dff" strokeWidth={1} strokeDasharray={selected ? '4 3' : '2 3'}
                    opacity={selected ? 1 : 0.55} />
                ) : null}
              </>
            )}
          </>
        )) : mark.kind === 'highlight' ? (path === undefined ? null : (
          <>
            <path d={path} fill="none" stroke={mark.color} strokeWidth={spec.hl}
              strokeLinecap="round" strokeLinejoin="round" opacity={HIGHLIGHT_OPACITY}
              style={{ mixBlendMode: 'multiply' }} />
            {isDraft ? null : (
              <>
                <path d={path} fill="none" stroke="transparent" strokeWidth={HIT_WIDTH}
                  style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                  {...hitProps} />
                {emphasized ? (
                  <path d={path} fill="none" stroke="#4c8dff" strokeWidth={1}
                    strokeDasharray={selected ? '4 3' : '2 3'} opacity={selected ? 1 : 0.55} />
                ) : null}
              </>
            )}
          </>
        )) : path === undefined ? null : (
          <>
            <path d={path} fill="none" stroke="#ffffff" strokeWidth={spec.stroke + 2.5}
              strokeLinecap="round" strokeLinejoin="round" />
            <path d={path} fill="none" stroke={mark.color} strokeWidth={spec.stroke}
              strokeLinecap="round" strokeLinejoin="round" />
            {isDraft ? null : (
              <path d={path} fill="none" stroke="transparent" strokeWidth={HIT_WIDTH}
                style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                {...hitProps} />
            )}
            {emphasized ? (
              <path d={path} fill="none" stroke="#4c8dff" strokeWidth={1}
                strokeDasharray={selected ? '4 3' : '2 3'} opacity={selected ? 1 : 0.55} />
            ) : null}
          </>
        )}
        {box === undefined ? null : (
          <>
            <rect x={box.x - 4} y={box.y - spec.text} width={box.width} height={box.height} rx={3}
              fill="#ffffff" stroke={mark.color} strokeWidth={1} />
            <text x={box.x} y={box.y} fontFamily={MARK_FONT_STACK} fontSize={spec.text} fill={mark.color}>
              {box.text}
            </text>
            {/* No draft guard here: a box needs a label, and a draft has none. */}
            <rect x={box.x - 6} y={box.y - spec.text - 2} width={box.width + 4} height={box.height + 4}
              fill="transparent" style={{ pointerEvents: 'all', cursor: 'pointer' }}
              {...hitProps} />
            {emphasized ? (
              <rect x={box.x - 6} y={box.y - spec.text - 2} width={box.width + 4} height={box.height + 4}
                fill="none" stroke="#4c8dff" strokeWidth={1} strokeDasharray={selected ? '4 3' : '2 3'}
                opacity={selected ? 1 : 0.55} />
            ) : null}
          </>
        )}
        {handles.map(({ handle, point }) => (
          <circle key={handle} className="da-handle" data-handle={handle}
            cx={point[0]} cy={point[1]} r={handleRadius}
            fill="#ffffff" stroke="#4c8dff" strokeWidth={1.5}
            style={{ pointerEvents: 'all', cursor: handle === 'mid' ? 'move' : 'grab' }}
            onPointerDown={(event) => { beginDrag(event, mark, handle) }} />
        ))}
        {isDraft ? null : (
          <g className={`da-badge${popId === mark.id ? ' da-badge-pop' : ''}`} pointerEvents="none">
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

  const shown = edit === null ? marks : marks.map(mark => (mark.id === edit.mark.id ? edit.mark : mark))

  return (
    <svg
      ref={svgRef}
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
      onClick={(event) => {
        if (tool !== 'select' || event.target !== event.currentTarget) return
        if (suppressClick.current) {
          suppressClick.current = false
          return
        }
        props.onSelect(null)
      }}
    >
      {shown.map((mark, index) => renderMark(mark, false, index))}
      {draft === null ? null : renderMark(draft, true, 0)}
      {hoverLayer}
    </svg>
  )
}
