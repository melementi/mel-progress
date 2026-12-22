import type { AgentRun } from '../types'

// What an agent row says, apart from how it is drawn: no engine import, so a plugin test can read it. The renderers
// of register.tsx (stripsSvg for the desktop, stripCells for the terminal) lay the parts out.

// how a row looks: a teammate between its turns rests (grey), a running one pulses, the rest as the strip's state
export type Look = 'running' | 'waiting' | 'rest' | 'done' | 'error'

export function lookOf(a: AgentRun): Look {
  if (a.kind === 'teammate' && a.status) {
    if (a.status === 'running') return a.state === 'waiting' ? 'waiting' : 'running'
    if (a.status === 'idle' || a.status === 'waiting') return 'rest'
    return a.status === 'failed' ? 'error' : 'done'
  }
  return a.state === 'error' ? 'error' : a.state
}

export const toolWord = (tool: string) => /^mcp__.+?__(.+)$/.exec(tool)?.[1] ?? tool

export const elapsed = (ms: number) => {
  const sec = Math.max(0, Math.round(ms / 1000))
  if (sec < 60) return `${sec}s`
  return sec < 3600 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`
}

// 950, 18k, 1.2M: one decimal below ten of a unit, whole above
export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.max(0, Math.round(n)))
  const k = n / 1000
  if (Math.round(k) < 1000) return k < 10 ? `${(Math.round(k * 10) / 10).toString()}k` : `${Math.round(k)}k`
  const m = n / 1_000_000
  return m < 10 ? `${(Math.round(m * 10) / 10).toString()}M` : `${Math.round(m)}M`
}

// the width of a text in cells, wide characters counted double
const cells = (s: string) => [...s].reduce((w, ch) => w + (/[　-鿿＀-｠]/.test(ch) ? 2 : 1), 0)

export const SEP = ' · '
const TOOL_MAX = 28

function toolPart(a: AgentRun): string {
  const look = lookOf(a)
  if (look === 'rest') return a.status === 'waiting' ? 'waiting for a message' : 'idle'
  // how a failed one ended, in words: its colour alone could be a model's
  if (look === 'error') return a.tool === 'Stopped' ? 'stopped' : 'failed'
  if (look !== 'running' && look !== 'waiting') return ''
  const w = toolWord(a.tool)
  return w.length > TOOL_MAX ? `${w.slice(0, TOOL_MAX - 1)}…` : w
}

// the pieces after the name, in order; a piece is '' when the row has none (a finished row has no tool, a failed one says so there)
// "▰▰▱▱ 3/5": the agent's own task list as a small bar and its count, in the main bar's filled-and-open marks; '' when it keeps none
export function tasksPart(a: AgentRun): string {
  const t = a.tasks
  if (!t || t.total <= 0) return ''
  const filled = Math.round((Math.min(t.done, t.total) / t.total) * TASK_CELLS)
  return `${'▰'.repeat(filled)}${'▱'.repeat(TASK_CELLS - filled)} ${t.done}/${t.total}`
}
const TASK_CELLS = 4

export function rowFields(a: AgentRun, now: number): { tool: string; tasks: string; steps: string; time: string; tokens: string } {
  const look = lookOf(a)
  const isLive = look === 'running' || look === 'waiting'
  const n = a.steps ?? 0
  const t = a.tokens ?? 0
  return {
    tool: toolPart(a),
    tasks: tasksPart(a),
    steps: `${n} ${n === 1 ? 'step' : 'steps'}`,
    time: elapsed((isLive ? now : (a.endedAt ?? now)) - a.startedAt),
    // before the first count, "…"; a finished agent that never reported one shows none
    tokens: t > 0 ? formatTokens(t) : isLive || look === 'rest' ? '…' : '',
  }
}

export type Tail = { tool: string; tasks: string; steps: string; time: string; tokens: string; text: string }

// what fits right of the name in `room` (cells or pixels, as `measure` counts) beside a name of `nameW`, which keeps
// at least a third of the room (or all of it if shorter): the tokens go first, then the tool, then the steps, then the
// time. `timeW` is the width a live clock takes where it is drawn as a face, not as text
export function rowTail(a: AgentRun, now: number, room: number, nameW: number, measure: (s: string) => number = cells, timeW?: number): Tail {
  const f = rowFields(a, now)
  // a long tool word is cut with "…": at about a quarter of the room, or, where the name has a place of its own, at what
  // the steps and the time leave
  const others = [f.tasks, f.steps].filter(Boolean).reduce((n, part) => n + measure(SEP) + measure(part), 2 * measure(SEP) + (timeW ?? measure(f.time)))
  const most = nameW > 0 ? room * 0.28 : Math.max(room * 0.28, Math.min(room * 0.5, room - others))
  if (f.tool && measure(f.tool) > most) {
    let t = f.tool
    while (t.length > 1 && measure(`${t}…`) > most) t = t.slice(0, -1)
    f.tool = `${t.trimEnd()}…`
  }
  const keep = Math.min(nameW, Math.max(3, Math.floor(room / 3)))
  // an agent with no list has no tasks piece, so its tries are the four it always had; the bar outlasts the steps
  const tries = [f, { ...f, tokens: '' }, { ...f, tokens: '', tool: '' }, { ...f, tokens: '', tool: '', steps: '' }, { ...f, tokens: '', tool: '', steps: '', tasks: '' }]
  for (const t of tries) {
    const parts = [t.tool, t.tasks, t.steps, t.time, t.tokens].filter(Boolean)
    const w = parts.reduce((n, part) => n + measure(SEP) + (part === t.time && timeW !== undefined ? timeW : measure(part)), 0)
    if (room - w >= keep) return { ...t, text: parts.join(SEP) }
  }
  return { tool: '', tasks: '', steps: '', time: '', tokens: '', text: '' }
}

// "<name> · <tool> · <steps> steps · <time> · <tokens>" in `cols` cells: the tokens go first when it does not fit,
// then the tool; the name is cut last
export function rowText(a: AgentRun, now: number, cols: number): string {
  const tail = rowTail(a, now, cols, cells(a.title))
  const room = cols - (tail.text ? cells(SEP + tail.text) : 0)
  let name = a.title
  if (cells(name) > room) {
    const cs = [...name]
    while (cs.length > 0 && cells(cs.join('')) > Math.max(0, room - 1)) cs.pop()
    name = room <= 0 ? '' : `${cs.join('')}…`
  }
  return tail.text ? `${name}${SEP}${tail.text}` : name
}

// "Team <team> · 2 working · 1 idle" from the team's agents: counts of zero are left out
export function teamText(team: string, members: AgentRun[]): string {
  const c = { working: 0, idle: 0, done: 0, failed: 0 }
  for (const m of members) {
    const look = lookOf(m)
    if (look === 'rest') c.idle++
    else if (look === 'done') c.done++
    else if (look === 'error') c.failed++
    else c.working++
  }
  return [`Team ${team}`, ...Object.entries(c).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`)].join(SEP)
}
