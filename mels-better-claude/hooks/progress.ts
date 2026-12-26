import type { AgentRun, Past, Plan, PlanStep, Scout } from '../types'
import { agentUsual, jobPace } from './history'
import { familyOf } from './models'
import { AGENTS_ID, SESSION_ID, TASKS_ID } from './tasklist'

// How far a bar and each agent is, by time and not by counting steps: time worked over time worked plus time left. Pure,
// so a plugin test can read it. The figures come from the author's own sessions (2026-12), 992 task lists and 1327
// agents. Looked at at any moment of their run, a list's share was off by about 17 points on average and an agent's by 16
// (each job counted once: 18 and 24; the estimate before 3.0: 17 and 23 for a list, a plain count of steps 34), the time
// left by a factor of 2 to 3. No look into the future does much better: the same words name jobs of one minute and twenty.

// a step's usual time in seconds by what its words say it does; its first word decides, else the first that is known
const KINDS: [number, RegExp][] = [
  [105, /\b(build|implement|create|develop|design|refactor|migrate|rewrite|rebuild|generate|port|draft|write|redesign)/i],
  [61, /\b(fix|debug|repair|solve|resolve|patch|correct|tune|improve|simplif)/i],
  [110, /\b(review|audit|analy[sz]e|study|investigate|research|map|inventory|survey|explore|understand|compare|plan|look|learn|assess)/i],
  [70, /\b(test|run|verify|validate|render|deploy|install|upgrade|benchmark|measure|smoke|restart|wait)/i],
  [69, /\b(read|check|find|locate|inspect|gather|get|see|list|open|search|confirm|identify|collect|trace)/i],
  [37, /\b(record|document|docs?|changelog|commit|push|merge|save|report|summar|snapshot|back|backup|clean|delete|remove|archive|note|send|tell|close|wrap|release|publish)/i],
  [58, /\b(add|apply|set|update|change|move|rename|edit|turn|switch|enable|disable|configure|show|make|put|replace|wire|connect|adjust|convert|draw)/i],
]
const OTHER = 69
export function wordSeconds(title: string): number {
  const first = title.trim().split(/\s+/)[0] ?? ''
  const byFirst = KINDS.find(([, r]) => first.search(r) === 0)
  if (byFirst) return byFirst[0]
  let best: { at: number; s: number } | null = null
  for (const [s, r] of KINDS) {
    const at = title.search(r)
    if (at >= 0 && (best === null || at < best.at)) best = { at, s }
  }
  return best?.s ?? OTHER
}

export const titleKey = (title: string) => title.trim().toLowerCase()
export const stepSeconds = wordSeconds
// a record's own value under a step's words: a step called "constructor" must not find the one every object has
export function ownOf<T>(rec: Record<string, T> | undefined, key: string): T | undefined {
  return rec && Object.hasOwn(rec, key) ? rec[key] : undefined
}

const isFinished = (st: PlanStep) => st.status === 'done' || st.status === 'skipped'
const stepsOf = (p: Plan) => p.stages.flatMap(s => s.steps)

// only a bar that follows a task list has steps that are checked off as they finish; a plan's goes by its count and the
// Agents bar by its agents' time
export const isTimed = (p: Plan) => p.id === SESSION_ID || p.id === TASKS_ID

// the time Claude has worked on the bar: waiting on the person and the time between turns are left out
export function workedMs(p: Plan, now: number): number {
  return Math.max(0, (p.endedAt ?? p.pausedAt ?? now) - p.startedAt - (p.pausedMs ?? 0))
}

// each finished step keeps how far into the work it ended; written once, as pauses after it must not move it
export function stampWork(p: Plan): Plan {
  if (!isTimed(p) || !stepsOf(p).some(st => st.doneAt !== undefined && st.workedAt === undefined)) return p
  const at = (doneAt: number) => Math.max(0, Math.min(doneAt, p.pausedAt ?? doneAt) - p.startedAt - (p.pausedMs ?? 0))
  return { ...p, stages: p.stages.map(s => ({ ...s, steps: s.steps.map(st => (st.doneAt !== undefined && st.workedAt === undefined ? { ...st, workedAt: at(st.doneAt) } : st)) })) }
}

