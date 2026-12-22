// The colour of each Claude model family, one table for every bar, row and pane: Opus purple, Sonnet green, Haiku orange,
// Fable red. No engine import, so a plugin test can read it. A bar at work or finished wears its model's colour; one that
// waits on the person or failed wears the state's (amber, red) with its ? or ✕, so a colour never says a state alone.

export type ModelFamily = 'opus' | 'sonnet' | 'haiku' | 'fable' | 'other'

const NAMED = ['opus', 'sonnet', 'haiku', 'fable'] as const

// from an id (claude-opus-5-6[1m]), an alias (sonnet, opusplan) or a display name; null where no model is known
export function familyOf(model: string | undefined): ModelFamily | null {
  const m = (model ?? '').trim().toLowerCase()
  if (m === '') return null
  return NAMED.find(f => m.includes(f)) ?? 'other'
}

// the fill and the pill: white on each reads at 4.5:1 or better, on the terminal's 4-bit colour too
export const MODEL_COLOR: Record<ModelFamily, string> = { opus: '#7858CA', sonnet: '#18883A', haiku: '#C2500A', fable: '#CB2A44', other: '#5C6F8A' }

// a word in the model's colour on an agent row's tint, at 4.5:1 or better on a dark and a light page
export const MODEL_WORD: Record<'dark' | 'light', Record<ModelFamily, string>> = {
  dark: { opus: '#9C85D8', sonnet: '#4FA569', haiku: '#E07B3C', fable: '#E8727F', other: '#8FA1BA' },
  light: { opus: '#6A4DB2', sonnet: '#157632', haiku: '#9E3F06', fable: '#B0203A', other: '#475970' },
}

// claude-haiku-4-5-20251001 -> haiku 4.5, claude-sonnet-4-20250514 -> sonnet 4 (a date is no minor version); an
// alias stays as given
export function modelName(m: string): string {
  const r = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(m)
  return r ? `${r[1]} ${r[2]}${r[3] ? '.' + r[3] : ''}` : m
}

// the one family all of a list runs on; null for an empty or a mixed list
export function sharedFamily(models: readonly (string | undefined)[]): ModelFamily | null {
  const all = new Set(models.map(familyOf))
  return all.size === 1 ? ([...all][0] ?? null) : null
}
