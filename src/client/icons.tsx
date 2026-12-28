/**
 * Inline icon set for the annotator UI.
 *
 * Icons travel inside the single client bundle: the plugin route cannot serve
 * static assets, so every glyph is inline SVG on `currentColor`.
 * @module dsh-annotator/client/icons
 */
import type { ReactNode } from 'react'

/** Every icon the annotator chrome draws. */
export type IconName =
  | 'view' | 'annotate' | 'select' | 'pick' | 'quote' | 'arrow' | 'rect' | 'ellipse' | 'highlight' | 'mask' | 'pen' | 'text'
  | 'width'
  | 'undo' | 'redo' | 'more' | 'minus' | 'plus' | 'fit'
  | 'copy' | 'save' | 'send' | 'check' | 'alert' | 'pin' | 'checkCircle' | 'rotate'
  | 'chevronDown' | 'chevronUp' | 'trash' | 'x' | 'keyboard' | 'target' | 'panel' | 'diagnose'
  | 'sheet' | 'file' | 'image'

/** Paths for one icon, in a 24×24 stroke grid. */
const GLYPHS: Record<IconName, ReactNode> = {
  view: <><path d="M2.5 12s3.5-6.8 9.5-6.8S21.5 12 21.5 12s-3.5 6.8-9.5 6.8S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>,
  annotate: <path d="M12.5 19.5H21M16.4 3.9a2.2 2.2 0 0 1 3.1 3.1L8.2 18.3 4 19.4l1.1-4.2z" />,
  select: <path d="M5 3.5l6.2 16 2.4-6.1 6.2-2.4z" />,
  pick: <><circle cx="12" cy="12" r="7.5" /><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" /></>,
  quote: <><path d="M9.5 11H5.2a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4.3a1 1 0 0 1 1 1v5.6c0 2.4-1.4 3.9-3.7 4.9" /><path d="M19.8 11h-4.3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4.3a1 1 0 0 1 1 1v5.6c0 2.4-1.4 3.9-3.7 4.9" /></>,
  arrow: <path d="M7 17L17 7M8.5 7H17v8.5" />,
  rect: <rect x="4" y="4" width="16" height="16" rx="2.2" />,
  ellipse: <circle cx="12" cy="12" r="8" />,
  highlight: <><path d="M4 17l7.5-7.5 3 3L7 20H4z" /><path d="M13 8l3 3" /><path d="M10 20h10" /></>,
  mask: <rect x="4" y="6" width="16" height="12" rx="2" fill="currentColor" stroke="none" />,
  width: <path d="M4 7h16M4 12h16M4 17h16" />,
  pen: <><path d="M12.5 19.5H21" /><path d="M16.4 3.9a2.2 2.2 0 0 1 3.1 3.1L8.2 18.3 4 19.4l1.1-4.2z" /></>,
  text: <path d="M4.5 7V5h15v2M12 5v14M9 19h6" />,
  undo: <path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />,
  redo: <path d="M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" />,
  more: <><circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none" /></>,
  minus: <path d="M5.5 12h13" />,
  plus: <path d="M12 5.5v13M5.5 12h13" />,
  fit: <path d="M8.5 3.5H5.5a2 2 0 0 0-2 2v3M15.5 3.5h3a2 2 0 0 1 2 2v3M8.5 20.5h-3a2 2 0 0 1-2-2v-3M15.5 20.5h3a2 2 0 0 0 2-2v-3" />,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4.2a1 1 0 0 1-1-1V4.3a1 1 0 0 1 1-1H15a1 1 0 0 1 1 1V5" /></>,
  save: <><path d="M19 20.5H5a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2h10.5l5 5v10a2 2 0 0 1-2 2z" /><path d="M7.5 3.5v5.5h7.5M7.5 20.5V14h9v6.5" /></>,
  send: <path d="M21 3L10.5 13.5M21 3l-6.5 18-4-7.5L3 9.5z" />,
  check: <path d="M5 12.5l4.4 4.4L19 7.3" />,
  checkCircle: <><circle cx="12" cy="12" r="8.5" /><path d="M8.3 12.2l2.6 2.6 4.8-5.5" /></>,
  rotate: <path d="M3.5 12a8.5 8.5 0 1 1 2.8 6.3M3.5 20.5v-4.6h4.6" />,
  alert: <><path d="M12 3.5l9.5 16.5h-19z" /><path d="M12 9.5v4.5M12 17h.01" /></>,
  pin: <><path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 1 0-13 0C5.5 15.4 12 21 12 21z" /><circle cx="12" cy="10" r="2.3" /></>,
  chevronDown: <path d="M6 9.5l6 6 6-6" />,
  chevronUp: <path d="M6 14.5l6-6 6 6" />,
  trash: <path d="M3.5 6.5h17M9 6.5V4.2h6v2.3M6.3 6.5l.9 13.3h9.6l.9-13.3M10 10.5v5.5M14 10.5v5.5" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  keyboard: <><rect x="2.5" y="6" width="19" height="12" rx="2.2" /><path d="M6.2 10h.01M10 10h.01M13.8 10h.01M17.6 10h.01M8 14.2h8" /></>,
  target: <><circle cx="12" cy="12" r="7.5" /><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" /></>,
  panel: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.2" /><path d="M3.5 14.5h17" /></>,
  diagnose: <><path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4" /><path d="M8.5 12h7M12 8.5v7" /></>,
  sheet: <><path d="M6.5 3.5h8L19 8v12.5H6.5z" /><path d="M14.5 3.5V8H19" /><path d="M9.5 12h6M9.5 15.5h6M9.5 8.5h2.5" /></>,
  file: <><path d="M14 2.8H6.5a2 2 0 0 0-2 2v14.4a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8.3z" /><path d="M14 2.8v5.5h5.5" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="2.2" /><circle cx="8.5" cy="9.5" r="1.6" /><path d="M21 15.5l-5-5-8.5 8.5" /></>,
}

/**
 * Draw one inline icon.
 * @param props.name - which glyph to draw.
 * @returns the icon element.
 */
export function Icon({ name }: { readonly name: IconName }): ReactNode {
  return (
    <svg className="da-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {GLYPHS[name]}
    </svg>
  )
}