// a bar's clock stops while nobody works on it and goes on after; the same bar when nothing changes
export function setPaused(p: Plan, isWorking: boolean, now: number): Plan {
  if (!isTimed(p) || p.state === 'done') return p
  if (!isWorking) return p.pausedAt == null ? { ...p, pausedAt: now } : p
  return p.pausedAt == null ? p : { ...p, pausedAt: null, pausedMs: (p.pausedMs ?? 0) + Math.max(0, now - p.pausedAt) }
}

// ---------- one agent ----------
// how long 1327 past agents ran, in seconds: every 40th part of them
const RUNS = [11, 14, 17, 21, 25, 30, 36, 43, 51, 61, 72, 82, 91, 101, 120, 136, 152, 169, 196, 216, 242, 275, 303, 337, 362, 399, 442, 500, 547, 621, 695, 807, 893, 982, 1130, 1237, 1465, 1735, 2202]
// Three rough guides each miss in their own way: what such work usually takes, Haiku's judgement, and the time already
// spent (a job looked at in its middle has about as much ahead as behind). A weighted geometric mean of them beats each
// one alone; the weights, the factors and the half minute are what fitted the past lists and agents
const HEAD_START_S = 30
type Weights = { factor: number; usual: number; told: number; spent: number }
const LIST: Weights = { factor: 0.85, usual: 0.4, told: 0.3, spent: 0.3 }
const AGENT: Weights = { factor: 1.15, usual: 0.4, told: 0.3, spent: 0.3 }
function blend(w: Weights, usual: number, told: number | null, spent: number): number {
  const u = Math.max(3, usual)
  return w.factor * u ** w.usual * Math.max(3, told ?? u) ** w.told * (spent + HEAD_START_S) ** w.spent
}
// a judgement grows old: the time since is taken off it, down to a quarter, since what has not ended yet was judged short
const aged = (s: number, since: number) => Math.max(s - Math.max(0, since), s / 4)

export type Share = { frac: number; left: number }
const isAtWork = (a: AgentRun) => (a.kind === 'teammate' && a.status ? a.status === 'running' : a.state === 'running' || a.state === 'waiting')
// how far one agent is and the ms it has left; an agent that ended is all the way, a resting teammate has no share
export function agentShare(a: AgentRun, now: number): Share | null {
  if (!isAtWork(a)) return a.state === 'done' && a.status !== 'idle' && a.status !== 'waiting' ? { frac: 1, left: 0 } : null
  const t = Math.max(0, now - a.startedAt) / 1000
  const left = blend(AGENT, agentUsual(RUNS, a.title, familyOf(a.model) ?? '', t), a.told ? aged(a.told.s, (now - a.told.at) / 1000) : null, t)
  return { frac: Math.min(0.99, t / (t + left)), left: left * 1000 }
}

// ---------- a bar ----------
// frac: the share done, 0 to 1; marks: where each step ends, as a share, in the order they finish; left: ms, null when
// there is no telling (a bar that goes by its count, a finished one); step: the same for the step at work, null without one
export type Progress = { frac: number; marks: number[]; left: number | null; step: Share | null }

// how much a pace seen on finished steps counts against the estimates, and its bounds
const TRUST_S = 120
const PACE: [number, number] = [0.25, 4]

