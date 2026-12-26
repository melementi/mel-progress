import { atom, read, update } from 'claude-code'
import type { AgentInfo, AgentSpawnInput, AgentSpawnResult, EngineInterface, TurnCompleteInput } from 'claude-code'

import { UPDATE_PLAN_TOOL, fromTaskTools, fromUpdatePlan, str } from './tasklist'
import type { UpdatePlanInput } from './tasklist'
import type { AgentDetail, AgentRun, Plan, ToolEntry } from '../types'

// What the side pane shows of one agent, beside the strips of register.tsx: its task, tool log, tokens, answer and
// messages, kept by agent id. A value stored under another shape tag is declined after a reload.
export const details = atom({ plugin: 'mels-better-claude', key: 'details' } as const, {} as Record<string, AgentDetail>, { shape: 'details-2' })

// the records as they stand, for the side pane
export function readDetails($: EngineInterface): Promise<Record<string, AgentDetail>> {
  return read($, details)
}

// the model and effort the list or the spawn gave, for a pane whose strip is gone
export function agentMeta(id: string): { model?: string; effort?: string } {
  return meta.get(id) ?? {}
}

// what the pane shows of the calls; every record is written whole with each call of any agent, so nothing more is kept
export const LOG_KEPT = 12
export const MESSAGES_KEPT = 30
const DETAILS_KEPT = 60
const ANSWER_CHARS = 400
const RECONCILE_MS = 5000
const LOOP_TOUCH_MS = 60_000
// a remote agent nothing has been heard of for this long is taken as over
export const STALE_MS = 30 * 60 * 1000

type Rec = Record<string, AgentDetail>

// the calls in flight, by tool_use_id: the log entry to close is found by its start time
const openCalls = new Map<string, { agentId: string; tool: string; startedAt: number }>()
// agents $.agent.list() has shown at least once: one gone later was dropped by the engine after it ended
const seenListed = new Set<string>()
// agents whose own loop has been heard (a call, a response, a turn end): not a remote agent, whatever the list says
const looped = new Set<string>()
// agents settled without their own turn.complete, for the strips to end too
const settled = new Set<string>()
// the tokens an agent reported live (live) and by turn (summed), apart: the figure shown is their larger, so it never falls
const live = new Map<string, number>()
const summed = new Map<string, number>()
// the usage of each response (turn.step) summed: a workflow agent sends no turn.complete here, but its steps are seen
const stepped = new Map<string, number>()
// the latest look at each detail, for the strips: copying it costs no state read
const latest = new Map<string, AgentDetail>()
// the model and effort the list gave, for a strip no turn.step has named yet
const meta = new Map<string, { model?: string; effort?: string }>()
let lastReconcile = -Infinity

const trim = (v: string, n: number) => (v.length > n ? v.slice(0, n) : v)

// text from an agent or a message is drawn in the pane: control characters (an escape sequence's ESC, a bell, a
// carriage return) are dropped, the line breaks stay
export function clean(v: string): string {
  // eslint-disable-next-line no-control-regex
  return v.replace(/\t/g, ' ').replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
}

// the figure an agent's tokens show: the larger of what it had, what the list gave live, the turns' sum and the steps' sum
const figure = (id: string, had: number) => Math.max(had, live.get(id) ?? 0, summed.get(id) ?? 0, stepped.get(id) ?? 0)

// the first of the candidates that has a word in it, as a name: a roster name, the call's name, its description, its type
export function nameOf(...candidates: unknown[]): string {
  for (const c of candidates) {
    const v = str(c, 60)
    if (v) return v
  }
  return ''
}

// `<name>@<team>` as the roster keys a teammate
function splitAddress(id: string | undefined): { name?: string; team?: string } {
  if (!id) return {}
  const at = id.lastIndexOf('@')
  return at > 0 ? { name: id.slice(0, at), team: id.slice(at + 1) } : { name: id }
}

