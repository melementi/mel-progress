// Bars drawn from the session's own task list: the desktop app's update_plan and the terminal's task tools.
// Pure functions: each takes the stored bar (or null) and a call's input and returns the bar to store, or null when
// the call changes nothing (no bar to move yet, nothing readable in it). No model sees any of it.
import type { Plan, PlanStep, StepStatus } from '../types'

export const UPDATE_PLAN_TOOL = 'mcp__ccd_turn__update_plan'
// the desktop turn's closing call: it checks off the whole task list itself, with no last update_plan
export const WRAP_UP_TOOL = 'mcp__ccd_turn__wrap_up'
// the bar's id on the desktop and in the terminal
export const SESSION_ID = 'session'
export const TASKS_ID = 'tasks'
// the mod's own bar, for agents started with no task open; no task-list bar id has a ':'
export const AGENTS_ID = 'agents:auto'

type ItemStatus = 'pending' | 'in_progress' | 'completed'
export type UpdatePlanInput = {
  intro?: string
  items?: { content: string; status: ItemStatus }[]
  scope?: string
  advance?: boolean
  done?: number[]
  start?: number
}

const MAX_STEPS = 100
// control characters never reach the bar's text (an ESC would reach the terminal as a command), nor do the marks that turn the writing's direction; the cut drops half a
// character left at the edge (an emoji is two UTF-16 units)
export const str = (v: unknown, max = 120) =>
  typeof v === 'string'
    ? v
        .replace(/\s+/g, ' ')
        .replace(/[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF\uFFFE\uFFFF]/g, '')
        .trim()
        .slice(0, max)
        .replace(/[\uD800-\uDBFF]$/, '')
        .trimEnd()
    : ''

const isFinished = (s: StepStatus) => s === 'done' || s === 'skipped'
const fromItem = (v: unknown): StepStatus => (v === 'completed' ? 'done' : v === 'in_progress' ? 'active' : 'pending')
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

// one flat bar of kind todo
function bar(id: string, title: string, steps: PlanStep[], prev: Plan | null, isFresh: boolean, now: number): Plan {
  const isAllDone = steps.length > 0 && steps.every(s => isFinished(s.status))
  const keep = prev && !isFresh ? prev : null
  // a finished bar that goes on: the time it stood finished was no work
  const stood = keep?.state === 'done' && !isAllDone ? Math.max(0, now - (keep.pausedAt ?? keep.endedAt ?? now)) : null
  return {
    // a bar kept from before keeps its strips, whether the person folded them and its start; a fresh one carries none of it
    ...(keep ?? {}),
    ...(stood === null ? {} : { pausedAt: null, pausedMs: (keep?.pausedMs ?? 0) + stood }),
    id,
    title,
    kind: 'todo',
    stages: [{ name: title, steps }],
    state: isAllDone ? 'done' : 'running',
    note: null,
    startedAt: keep ? keep.startedAt : now,
    endedAt: isAllDone ? (keep?.state === 'done' ? (keep.endedAt ?? now) : now) : null,
  }
}

// the steps of a list the model sent: a step finished before keeps its time
function stepsOf(items: { content: unknown; status: unknown }[], before: PlanStep[], now: number): PlanStep[] {
  const was = new Map<string, PlanStep[]>()
  for (const st of before.filter(s => s.status === 'done')) was.set(st.title, [...(was.get(st.title) ?? []), st])
  return items
    // an item with no readable text keeps its place, so the 1-based numbers of done and start still count right
    .map(it => ({ title: str(it.content) || '…', status: fromItem(it.status) }))
    .slice(0, MAX_STEPS)
    .map(it => {
      if (it.status !== 'done') return { title: it.title, status: it.status, substeps: [] }
      const old = was.get(it.title)?.shift()
      return { title: it.title, status: it.status, substeps: [], doneAt: old?.doneAt ?? now, ...(old?.workedAt === undefined ? {} : { workedAt: old.workedAt }) }
    })
}

function flat(prev: Plan): PlanStep[] {
  return prev.stages.flatMap(s => s.steps)
}

