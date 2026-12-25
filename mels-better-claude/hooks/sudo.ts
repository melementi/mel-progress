import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { SudoState } from '../types'

// The footer's sudo figure, for a computer that gives out passwordless sudo for a time: whether it is granted now, and for
// how long. Off until the computer's own file says where to look (README, "Sudo status"). It only looks: the grant
// file's presence and the time its removal timer fires, neither of which needs sudo. It never runs sudo, so it leaves
// nothing in the sudo log and cannot grant, extend or revoke.

// ~/.claude/mels-better-claude.json: { "sudo": { "grant": "/path/of/the/grant", "timer": "name.timer" } }
const FILE = '/.claude/mels-better-claude.json'
// its name when the mod was mel-progress
const OLD_FILE = '/.claude/mel-progress.json'
export type SudoPlaces = { grant: string; timer: string }
export function sudoPlaces(text: string): SudoPlaces | null {
  try {
    const { grant, timer } = (JSON.parse(text) as { sudo?: Record<string, unknown> }).sudo ?? {}
    // the timer goes to a command as an argument: a unit's name and nothing else
    return typeof grant === 'string' && grant.startsWith('/') && typeof timer === 'string' && /^\w[\w.@-]{0,200}\.timer$/.test(timer) ? { grant, timer } : null
  } catch {
    return null
  }
}
const LOOK_MS = 5000
// a timer that was read is trusted this long while the grant file stays the same one
const TRUST_MS = 60_000

const sudo = atom({ plugin: 'mels-better-claude', key: 'sudo' } as const, null as SudoState | null)

export type SudoFigure = { text: string; color?: 'warning' | 'error' }

export function sudoFigure(s: SudoState | null): SudoFigure | null {
  if (s === null) return null
  if (s.kind === 'off') return { text: 'sudo off' }
  // a grant with no timer never ends by itself: the one state that needs the person
  if (s.kind === 'standing') return { text: 'sudo on, no timer', color: 'error' }
  return { text: `sudo ${s.left}`, color: 'warning' }
}

export function leftText(ms: number): string {
  const secs = Math.max(0, Math.ceil(ms / 1000))
  if (secs < 60) return `${secs}s`
  // rounded down, so the figure never promises more than is left
  const mins = Math.floor(secs / 60)
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`
}

// `systemctl list-timers --output=json`: when the timer fires next, in ms since the epoch; null when it is not there
export function timerEnd(json: string, timer: string): number | null {
  try {
    const list = JSON.parse(json) as { unit?: unknown; next?: unknown }[]
    const next = Array.isArray(list) ? list.find(x => x.unit === timer)?.next : undefined
    return typeof next === 'number' && next > 0 ? next / 1000 : null
  } catch {
    return null
  }
}

// undefined until the file was looked for, null without one
let places: SudoPlaces | null | undefined
let isLooking = false
let lookedAt = -Infinity
let grantedAt: number | null = null
let end: number | null = null
let readAt = -Infinity
// looks in a row that found a grant with no timer: the tool writes the file just before it starts the timer
let bare = 0
// a grant is there and its timer was never read: neither off nor any time can be said
let isUnread = false

export async function readSudo($: EngineInterface): Promise<SudoState | null> {
  return await read($, sudo)
}

async function look($: EngineInterface, at: SudoPlaces, now: number) {
  const grant = await $.fs.stat(at.grant).catch(() => null)
  if (grant === null) {
    grantedAt = null
    end = null
    bare = 0
    isUnread = false
    return
  }
  if (grant.mtimeMs === grantedAt && end !== null && now - readAt < TRUST_MS) return
  const ran = await $.process.run(['systemctl', 'list-timers', at.timer, '--output=json'], { timeoutMs: 3000 }).catch(() => null)
  // an answer that did not come says nothing about the timer: what was known stands
  if (ran === null || ran.exitCode !== 0) {
    isUnread = grantedAt === null
    return
  }
  isUnread = false
  grantedAt = grant.mtimeMs
  end = timerEnd(ran.stdout, at.timer)
  readAt = now
  bare = end === null ? bare + 1 : 0
}

// called every second: looks at the file every 5 s, and writes only when the words change
export async function tickSudo($: EngineInterface, now: number) {
  if (isLooking) return
  isLooking = true
  try {
    if (places === undefined) {
      const home = await $.env.get('HOME')
      places = home ? (sudoPlaces(await $.fs.read(home + FILE).catch(() => '')) ?? sudoPlaces(await $.fs.read(home + OLD_FILE).catch(() => ''))) : null
    }
    if (places === null) return
    if (now - lookedAt >= LOOK_MS) {
      lookedAt = now
      await look($, places, now)
    }
    let next: SudoState | null
    if (isUnread) next = null
    else if (grantedAt === null) next = { kind: 'off' }
    else if (end !== null) next = { kind: 'on', left: leftText(end - now) }
    else if (bare >= 2) next = { kind: 'standing' }
    else return
    if (JSON.stringify(next) !== JSON.stringify(await read($, sudo))) await update($, sudo, () => next)
  } finally {
    isLooking = false
  }
}