const blank = (id: string, now: number): AgentDetail => {
  return { id, touchedAt: now, kind: 'subagent', name: id, task: '', label: '', steps: 0, tokens: 0, cacheTokens: 0, log: [], messages: [], answer: '', status: 'running' }
}

// every write of the record goes through here, so the latest-look map follows it
async function change($: EngineInterface, fn: (rec: Rec) => Rec) {
  await update($, details, rec => {
    const next = fn(rec)
    if (next !== rec) for (const d of Object.values(next)) latest.set(d.id, d)
    return next
  })
}

// one agent's detail changed by `fn` (a record made on the spot when none is kept: the mod reloaded while it ran)
async function patch($: EngineInterface, id: string, fn: (d: AgentDetail, now: number) => AgentDetail) {
  const now = await $.clock.now()
  await change($, rec => {
    const d = rec[id] ?? blank(id, now)
    const next = fn(d, now)
    return next === d && rec[id] ? rec : { ...rec, [id]: next }
  })
}

const closeLog = (log: ToolEntry[], now: number): ToolEntry[] =>
  log.some(l => l.endedAt === null) ? log.map(l => (l.endedAt === null ? { ...l, endedAt: now } : l)) : log

// the strip's own fields from the detail: steps, tokens, kind and team, and the model and effort until a turn names them
export function runFields(a: AgentRun): AgentRun {
  const d = latest.get(a.id)
  if (!d) return a
  const m = meta.get(a.id)
  const model = a.model ?? m?.model
  const effort = a.effort ?? m?.effort
  const tasks = listCounts(d.list)
  if (a.steps === d.steps && a.tokens === d.tokens && a.kind === d.kind && a.team === d.team && a.status === d.status && a.model === model && a.effort === effort && sameCounts(a.tasks, tasks ?? undefined)) return a
  const { tasks: _old, ...rest } = a
  return { ...rest, steps: d.steps, tokens: d.tokens, kind: d.kind, team: d.team, status: d.status, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(tasks ? { tasks } : {}) }
}

// the steps of an agent's list that are finished (done or skipped) of all of them; null when it has none
export function listCounts(list: Plan | undefined): { done: number; total: number } | null {
  const steps = list?.stages.flatMap(st => st.steps) ?? []
  if (steps.length === 0) return null
  return { done: steps.filter(st => st.status === 'done' || st.status === 'skipped').length, total: steps.length }
}

const sameCounts = (a: AgentRun['tasks'], b: AgentRun['tasks']) => a?.done === b?.done && a?.total === b?.total

export const isTeammate = (id: string) => latest.get(id)?.kind === 'teammate'

export async function recordSpawn($: EngineInterface, input: AgentSpawnInput, result: AgentSpawnResult): Promise<void> {
  const id = result.agentId
  if (!id) return
  const now = await $.clock.now()
  const address = splitAddress(result.teammateId)
  const isMate = !!result.teammateId || input.isTeammate === true
  const task = str(input.description || input.subagentType, 200)
  await change($, rec => {
    const old = rec[id]
    const fresh: AgentDetail = {
      ...(old ?? blank(id, now)),
      id,
      kind: isMate ? 'teammate' : old?.kind === 'remote' ? 'remote' : 'subagent',
      name: nameOf(address.name, input.name, input.description, input.subagentType) || id,
      task: task || old?.task || '',
      status: 'running',
      touchedAt: now,
      ...(address.team ? { team: address.team } : {}),
    }
    if (result.model) meta.set(id, { ...meta.get(id), model: result.model })
    // a resumed agent keeps what it did; the oldest finished records go once too many are kept
    const all = { ...rec, [id]: fresh }
    const ids = Object.keys(all)
    if (ids.length > DETAILS_KEPT) {
      const gone = ids.filter(k => k !== id && (all[k]?.status === 'done' || all[k]?.status === 'failed')).slice(0, ids.length - DETAILS_KEPT)
      for (const k of gone) {
        delete all[k]
        latest.delete(k)
        looped.delete(k)
        live.delete(k)
        summed.delete(k)
        stepped.delete(k)
        meta.delete(k)
        seenListed.delete(k)
      }
    }
    return all
  })
}

