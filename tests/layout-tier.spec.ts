/** Pane-width tier rule: 300–70% right sidebar widths map to four layouts. */
import { describe, expect, it } from 'vitest'
import { paneTier } from '../src/client/layout-tier'

describe('pane tiers', () => {
  it('maps the right sidebar width range to tiny, compact, full and rail', () => {
    expect(paneTier(300)).toBe('tiny')
    expect(paneTier(459)).toBe('tiny')
    expect(paneTier(460)).toBe('compact')
    expect(paneTier(559)).toBe('compact')
    expect(paneTier(560)).toBe('full')
    expect(paneTier(819)).toBe('full')
    expect(paneTier(820)).toBe('rail')
    expect(paneTier(1440)).toBe('rail')
  })
})
