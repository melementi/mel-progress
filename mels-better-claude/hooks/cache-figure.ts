// The desktop footer's prompt cache figure, worded and coloured as the terminal's status line shows it: `● 47m` while the
// conversation is still cached (green, yellow near the end, red at the last), `○ cold` once the next message pays for it again.
// The status line also counts the misses; what the engine tells a mod has no such count, so there is none here.
import type { SessionPromptCache } from 'claude-code'

import type { CacheFigure } from '../types'

const MINUTE = 60_000

export function cacheFigure(c: Pick<SessionPromptCache, 'isWarm' | 'expiresAt' | 'ttl'> | null | undefined, now: number): CacheFigure | null {
  // nothing before the first response
  if (!c) return null
  const left = c.expiresAt === undefined ? 0 : c.expiresAt - now
  if (left <= 0) return { text: '○ cold' }
  const color = left > (c.ttl === '5m' ? 2 : 10) * MINUTE ? 'success' : left > 2 * MINUTE ? 'warning' : 'error'
  // in the last minute steps of ten seconds: each new text draws the footer again
  return { text: `● ${left >= MINUTE ? `${Math.floor(left / MINUTE)}m` : `${Math.ceil(left / 10_000) * 10}s`}`, color }
}