// an agent's own loop was heard (a response of its turn.step): it is no remote agent, and it is not gone silent
export async function recordLoop($: EngineInterface, agentId: string): Promise<void> {
  looped.add(agentId)
  const d = latest.get(agentId)
  if (!d) return
  const now = await $.clock.now()
  // written when it must change its kind, or now and then to keep its staleness clock fresh
  if (d.kind !== 'remote' && now - d.touchedAt < LOOP_TOUCH_MS) return
  await patch($, agentId, (x, at) => ({ ...x, kind: x.kind === 'remote' ? 'subagent' : x.kind, touchedAt: at }))
}

// the usage of one of its responses (the stop chunk of its turn.step): the tokens it has spent so far
export async function recordStepUsage($: EngineInterface, agentId: string, u: { input_tokens?: number; output_tokens?: number } | null | undefined): Promise<void> {
  if (!u) return
  const spent = (u.input_tokens ?? 0) + (u.output_tokens ?? 0)
  if (spent <= 0) return
  stepped.set(agentId, (stepped.get(agentId) ?? 0) + spent)
  await patch($, agentId, (d, now) => {
    const tokens = figure(agentId, d.tokens)
    return tokens === d.tokens ? d : { ...d, tokens, touchedAt: now }
  })
}

export async function recordToolStart($: EngineInterface, agentId: string, toolUseId: string, tool: string): Promise<void> {
  looped.add(agentId)
  await patch($, agentId, (d, now) => {
    openCalls.set(toolUseId, { agentId, tool, startedAt: now })
    return {
      ...d,
      kind: d.kind === 'remote' ? 'subagent' : d.kind,
      steps: d.steps + 1,
      startedAt: d.startedAt ?? d.log[0]?.startedAt ?? now,
      touchedAt: now,
      log: [...d.log, { tool, startedAt: now, endedAt: null, isError: false }].slice(-LOG_KEPT),
      // a call is its loop at work: a resting or finished agent resumed, a waiting one answered
      status: d.status === 'idle' || d.status === 'done' || d.status === 'waiting' || (d.status === 'failed' && d.kind === 'teammate') ? 'running' : d.status,
    }
  })
}

const LIST_TOOLS = new Set(['TaskCreate', 'TaskUpdate', 'TodoWrite', UPDATE_PLAN_TOOL])

// an agent's own task call goes on its own list, by the same mapping as the main bar's (never the main bar: the caller
// takes only calls that carry an agentId). A call that changes nothing, or one that failed, leaves the list as it was
export async function recordList($: EngineInterface, agentId: string, tool: string, input: Record<string, unknown>, result?: unknown): Promise<void> {
  if (!LIST_TOOLS.has(tool)) return
  await patch($, agentId, (d, now) => {
    const prev = d.list ?? null
    const next = tool === UPDATE_PLAN_TOOL ? fromUpdatePlan(prev, input as UpdatePlanInput, now) : fromTaskTools(prev, tool as 'TaskCreate' | 'TaskUpdate' | 'TodoWrite', input, now, result)
    if (!next) return d
    // every step gone: the agent keeps no list
    if (next.stages.every(st => st.steps.length === 0)) {
      if (!d.list) return d
      const { list: _gone, ...rest } = d
      return { ...rest, touchedAt: now }
    }
    return { ...d, list: next, touchedAt: now }
  })
}

