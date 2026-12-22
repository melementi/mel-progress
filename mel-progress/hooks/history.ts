import type { Past } from '../types'

// What this computer's own finished steps and agents took: the best guide to the next ones. Kept in the plugin's store
// (register.tsx), a few hundred of each, titles only. Pure, so a plugin test can read it.

export const PAST_MAX = 300
export const TEXT_MAX = 240

const words = new Map<string, ReadonlySet<string>>()
export function wordsIn(title: string): ReadonlySet<string> {
  const held = words.get(title)
  if (held) return held
  if (words.size > 2000) words.clear()
  const v = new Set(title.toLowerCase().match(/\p{L}[\p{L}\p{N}]{2,}/gu) ?? [])
  words.set(title, v)
  return v
}
// how much two titles have in common, 0 to 1
export function likeness(a: string, b: string): number {
  const x = wordsIn(a)
  const y = wordsIn(b)
  if (x.size === 0 || y.size === 0) return 0
  let both = 0
  for (const w of x) if (y.has(w)) both++
  return both / (x.size + y.size - both)
}

// the list with what is new in it; `i` (when it began) tells one from another, as several sessions write to one store. A job
// that went on after it was finished takes its own place; agents may begin at one moment, so their titles count too
export function withPast(list: readonly Past[], more: readonly Past[], isJob = false): Past[] {
  const isSame = (a: Past, b: Past) => a.i === b.i && (isJob || a.t === b.t)
  return [...list.filter(q => !more.some(p => isSame(p, q))), ...more].slice(-PAST_MAX)
}
const isPast = (p: unknown): p is Past => {
  const v = p as Past | null
  return v !== null && typeof v === 'object' && typeof v.t === 'string' && Number.isFinite(v.s) && v.s > 0 && (v.k === undefined || typeof v.k === 'string') && (v.u === undefined || (Number.isFinite(v.u) && v.u > 0))
}
// a stored value of any shape
export function asKnown(v: unknown): Known {
  const held = (v !== null && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const list = (x: unknown) => (Array.isArray(x) ? x.filter(isPast).slice(-PAST_MAX) : [])
  return { jobs: list(held.jobs), agents: list(held.agents) }
}

// what is known, set by register.tsx when the store was read and as things finish
export type Known = { jobs: readonly Past[]; agents: readonly Past[] }
let known: Known = { jobs: [], agents: [] }
export const setKnown = (k: Known) => void (known = k)
export const getKnown = (): Known => known

// how long jobs like this one took against what the words of their steps said, 1 while nothing alike is known
const JOB_PRIOR = 0.3
const PACE: [number, number] = [1 / 3, 3]
export function jobPace(text: string): number {
  let sum = 0
  let weight = JOB_PRIOR
  for (const p of known.jobs) {
    const like = p.u ? likeness(p.t, text) : 0
    if (like < 0.1 || !p.u) continue
    sum += like * Math.log(p.s / p.u)
    weight += like
  }
  return Math.max(PACE[0], Math.min(PACE[1], Math.exp(sum / weight)))
}

// what an agent that has run t seconds usually still needs: the middle one of those that got this far, the general ones
// (runs) counting as RUNS_WEIGHT together, this computer's own by how alike they are
const RUNS_WEIGHT = 4
export function agentUsual(runs: readonly number[], title: string, family: string, t: number): number {
  const longer = runs.filter(d => d > t + 3).map((d): [number, number] => [d, RUNS_WEIGHT / runs.length])
  for (const p of known.agents) if (p.s > t + 3) longer.push([p.s, 0.05 + (p.k === family ? 0.1 : 0) + 2 * likeness(p.t, title)])
  if (longer.length < 3) return Math.max(60, t / 2)
  longer.sort((a, b) => a[0] - b[0])
  const half = longer.reduce((n, [, w]) => n + w, 0) / 2
  let at = 0
  for (const [d, w] of longer) if ((at += w) >= half) return d - t
  return Math.max(60, t / 2)
}

// the few past ones most like a title, for Haiku to go by
export function likeIt(past: readonly Past[], title: string, max: number): Past[] {
  return past
    .map((p, i) => ({ p, i, like: likeness(p.t, title) }))
    .filter(x => x.like >= 0.2)
    .sort((a, b) => b.like - a.like || b.i - a.i)
    .slice(0, max)
    .map(x => x.p)
}