// the mod's own bar: agents work side by side, so what is left is the longest of them, and the share is the time they ran
// over the time they will have run
function batchProgress(p: Plan, now: number): Progress {
  const parts = (p.agents ?? []).map(a => {
    const at = agentShare(a, now)
    const ran = Math.max(1000, (a.endedAt ?? now) - a.startedAt)
    return { ran, left: at?.left ?? 0, isOver: !isAtWork(a) }
  })
  if (parts.length === 0) return { frac: 0, marks: [], left: null, step: null }
  const total = parts.reduce((n, x) => n + x.ran + x.left, 0)
  const ran = parts.reduce((n, x) => n + x.ran, 0)
  const marks: number[] = []
  let at = 0
  for (const x of [...parts.filter(x => x.isOver), ...parts.filter(x => !x.isOver)]) marks.push((at += x.ran + x.left) / total)
  const left = Math.max(...parts.map(x => x.left))
  return { frac: Math.min(0.99, ran / total), marks, left: left > 0 ? left : null, step: null }
}

export function progressOf(p: Plan, now: number): Progress {
  const steps = stepsOf(p)
  const n = Math.max(1, steps.length)
  const evenly = steps.map((_, i) => (i + 1) / n)
  if (p.state === 'done') return { frac: 1, marks: evenly, left: null, step: null }
  if (p.id === AGENTS_ID) return batchProgress(p, now)
  const done = steps.filter(isFinished)
  if (!isTimed(p)) return { frac: Math.min(0.99, done.length / n), marks: evenly, left: null, step: null }
  const open = steps.filter(st => !isFinished(st))
  const current = open.find(st => st.status === 'active') ?? open[0]
  const rest = open.filter(st => st !== current)
  const worked = workedMs(p, now) / 1000
  const ends = done.map(st => Math.min(worked, (st.workedAt ?? 0) / 1000)).sort((a, b) => a - b)
  const spent = ends.at(-1) ?? 0
  const t = current ? worked - spent : 0
  // the usual time of such a step, at the pace of jobs like this one on this computer
  const pace0 = jobPace(jobText(p))
  const est = (st: PlanStep) => stepSeconds(st.title) * pace0
  const sum = (list: PlanStep[]) => list.reduce((s, st) => s + est(st), 0)
  // this list's own pace against the estimates; a step that runs over counts at once
  const paceOf = (took: number, meant: number) => Math.max(PACE[0], Math.min(PACE[1], (took + TRUST_S) / (meant + TRUST_S)))
  let pace = paceOf(spent, sum(done))
  if (current && t > est(current) * pace) pace = paceOf(spent + t, sum(done) + est(current))
  // what each open step still needs by its words and that pace, and by Haiku's last look; a step over its time goes on
  // for about half as long again: long ones run longer
  const usual = open.map(st => (st === current ? Math.max(est(st) * pace - t, t / 2) : est(st) * pace))
  const toldBy = (said: Scout['left'] | undefined) =>
    open.map(st => {
      const x = ownOf(said, titleKey(st.title))
      // a bar kept by an older version holds a bare number
      if (typeof x !== 'object') return null
      // looked at while it was the step at work, it has been worked on since; one that only waited then starts whole
      return st === current ? aged(x.s, worked - Math.max(x.at / 1000, spent)) : x.s
    })
  const own = toldBy(p.scout?.left)
  const jobs0 = toldBy(p.scout?.whole)
  const isTold = [...own, ...jobs0].some(s => s !== null)
  const total = (list: number[]) => list.reduce((a, b) => a + b, 0)
  const usualAll = Math.max(0.001, total(usual))
  // how much there is in all by the job's Haiku, how it divides by each step's own
  const byJob = open.map((_, i) => jobs0[i] ?? own[i] ?? usual[i] ?? 0)
  const byOwn = open.map((_, i) => own[i] ?? byJob[i] ?? 0)
  const toldAll = Math.max(0.001, total(byJob))
  const ownAll = Math.max(0.001, total(byOwn))
  const all = open.length === 0 ? 0 : blend(LIST, usualAll, isTold ? toldAll : null, worked)
  // each step's part of it: halfway between the two views of how the steps compare
  const lefts = usual.map((s, i) => all * (isTold ? (s / usualAll + (byOwn[i] ?? 0) / ownAll) / 2 : s / usualAll))
  // a step whose agents are still at work ends no sooner than the last of them
  const agents = Math.max(0, ...(p.agents ?? []).filter(isAtWork).map(a => (agentShare(a, now)?.left ?? 0) / 1000))
  const at0 = current ? open.indexOf(current) : -1
  const currentLeft = current ? Math.max(lefts[at0] ?? 0, agents) : 0
  const leftOf = (st: PlanStep) => lefts[open.indexOf(st)] ?? 0
  const left = currentLeft + rest.reduce((s, st) => s + leftOf(st), 0)
  // steps checked off in no time still count for something
  const credit = Math.max(spent, 0.3 * sum(done) * pace)
  const whole = Math.max(0.001, credit + t + left)
  const marks: number[] = []
  let at = 0
  done.forEach((_, i) => {
    const took = (ends[i] ?? 0) - (ends[i - 1] ?? 0)
    at += spent > 0 ? (took / spent) * credit : credit / done.length
    marks.push(at / whole)
  })
  if (current) marks.push((at += t + currentLeft) / whole)
  for (const st of rest) marks.push((at += leftOf(st)) / whole)
  return {
    frac: Math.min(0.99, (credit + t) / whole),
    marks,
    left: open.length > 0 ? left * 1000 : null,
    step: current ? { frac: Math.min(0.99, t / Math.max(0.001, t + currentLeft)), left: currentLeft * 1000 } : null,
  }
}

