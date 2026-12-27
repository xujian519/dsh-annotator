/**
 * Element diagnostics: optional class, computed-style and hierarchy facts about
 * the element an anchor landed on. They are captured into the in-memory anchor
 * but kept out of stored files and messages unless the reader opts in.
 * @module dsh-annotator/client/element-diagnostics
 */
import type { AnchorDiagnostics } from '../shared/annotation'

/** Most class tokens kept from one element. */
export const DIAGNOSTIC_CLASS_LIMIT = 12

/** Most ancestor descriptors kept in one hierarchy. */
export const DIAGNOSTIC_HIERARCHY_LIMIT = 8

/** Most class names one hierarchy descriptor shows. */
const DIAGNOSTIC_HIERARCHY_CLASSES = 2

/** Longest single diagnostic value, in characters. */
export const DIAGNOSTIC_VALUE_LIMIT = 120

/** Computed style properties captured for diagnostics. */
const DIAGNOSTIC_STYLES = [
  'display',
  'position',
  'color',
  'background-color',
  'font-size',
  'font-weight',
  'line-height',
  'text-align',
] as const

/** Elements whose tag ends an ancestor walk; the chain starts at one of these. */
const HIERARCHY_ROOTS = new Set(['body', 'svg', 'html'])

/** Normalize one diagnostic value to a single clipped line. */
function clip(value: string): string {
  return value.trim().replace(/\s+/g, ' ').slice(0, DIAGNOSTIC_VALUE_LIMIT)
}

/** Describe one element as `tag#id.class1.class2`, for a hierarchy step. */
function describeElement(element: Element): string {
  const id = element.id === '' ? '' : `#${element.id}`
  const classes = Array.from(element.classList).slice(0, DIAGNOSTIC_HIERARCHY_CLASSES)
  const suffix = classes.length === 0 ? '' : `.${classes.join('.')}`
  return `${element.tagName.toLowerCase()}${id}${suffix}`
}

/**
 * Capture the optional diagnostics of one element.
 * @param element - the element the anchor landed on.
 * @returns classes, selected computed styles and the ancestor chain to the element.
 */
export function diagnosticsForElement(element: Element): AnchorDiagnostics {
  const classes = Array.from(element.classList)
    .slice(0, DIAGNOSTIC_CLASS_LIMIT)
    .map(clip)
  const view = element.ownerDocument.defaultView
  const styles: string[] = []
  if (view !== null) {
    const computed = view.getComputedStyle(element)
    for (const property of DIAGNOSTIC_STYLES) {
      const value = clip(computed.getPropertyValue(property))
      if (value !== '') styles.push(`${property}: ${value}`)
    }
  }
  const chain: Element[] = []
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    chain.unshift(node)
    if (HIERARCHY_ROOTS.has(node.tagName.toLowerCase())) break
  }
  const hierarchy = chain.slice(-DIAGNOSTIC_HIERARCHY_LIMIT).map(describeElement).map(clip)
  return { classes, styles, hierarchy }
}
