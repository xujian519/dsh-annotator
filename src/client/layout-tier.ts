/**
 * Which layout a right-sidebar pane width gets.
 *
 * The DSH right column can be dragged between 300px and 70% of the frame, split
 * into narrower panes, or expanded to fullscreen. One pure rule decides the
 * four tiers the annotator renders in, so the component never re-checks widths.
 * @module dsh-annotator/client/layout-tier
 */

/** Layout tier of one annotator body. */
export type PaneTier = 'full' | 'compact' | 'tiny' | 'rail'

/**
 * Resolve one pane width to its layout tier.
 * @param width - annotator body width in CSS pixels (must be positive).
 * @returns `rail` at 820px and above, `full` at 560px, `compact` at 460px, else `tiny`.
 */
export function paneTier(width: number): PaneTier {
  if (width >= 820) return 'rail'
  if (width >= 560) return 'full'
  if (width >= 460) return 'compact'
  return 'tiny'
}
