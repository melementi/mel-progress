import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { finishTaskList, fromTaskTools, fromUpdatePlan } from '../hooks/tasklist'
import type { Plan } from '../types'

const NOW = 1_000_000
const UPDATE_PLAN = 'mcp__ccd_turn__update_plan'
const WRAP_UP = 'mcp__ccd_turn__wrap_up'

type Test$ = Engine
// the bars as the mod last wrote them: the kit keeps the state, a hook above it hears each write
let bars: Plan[] = []
const read = async (_: Test$, _plans: unknown): Promise<Plan[]> => bars
const plans = Symbol('plans')

// what the engine answers beneath the mod, so a session can start; a tool call is answered by `answer`
function engine(on: On, answer: () => { result: unknown } | { result: unknown; isError: true } = () => ({ result: {} })) {
  bars = []
  on('state.set', { plugin: 'mels-better-claude', key: 'plans' }, ($, e, next) => {
    bars = e.value as Plan[]
    return next(e)
  })
  mock.env(on, {})
  mock.store(on)
  mock.clock(on, { now: NOW })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('tool.list', () => ({ value: [{ name: 'Read' }] as never }))
  on('config.list', () => ({ value: [] }))
  on('session.id', () => ({ value: 's1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', answer as never)
}
const start = ($: Test$) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
const items = (...s: ('pending' | 'in_progress' | 'completed')[]) => s.map((status, i) => ({ content: `Step ${i + 1}`, status }))
const steps = (p: Plan | null | undefined) => (p?.stages.flatMap(s => s.steps) ?? []).map(s => s.status)
// the call as the desktop sends it: its fields sit beside the tool's name
const call = ($: Test$, input: Record<string, unknown>, tool = UPDATE_PLAN) => $.tool.call({ tool, ...input } as never)

test('items creates a bar', async ($, on) => {
  engine(on)
  await start($)
  await call($, { intro: 'Ship it', items: items('completed', 'in_progress', 'pending'), scope: 'first_task' })
  const bar = (await read($, plans)).find(p => p.id === 'session')
  expect(steps(bar)).toEqual(['done', 'active', 'pending'])
  expect(bar?.title).toBe('Ship it')
  expect(bar?.kind).toBe('todo')
  expect(bar?.state).toBe('running')
})

test('a re-plan without an intro keeps the title', async ($, on) => {
  engine(on)
  await start($)
  await call($, { intro: 'Ship it', items: items('in_progress', 'pending'), scope: 'first_task' })
  await call($, { items: items('completed', 'in_progress', 'pending') })
  const bar = (await read($, plans)).find(p => p.id === 'session')
  expect(bar?.title).toBe('Ship it')
  expect(steps(bar)).toEqual(['done', 'active', 'pending'])
})

test('advance moves on', async ($, on) => {
  engine(on)
  await start($)
  await call($, { intro: 'T', items: items('in_progress', 'pending', 'pending'), scope: 'first_task' })
  await call($, { advance: true })
  expect(steps((await read($, plans)).find(p => p.id === 'session'))).toEqual(['done', 'active', 'pending'])
})

test('done and start', async ($, on) => {
  engine(on)
  await start($)
  await call($, { intro: 'T', items: items('in_progress', 'pending', 'pending'), scope: 'first_task' })
  await call($, { done: [1], start: 3 })
  expect(steps((await read($, plans)).find(p => p.id === 'session'))).toEqual(['done', 'pending', 'active'])
})

test('all completed finishes the bar', async ($, on) => {
  engine(on)
  await start($)
  await call($, { intro: 'T', items: items('in_progress', 'pending'), scope: 'first_task' })
  await call($, { advance: true })
  await call($, { advance: true })
  const bar = (await read($, plans)).find(p => p.id === 'session')
  expect(steps(bar)).toEqual(['done', 'done'])
  expect(bar?.state).toBe('done')
})

test('advance with no bar is ignored', async ($, on) => {
  engine(on)
  await start($)
  await call($, { advance: true })
  await call($, { done: [1, 2], start: 1 })
  expect(await read($, plans)).toEqual([])
  expect(fromUpdatePlan(null, { advance: true }, NOW)).toBeNull()
  expect(fromUpdatePlan(null, { done: [1] }, NOW)).toBeNull()
  expect(fromUpdatePlan(null, { start: 1 }, NOW)).toBeNull()
})

test('an empty list makes no bar', async ($, on) => {
  engine(on)
  await start($)
  await call($, { intro: 'T', items: [], scope: 'first_task' })
  expect(await read($, plans)).toEqual([])
  // a list that clears the tasks takes the bar away
  await call($, { todos: [{ content: 'A', status: 'pending' }] }, 'TodoWrite')
  expect(steps((await read($, plans)).find(p => p.id === 'tasks'))).toEqual(['pending'])
  await call($, { todos: [] }, 'TodoWrite')
  expect(await read($, plans)).toEqual([])
})

test('a failed or refused call mirrors nothing', async ($, on) => {
  engine(on, () => ({ result: 'no', isError: true }))
  await start($)
  await call($, { intro: 'T', items: items('in_progress'), scope: 'first_task' })
  expect(await read($, plans)).toEqual([])
})

test('TodoWrite mirrors', async ($, on) => {
  engine(on)
  await start($)
  await call($, { todos: [{ content: 'A', status: 'completed' }, { content: 'B', status: 'in_progress', activeForm: 'Doing B' }, { content: 'C', status: 'pending' }] }, 'TodoWrite')
  const bar = (await read($, plans)).find(p => p.id === 'tasks')
  expect(steps(bar)).toEqual(['done', 'active', 'pending'])
  expect(bar?.stages[0]?.steps.map(s => s.title)).toEqual(['A', 'B', 'C'])
})

test('TaskCreate and TaskUpdate follow the task ids', async ($, on) => {
  engine(on)
  await start($)
  await call($, { subject: 'One', description: 'd' }, 'TaskCreate')
  await call($, { subject: 'Two', description: 'd' }, 'TaskCreate')
  await call($, { subject: 'Three', description: 'd' }, 'TaskCreate')
  await call($, { taskId: '2', status: 'in_progress' }, 'TaskUpdate')
  await call($, { taskId: '1', status: 'completed' }, 'TaskUpdate')
  await call($, { taskId: '3', status: 'deleted' }, 'TaskUpdate')
  const bar = (await read($, plans)).find(p => p.id === 'tasks')
  expect(bar?.stages[0]?.steps.map(s => `${s.title}:${s.status}`)).toEqual(['One:done', 'Two:active'])
  // the id still follows its task after another was deleted
  await call($, { taskId: '2', status: 'completed' }, 'TaskUpdate')
  expect(steps((await read($, plans)).find(p => p.id === 'tasks'))).toEqual(['done', 'done'])
  expect((await read($, plans)).find(p => p.id === 'tasks')?.state).toBe('done')
})

test('TaskCreate takes its id from the result', async ($, on) => {
  // the ids the tool hands out are the session's, not the bar's: they go on counting after a finished bar left
  let made = { task: { id: '7', subject: 'x' } }
  engine(on, () => ({ result: made }))
  await start($)
  await call($, { subject: 'Seven', description: 'd' }, 'TaskCreate')
  await call($, { taskId: '7', status: 'completed' }, 'TaskUpdate')
  expect((await read($, plans)).find(p => p.id === 'tasks')?.state).toBe('done')
  // the finished bar is new work's to replace: the next task is 12, and an update on 12 finds it
  made = { task: { id: '12', subject: 'y' } }
  await call($, { subject: 'Twelve', description: 'd' }, 'TaskCreate')
  await call($, { taskId: '12', status: 'in_progress' }, 'TaskUpdate')
  await call($, { taskId: '7', status: 'completed' }, 'TaskUpdate')
  const bar = (await read($, plans)).find(p => p.id === 'tasks')
  expect(bar?.stages[0]?.steps.map(s => `${s.title}:${s.status}`)).toEqual(['Twelve:active'])
})

test('an item with no text keeps its place', async ($, on) => {
  engine(on)
  await start($)
  await call($, { intro: 'T', items: [{ content: ' ', status: 'in_progress' }, { content: 'B', status: 'pending' }], scope: 'first_task' })
  await call($, { done: [2] })
  expect(steps((await read($, plans)).find(p => p.id === 'session'))).toEqual(['active', 'done'])
})

test('a subagent task list does not take the bar', async ($, on) => {
  engine(on)
  await start($)
  await call($, { agentId: 'a1', todos: [{ content: 'A', status: 'pending' }] }, 'TodoWrite')
  expect(await read($, plans)).toEqual([])
})

test('plan_progress tool is gone', async ($, on) => {
  engine(on)
  // the mod hands the session no tool of its own
  const registered: unknown[] = []
  on('tool.register', (_, e) => {
    registered.push(e)
    return { value: { tool: 'x' } }
  })
  await start($)
  expect(registered).toEqual([])
})

test('the pure mappings', () => {
  const made = fromUpdatePlan(null, { intro: 'X', items: [{ content: 'a', status: 'in_progress' }, { content: 'b', status: 'pending' }], scope: 'first_task' }, NOW)
  expect(made?.id).toBe('session')
  expect(steps(made)).toEqual(['active', 'pending'])
  // a new task under a finished bar starts over; a continuation keeps the start
  const finished = fromUpdatePlan(made, { advance: true }, NOW + 10)
  const done = fromUpdatePlan(finished, { advance: true }, NOW + 20)
  expect(done?.state).toBe('done')
  expect(done?.startedAt).toBe(NOW)
  const next = fromUpdatePlan(done, { intro: 'Y', items: [{ content: 'c', status: 'in_progress' }], scope: 'new_task' }, NOW + 30)
  expect(next?.startedAt).toBe(NOW + 30)
  expect(next?.state).toBe('running')
  const more = fromUpdatePlan(done, { intro: 'X', items: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'completed' }, { content: 'c', status: 'in_progress' }], scope: 'continuation' }, NOW + 30)
  expect(more?.startedAt).toBe(NOW)
  expect(more?.state).toBe('running')
  // an unknown taskId or no bar changes nothing
  expect(fromTaskTools(null, 'TaskUpdate', { taskId: '1', status: 'completed' }, NOW)).toBeNull()
  expect(fromTaskTools(null, 'TodoWrite', { todos: [] }, NOW)).toBeNull()
  // an empty list clears a bar on both surfaces: a bar with no steps, which the caller takes away
  expect(fromUpdatePlan(null, { items: [] }, NOW)).toBeNull()
  const some = fromUpdatePlan(null, { intro: 'X', items: [{ content: 'a', status: 'in_progress' }] }, NOW)
  expect(fromUpdatePlan(some, { items: [] }, NOW)?.stages.flatMap(s => s.steps)).toEqual([])
  expect(fromTaskTools(some, 'TodoWrite', { todos: [] }, NOW)?.stages.flatMap(s => s.steps)).toEqual([])
  // control characters never reach a title
  expect(fromTaskTools(null, 'TaskCreate', { subject: 'a\u001b[31mb' }, NOW)?.stages[0]?.steps[0]?.title).toBe('a[31mb')
})