export async function recordToolEnd($: EngineInterface, agentId: string, toolUseId: string, isError: boolean): Promise<void> {
  const open = openCalls.get(toolUseId)
  openCalls.delete(toolUseId)
  if (!open) return
  const now = await $.clock.now()
  await change($, rec => {
    const d = rec[agentId]
    if (!d) return rec
    const at = d.log.findIndex(l => l.endedAt === null && l.tool === open.tool && l.startedAt === open.startedAt)
    // an entry the cap already pushed out is not there to close
    if (at < 0) return rec
    return { ...rec, [agentId]: { ...d, log: d.log.map((l, i) => (i === at ? { ...l, endedAt: now, isError } : l)) } }
  })
}

export async function recordTurnEnd($: EngineInterface, e: TurnCompleteInput): Promise<void> {
  const id = e.agentId
  if (!id) return
  const u = e.usage
  const turnTokens = u ? (u.input_tokens ?? 0) + (u.output_tokens ?? 0) : 0
  const turnCache = u ? (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) : 0
  looped.add(id)
  summed.set(id, (summed.get(id) ?? 0) + turnTokens)
  await patch($, id, (d, now) => ({
    ...d,
    kind: d.kind === 'remote' ? 'subagent' : d.kind,
    tokens: figure(id, d.tokens),
    cacheTokens: d.cacheTokens + turnCache,
    touchedAt: now,
    answer: trim(clean(e.answer ?? ''), ANSWER_CHARS),
    log: closeLog(d.log, now),
    // a teammate rests between turns, so it is not done; a stopped or failed turn is a failure
    status: e.reason !== 'answer' ? 'failed' : d.kind === 'teammate' ? 'idle' : 'done',
  }))
  for (const [k, c] of openCalls) if (c.agentId === id) openCalls.delete(k)
}

// the agent a SendMessage names: its id, its roster address, or its name (the newest of two by one name)
function find(rec: Rec, to: string): AgentDetail | undefined {
  const all = Object.values(rec)
  const byId = rec[to]
  if (byId) return byId
  const bare = splitAddress(to).name
  const hits = all.filter(d => d.name === to || (bare !== undefined && d.name === bare && (!splitAddress(to).team || d.team === splitAddress(to).team)))
  return hits.at(-1)
}

export async function recordMessage($: EngineInterface, to: string, text: string, from: 'main' | 'agent' = 'main'): Promise<void> {
  const now = await $.clock.now()
  const target = find(await read($, details), to)
  if (!target) return
  const id = target.id
  await change($, rec => {
    const d = rec[id]
    if (!d) return rec
    return { ...rec, [id]: { ...d, messages: [...d.messages, { from, text: trim(clean(text), ANSWER_CHARS), at: now }].slice(-MESSAGES_KEPT) } }
  })
}

// how $.agent.list() words an agent's standing, in the detail's words; one still pending counts as running
const STATUS: Record<AgentInfo['status'], AgentDetail['status']> = {
  pending: 'running', running: 'running', waiting: 'waiting', idle: 'idle', completed: 'done', failed: 'failed', killed: 'failed',
}
const isOver = (s: AgentDetail['status']) => s === 'done' || s === 'failed'