// the share never goes back while the list stays the same; the marks behind and ahead of it are drawn together with it
export function heldAt(x: Progress, floor: number): Progress {
  if (floor <= x.frac) return x
  const to = (m: number) => (x.frac <= 0 ? floor + m * (1 - floor) : m <= x.frac ? (m / x.frac) * floor : floor + ((m - x.frac) / (1 - x.frac)) * (1 - floor))
  return { ...x, frac: floor, marks: x.marks.map(to) }
}

// in whole minutes, at least one, with the hours before them from sixty on: "~6m left", "~1h 25m left"
export function leftText(ms: number | null): string {
  if (ms === null) return ''
  const m = Math.max(1, Math.round(ms / 60_000))
  return `~${m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`} left`
}
// the whole minutes shown go to another number only when the estimate is well past the half way to it, so the pill does not
// flicker between two
export function steadyLeft(ms: number | null, shown: number | null): number | null {
  if (ms === null) return null
  return shown !== null && shown > 0 && Math.abs(ms - shown) < 45_000 ? shown : Math.max(1, Math.round(ms / 60_000)) * 60_000
}

// the same in the few letters a small pill has: "~6m"
export const shortLeft = (ms: number) => leftText(ms).replace(' left', '')

// the words a job is known by
export const jobText = (p: Plan) => [p.title, ...titlesOf(p)].join(' ')

// what a bar has to teach the next ones (hooks/history.ts): the job once all its steps are done, and its agents that ended
// by themselves. A list checked off at once and an agent that failed or rests between its turns say nothing of time,
// nor does a remote one, whose end is a guess
const LEAST_S = 10
export function learnt(p: Plan): { jobs: Past[]; agents: Past[] } {
  const steps = stepsOf(p)
  const s = Math.round(workedMs(p, p.endedAt ?? 0) / 1000)
  const isJob = isTimed(p) && p.state === 'done' && p.endedAt !== null && steps.length > 1 && s >= LEAST_S
  const agents = (p.agents ?? []).filter(a => a.state === 'done' && a.endedAt !== null && a.kind !== 'teammate' && a.kind !== 'remote' && a.endedAt - a.startedAt >= LEAST_S * 1000)
  return {
    jobs: isJob ? [{ t: jobText(p), s, u: steps.reduce((n, st) => n + stepSeconds(st.title), 0), i: p.startedAt }] : [],
    agents: agents.map(a => ({ t: a.title, s: Math.round(((a.endedAt ?? 0) - a.startedAt) / 1000), k: familyOf(a.model) ?? '', i: a.startedAt })),
  }
}

export const titlesOf = (p: Plan) => stepsOf(p).map(st => st.title)