test('wrap_up finishes the session bar', async ($, on) => {
  engine(on)
  await start($)
  await call($, { intro: 'T', items: items('completed', 'in_progress', 'pending'), scope: 'first_task' })
  expect((await read($, plans)).find(p => p.id === 'session')?.state).toBe('running')
  await call($, { recap: 'r', ask: null, actions: [], blocked: false }, WRAP_UP)
  const bar = (await read($, plans)).find(p => p.id === 'session')
  expect(bar?.state).toBe('done')
  expect(steps(bar)).toEqual(['done', 'done', 'done'])
})

test('a refused or subagent wrap_up changes nothing', async ($, on) => {
  let refuse = true
  engine(on, () => (refuse ? { result: 'no', isError: true } : { result: {} }))
  await start($)
  refuse = false
  await call($, { intro: 'T', items: items('in_progress', 'pending'), scope: 'first_task' })
  refuse = true
  await call($, { recap: 'r' }, WRAP_UP)
  refuse = false
  await call($, { agentId: 'a1', recap: 'r' }, WRAP_UP)
  const bar = (await read($, plans)).find(p => p.id === 'session')
  expect(bar?.state).toBe('running')
  expect(steps(bar)).toEqual(['active', 'pending'])
})

test('wrap_up with no bar creates nothing', async ($, on) => {
  engine(on)
  await start($)
  await call($, { recap: 'r' }, WRAP_UP)
  expect(await read($, plans)).toEqual([])
})

test('finishTaskList marks every step done', () => {
  expect(finishTaskList(null, NOW)).toBeNull()
  const made = fromUpdatePlan(null, { intro: 'X', items: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'in_progress' }, { content: 'c', status: 'pending' }], scope: 'first_task' }, NOW)
  const fin = finishTaskList(made, NOW + 50)
  expect(fin?.state).toBe('done')
  expect(fin?.endedAt).toBe(NOW + 50)
  expect(steps(fin)).toEqual(['done', 'done', 'done'])
  // a step done before keeps its time; a skipped one stays skipped
  expect(fin?.stages[0]?.steps[0]?.doneAt).toBe(NOW)
  expect(fin?.stages[0]?.steps[1]?.doneAt).toBe(NOW + 50)
  // an already finished bar is left as it was
  expect(finishTaskList(fin, NOW + 99)?.endedAt).toBe(NOW + 50)
  // a bar with no steps has nothing to finish
  expect(finishTaskList(fromUpdatePlan(made, { items: [] }, NOW), NOW)).toBeNull()
})