function reconciled(d: AgentDetail, row: AgentInfo | undefined, now: number): AgentDetail {
  if (row) {
    seenListed.add(d.id)
    const address = splitAddress(row.teammateId)
    const isMate = row.kind === 'in_process_teammate' || !!row.teammateId || d.kind === 'teammate'
    const kind: AgentDetail['kind'] = isMate ? 'teammate' : 'subagent'
    // what it has spent: the sum of its requests when the list carries them, else the list's own count
    const spent = row.usage && row.usage.length > 0 ? row.usage.reduce((n, u) => n + (u.input_tokens ?? 0) + (u.output_tokens ?? 0), 0) : row.tokenCount
    live.set(d.id, spent)
    meta.set(d.id, { model: row.model, effort: row.effort === undefined ? undefined : String(row.effort) })
    let status = STATUS[row.status]
    // an end the agent reported stays: the list may still say running just after it. A teammate's next turn sends
    // nothing here, so for one the list brings it back to work
    if (isOver(d.status) && status === 'running' && kind !== 'teammate') status = d.status
    const name = row.name ?? address.name ?? d.name
    const label = str(row.label, 160)
    const tokens = figure(d.id, d.tokens)
    const touchedAt = tokens !== d.tokens ? now : d.touchedAt
    const team = address.team ?? d.team
    const log = isOver(status) ? closeLog(d.log, now) : d.log
    if (d.kind === kind && d.name === name && d.label === label && d.tokens === tokens && d.touchedAt === touchedAt && d.team === team && d.status === status && log === d.log) return d
    return { ...d, kind, name, label, tokens, touchedAt, status, log, ...(team ? { team } : {}) }
  }
  if (isOver(d.status)) return d
  // listed before and gone now: the engine dropped the task of an agent that ended (a killed one included)
  if (seenListed.has(d.id)) {
    // its row ends with it (endSettled), also after a reload, when the bars' own list of seen agents starts empty
    settled.add(d.id)
    return { ...d, status: 'done', log: closeLog(d.log, now) }
  }
  // an agent the list never showed and nothing was heard of for a long time (a remote one): its report is not coming
  if ((d.kind === 'remote' || (d.kind === 'subagent' && !seenListed.has(d.id))) && now - d.touchedAt >= STALE_MS) {
    settled.add(d.id)
    return { ...d, status: 'done', log: closeLog(d.log, now) }
  }
  // never listed, and no loop of its own heard from since a look was due: a remote workflow agent, left to its report
  if (d.kind === 'subagent' && d.steps === 0 && d.tokens === 0 && !looped.has(d.id) && now - d.touchedAt >= RECONCILE_MS) return { ...d, kind: 'remote' }
  return d
}

// every RECONCILE_MS: what $.agent.list() says (live tokens, progress summary, standing, kind) against the records, in
// one write. An agent that ended without a turn.complete (killed, a remote one, a reload) does not stay running
export async function reconcileAgents($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  if (now - lastReconcile < RECONCILE_MS) return
  // counted before the records are read: they are large, and a session with none at work would read them every second
  lastReconcile = now
  if (!Object.values(await read($, details)).some(d => !isOver(d.status))) return
  const rows = await Promise.resolve()
    .then(() => $.agent.list())
    .catch(() => null)
  if (!rows) return
  const byId = new Map(rows.map(r => [r.id, r]))
  // applied to the record as it stands when the write comes, so a call logged while the list was read is kept
  await change($, rec => {
    let isChanged = false
    const next: Rec = {}
    for (const d of Object.values(rec)) {
      // a finished subagent's record stays as it was; only a live one, or a teammate that may be woken, is looked at
      const n = isOver(d.status) && d.kind !== 'teammate' ? d : reconciled(d, byId.get(d.id), now)
      next[d.id] = n
      if (n !== d) isChanged = true
    }
    for (const id of seenListed) if (!(id in rec)) seenListed.delete(id)
    return isChanged ? next : rec
  })
}

// the ids settled since the last call, for the strips to end as well
export function takeSettled(): string[] {
  const ids = [...settled]
  settled.clear()
  return ids
}

// after a reload the module maps are empty: the stored records seed them, so a record whose agent is no longer listed
// ends on the first look instead of staying running. A remote agent was never listed, so it keeps to its stale cap
export async function seedDetails($: EngineInterface): Promise<void> {
  // a session starting begins from nothing the last one held in these maps (a reload starts them empty anyway)
  for (const m of [openCalls, live, summed, stepped, latest, meta]) m.clear()
  for (const m of [seenListed, looped, settled]) m.clear()
  lastReconcile = -Infinity
  const rec = await read($, details)
  for (const d of Object.values(rec)) {
    latest.set(d.id, d)
    if (!isOver(d.status) && d.kind !== 'remote') seenListed.add(d.id)
    if (d.steps > 0 || d.log.length > 0) looped.add(d.id)
  }
}