// the desktop task list: items replace the steps; advance, done and start move within them
export function fromUpdatePlan(prev: Plan | null, input: UpdatePlanInput, now: number): Plan | null {
  if (Array.isArray(input.items)) {
    // a continuation goes on with the bar; a first or new task starts over; with no scope, a finished bar is over
    const keepsOn = prev !== null && (input.scope === 'continuation' || (input.scope === undefined && prev.state !== 'done'))
    const steps = stepsOf(input.items, keepsOn && prev ? flat(prev) : [], now)
    // an empty list clears the bar, as an empty TodoWrite does; with no bar there is nothing to clear
    if (steps.length === 0) return prev ? bar(SESSION_ID, prev.title, [], prev, false, now) : null
    // a re-plan without an intro keeps the title
    const title = str(input.intro, 80) || (keepsOn ? prev?.title : '') || 'Tasks'
    return bar(SESSION_ID, title, steps, prev, !keepsOn, now)
  }
  // moves before any items call (a reload lost the bar): nothing to move
  if (!prev) return null
  const steps = flat(prev).map(st => ({ ...st }))
  if (steps.length === 0) return null
  const finish = (st: PlanStep) => {
    if (!isFinished(st.status)) Object.assign(st, { status: 'done', doneAt: now })
  }
  let changed = false
  if (input.advance === true) {
    const at = steps.findIndex(st => st.status === 'active')
    const cur = steps[at >= 0 ? at : steps.findIndex(st => !isFinished(st.status))]
    if (cur) {
      finish(cur)
      changed = true
      const following = steps.slice(steps.indexOf(cur) + 1).find(st => st.status === 'pending')
      if (following) following.status = 'active'
    }
  }
  if (Array.isArray(input.done)) {
    for (const n of input.done) {
      const st = Number.isInteger(n) ? steps[n - 1] : undefined
      if (st) {
        finish(st)
        changed = true
      }
    }
  }
  const started = Number.isInteger(input.start) ? steps[(input.start as number) - 1] : undefined
  if (started && !isFinished(started.status)) {
    // the one just started is the current step
    for (const st of steps) if (st.status === 'active') st.status = 'pending'
    started.status = 'active'
    changed = true
  }
  if (!changed) return null
  return bar(SESSION_ID, prev.title, steps, prev, false, now)
}

// the turn is wrapped up: every step of the bar is done (a skipped one stays skipped); no bar or no steps, nothing to finish
export function finishTaskList(prev: Plan | null, now: number): Plan | null {
  if (!prev) return null
  const steps = flat(prev).map(st => (isFinished(st.status) ? { ...st } : { ...st, status: 'done' as const, doneAt: now }))
  if (steps.length === 0) return null
  return bar(prev.id, prev.title, steps, prev, false, now)
}

// the id a TaskCreate result names: an object with id/taskId (or a task inside it), or text like "Task #3 created"
function idOf(result: unknown): string | undefined {
  const o = obj(result)
  if (o) {
    for (const v of [o.id, o.taskId, obj(o.task)?.id]) if (typeof v === 'string' || typeof v === 'number') return String(v)
    return undefined
  }
  return typeof result === 'string' ? (/#(\d+)/.exec(result) ?? /\bid\W{0,3}(\d+)/i.exec(result))?.[1] : undefined
}

// the terminal's task tools. TaskCreate appends a pending step, TaskUpdate finds its step by task id (the result of
// the create names it; with no id there, tasks count 1, 2, ... in creation order); TodoWrite sends the whole list
export function fromTaskTools(prev: Plan | null, tool: 'TaskCreate' | 'TaskUpdate' | 'TodoWrite', input: Record<string, unknown>, now: number, result?: unknown): Plan | null {
  if (tool === 'TodoWrite') {
    if (!Array.isArray(input.todos)) return null
    const keepsOn = prev !== null && prev.state !== 'done'
    const steps = stepsOf(
      input.todos.map(t => ({ content: obj(t)?.content, status: obj(t)?.status })),
      keepsOn && prev ? flat(prev) : [],
      now,
    )
    // an empty list clears the tasks: the bar goes, as it does when its last task is deleted
    if (steps.length === 0) return prev ? bar(TASKS_ID, 'Tasks', [], prev, false, now) : null
    return bar(TASKS_ID, 'Tasks', steps, prev, !keepsOn, now)
  }
  const steps = prev ? flat(prev).map(st => ({ ...st })) : []
  if (tool === 'TaskCreate') {
    const title = str(input.subject, 120) || str(input.description, 120)
    if (!title) return null
    const ids = steps.map(st => Number(st.taskId)).filter(Number.isFinite)
    const taskId = idOf(result) ?? String((ids.length > 0 ? Math.max(...ids) : 0) + 1)
    const isFresh = prev === null || prev.state === 'done'
    const step: PlanStep = { title, status: 'pending', substeps: [], taskId }
    return bar(TASKS_ID, 'Tasks', isFresh ? [step] : [...steps, step], prev, isFresh, now)
  }
  // TaskUpdate
  if (!prev) return null
  const key = typeof input.taskId === 'number' ? String(input.taskId) : typeof input.taskId === 'string' ? input.taskId.trim() : ''
  const at = steps.findIndex(st => st.taskId === key)
  const st = steps[at]
  if (!st) return null
  const next = input.status
  if (next === 'deleted') {
    steps.splice(at, 1)
  } else {
    const renamed = str(input.subject, 120)
    if (renamed) st.title = renamed
    if (next === 'completed') {
      if (!isFinished(st.status)) Object.assign(st, { status: 'done', doneAt: now })
    } else if (next === 'in_progress' || next === 'pending') {
      st.status = next === 'pending' ? 'pending' : 'active'
      delete st.doneAt
      delete st.workedAt
    }
  }
  // with the last step deleted the bar has no steps; the caller takes it away
  return bar(TASKS_ID, 'Tasks', steps, prev, false, now)
}
