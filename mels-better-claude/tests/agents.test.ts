import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { AgentDetail, Plan } from '../types'

const NOW = 1_000_000
type Test$ = Engine
type Row = Record<string, unknown>

// the details and bars as the mod last wrote them: the kit keeps the state, a hook above it hears each write
let details: Record<string, AgentDetail> = {}
let bars: Plan[] = []
let rows: Row[] = []
let listCalls = 0
let clock: ReturnType<typeof mock.clock>
let answer: () => Record<string, unknown> = () => ({ result: {} })

// $.agent.list() as the engine would answer it
const row = (id: string, more: Row = {}): Row => ({
  id, description: 'd', type: 'general-purpose', status: 'running', kind: 'local_agent', taskStatus: 'running',
  label: '', startTime: NOW, cwd: '/', tokenCount: 0, tokenSamples: [], ...more,
})

function engine(on: On) {
  details = {}
  bars = []
  rows = []
  listCalls = 0
  answer = () => ({ result: {} })
  on('state.set', { plugin: 'mels-better-claude', key: 'details' }, ($, e, next) => {
    // kept under its shape tag
    const v = e.value as { shape: string; value: Record<string, AgentDetail> }
    expect(v.shape).toBe('details-2')
    details = v.value
    return next(e)
  })
  on('state.set', { plugin: 'mels-better-claude', key: 'plans' }, ($, e, next) => {
    bars = e.value as Plan[]
    return next(e)
  })
  mock.env(on, {})
  mock.store(on)
  clock = mock.clock(on, { now: NOW })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('tool.list', () => ({ value: [{ name: 'Read' }] as never }))
  on('config.list', () => ({ value: [] }))
  on('session.id', () => ({ value: 's1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => {
    listCalls++
    return { value: rows as never }
  })
  on('tool.call', () => answer() as never)
  on('turn.complete', () => ({ text: '' }))
}
const start = ($: Test$) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
const spawn = ($: Test$, input: Record<string, unknown> = {}) =>
  $.agent.spawn({ prompt: 'p', description: 'Count files', subagentType: 'general-purpose', ...input } as never)
// the engine answers a spawn with the agent's id; the hook beneath is the engine
function answerSpawn(on: On, id: string, more: Record<string, unknown> = {}) {
  on('agent.spawn', () => ({ agentId: id, model: 'm', ...more }) as never)
}
const strip = (id: string) => bars.flatMap(p => p.agents ?? []).find(a => a.id === id)
const tool = ($: Test$, agentId: string, name: string, id: string) => $.tool.call({ tool: name, agentId, tool_use_id: id } as never)
const usage = (i: number, o: number, cr = 0, cc = 0) => ({ input_tokens: i, output_tokens: o, cache_read_input_tokens: cr, cache_creation_input_tokens: cc, model: 'm' })

test('spawn records detail', async ($, on) => {
  engine(on)
  answerSpawn(on, 'a1')
  await start($)
  await spawn($)
  const d = details.a1
  expect(d?.task).toBe('Count files')
  expect(d?.name).toBe('Count files')
  expect(d?.kind).toBe('subagent')
  expect(d?.status).toBe('running')
  expect(d?.steps).toBe(0)
  expect(d?.tokens).toBe(0)
})

test('tool calls count steps and log', async ($, on) => {
  engine(on)
  answerSpawn(on, 'a1')
  await start($)
  await spawn($)
  await tool($, 'a1', 'Read', 'u1')
  await clock.advance(10)
  await tool($, 'a1', 'Glob', 'u2')
  const d = details.a1
  expect(d?.steps).toBe(2)
  expect(d?.log.map(l => l.tool)).toEqual(['Read', 'Glob'])
  expect(d?.log.every(l => l.endedAt !== null && !l.isError)).toBe(true)
  expect(strip('a1')?.steps).toBe(2)
})

test('a failed tool call is logged as an error', async ($, on) => {
  engine(on)
  answerSpawn(on, 'a1')
  await start($)
  await spawn($)
  answer = () => ({ result: 'no', isError: true })
  await tool($, 'a1', 'Bash', 'u1')
  expect(details.a1?.log[0]?.isError).toBe(true)
})

test('the log keeps the last 12 calls and steps keep counting', async ($, on) => {
  engine(on)
  answerSpawn(on, 'a1')
  await start($)
  await spawn($)
  for (let i = 0; i < 55; i++) await tool($, 'a1', 'Read', `u${i}`)
  expect(details.a1?.log.length).toBe(12)
  expect(details.a1?.steps).toBe(55)
})

test('turn end adds tokens and answer', async ($, on) => {
  engine(on)
  answerSpawn(on, 'a1')
  await start($)
  await spawn($)
  await $.turn.complete({ agentId: 'a1', answer: 'x'.repeat(500), reason: 'answer', usage: usage(1000, 500, 150, 50) } as never)
  const d = details.a1
  expect(d?.tokens).toBe(1500)
  expect(d?.cacheTokens).toBe(200)
  expect(d?.answer.length).toBe(400)
  expect(d?.status).toBe('done')
})

test('live tokens from agent list', async ($, on) => {
  engine(on)
  answerSpawn(on, 'a1')
  await start($)
  await spawn($)
  rows = [row('a1', { tokenCount: 4200, label: 'Reading routes', model: 'haiku', effort: 'low' })]
  await clock.advance(5000)
  expect(details.a1?.tokens).toBe(4200)
  expect(details.a1?.label).toBe('Reading routes')
  expect(strip('a1')?.tokens).toBe(4200)
})

test('tokens never go backwards', async ($, on) => {
  engine(on)
  answerSpawn(on, 'a1')
  await start($)
  await spawn($)
  rows = [row('a1', { tokenCount: 4200 })]
  await clock.advance(5000)
  rows = [row('a1', { tokenCount: 900 })]
  await clock.advance(5000)
  expect(details.a1?.tokens).toBe(4200)
  await $.turn.complete({ agentId: 'a1', answer: 'ok', reason: 'answer', usage: usage(3000, 3000) } as never)
  expect(details.a1?.tokens).toBe(6000)
})

test('killed agent settles', async ($, on) => {
  engine(on)
  answerSpawn(on, 'a1')
  await start($)
  await spawn($)
  rows = [row('a1')]
  await clock.advance(5000)
  expect(details.a1?.status).toBe('running')
  rows = [row('a1', { status: 'killed', taskStatus: 'killed' })]
  await clock.advance(5000)
  expect(details.a1?.status).toBe('failed')
  expect(strip('a1')?.state).toBe('error')
})

test('an agent that vanishes from the list is done', async ($, on) => {
  engine(on)
  answerSpawn(on, 'a1')
  await start($)
  await spawn($)
  rows = [row('a1')]
  await clock.advance(5000)
  rows = []
  await clock.advance(5000)
  expect(details.a1?.status).toBe('done')
})

test('a remote agent that is never listed is marked remote and left to its end', async ($, on) => {
  engine(on)
  answerSpawn(on, 'r1')
  await start($)
  await spawn($, { workflow: { runId: 'w', agentIndex: 0 } })
  await clock.advance(10_000)
  expect(details.r1?.kind).toBe('remote')
  expect(details.r1?.status).toBe('running')
  await $.turn.complete({ agentId: 'r1', answer: 'ok', reason: 'answer' } as never)
  expect(details.r1?.status).toBe('done')
  // a turn end is its loop: it is no remote agent
  expect(details.r1?.kind).toBe('subagent')
})

test('teammate grouped', async ($, on) => {
  engine(on)
  answerSpawn(on, 't1', { teammateId: 'rev@team1' })
  await start($)
  await spawn($, { name: 'rev' })
  const d = details.t1
  expect(d?.kind).toBe('teammate')
  expect(d?.team).toBe('team1')
  expect(d?.name).toBe('rev')
})

test('a teammate is recognised from the agent list too', async ($, on) => {
  engine(on)
  answerSpawn(on, 't1')
  await start($)
  await spawn($)
  rows = [row('t1', { kind: 'in_process_teammate', teammateId: 'qa@crew', name: 'qa' })]
  await clock.advance(5000)
  expect(details.t1?.kind).toBe('teammate')
  expect(details.t1?.team).toBe('crew')
  expect(details.t1?.name).toBe('qa')
})

test('idle teammate stays alive', async ($, on) => {
  engine(on)
  answerSpawn(on, 't1', { teammateId: 'rev@team1' })
  await start($)
  await spawn($, { name: 'rev' })
  rows = [row('t1', { kind: 'in_process_teammate', teammateId: 'rev@team1', name: 'rev', status: 'idle', taskStatus: 'running' })]
  await clock.advance(10_000)
  expect(details.t1?.status).toBe('idle')
  // its batch is not over: the strip is not folded away
  expect(bars.find(p => (p.agents ?? []).some(a => a.id === 't1'))?.agentsDoneAt ?? null).toBeNull()
  expect(strip('t1')).toBeDefined()
  // and its next turn brings it back to work
  rows = [row('t1', { kind: 'in_process_teammate', teammateId: 'rev@team1', name: 'rev', status: 'running' })]
  await clock.advance(5000)
  expect(details.t1?.status).toBe('running')
})

test('SendMessage records messages on the target', async ($, on) => {
  engine(on)
  answerSpawn(on, 't1', { teammateId: 'rev@team1' })
  await start($)
  await spawn($, { name: 'rev' })
  // a reply guessed from the call's result is not read: replies come in at session.receive
  answer = () => ({ result: { reply: 'on it' } })
  await $.tool.call({ tool: 'SendMessage', to: 'rev', message: 'please review', tool_use_id: 'm1' } as never)
  expect(details.t1?.messages.map(m => `${m.from}:${m.text}`)).toEqual(['main:please review'])
  // a message to nobody known is ignored
  await $.tool.call({ tool: 'SendMessage', to: 'zzz', message: 'hi', tool_use_id: 'm2' } as never)
  expect(Object.keys(details)).toEqual(['t1'])
})

test('messages keep the last 30', async ($, on) => {
  engine(on)
  answerSpawn(on, 'a1')
  await start($)
  await spawn($)
  for (let i = 0; i < 35; i++) await $.tool.call({ tool: 'SendMessage', to: 'a1', message: `m${i}`, tool_use_id: `s${i}` } as never)
  expect(details.a1?.messages.length).toBe(30)
  expect(details.a1?.messages.at(-1)?.text).toBe('m34')
})

test('a remote agent nothing is heard of for 30 minutes is done', { timeoutMs: 30_000 }, async ($, on) => {
  engine(on)
  answerSpawn(on, 'r1')
  await start($)
  await spawn($, { workflow: { runId: 'w', agentIndex: 0 } })
  await clock.advance(10_000)
  expect(details.r1?.kind).toBe('remote')
  for (let i = 0; i < 2; i++) await clock.advance(10 * 60 * 1000)
  expect(details.r1?.status).toBe('running')
  await clock.advance(10 * 60 * 1000)
  expect(details.r1?.status).toBe('done')
  expect(strip('r1')?.state).toBe('done')
})

test('a Workflow call that returns leaves its remote agents running until the stale cap', { timeoutMs: 30_000 }, async ($, on) => {
  engine(on)
  answerSpawn(on, 'r1')
  await start($)
  await spawn($, { workflow: { runId: 'w', agentIndex: 0 }, tool_use_id: 'wf1' })
  await clock.advance(10_000)
  await $.tool.call({ tool: 'Workflow', tool_use_id: 'wf1' } as never)
  expect(details.r1?.status).toBe('running')
  expect(strip('r1')?.state).toBe('running')
  // a result that says it launched in the background is the same, whatever the tool
  answer = () => ({ result: 'Started in the background' })
  await $.tool.call({ tool: 'Agent', tool_use_id: 'wf1' } as never)
  expect(details.r1?.status).toBe('running')
  for (let i = 0; i < 2; i++) await clock.advance(10 * 60 * 1000)
  expect(details.r1?.status).toBe('running')
  for (let i = 0; i < 2; i++) await clock.advance(10 * 60 * 1000)
  expect(details.r1?.status).toBe('done')
})

test('a remote agent kept across a reload goes stale and polling stops', async ($, on) => {
  engine(on)
  // as a reloaded mod finds it: the record stands in the state, and no spawn is seen
  const old: AgentDetail = {
    id: 'r9', kind: 'remote', name: 'r9', task: 't', label: '', steps: 0, tokens: 0, cacheTokens: 0, log: [], messages: [],
    answer: '', status: 'running', touchedAt: NOW - 29 * 60 * 1000,
  }
  // the state as a reloaded mod finds it: this record stands, and later writes replace it
  let held: unknown = { shape: 'details-2', value: { r9: old } }
  on('state.set', { plugin: 'mels-better-claude', key: 'details' }, ($, e, next) => {
    held = e.value
    return next(e)
  })
  on('state.get', { plugin: 'mels-better-claude', key: 'details' }, () => ({ value: { value: held, version: 1 } }) as never)
  await start($)
  // still within the cap
  await clock.advance(10_000)
  expect(details.r9?.status).not.toBe('done')
  await clock.advance(2 * 60 * 1000)
  expect(details.r9?.status).toBe('done')
  const before = listCalls
  await clock.advance(30_000)
  expect(listCalls).toBe(before)
})

test('a workflow agent whose tool call is heard is a subagent again', async ($, on) => {
  engine(on)
  answerSpawn(on, 'r1')
  await start($)
  await spawn($, { workflow: { runId: 'w', agentIndex: 0 } })
  await clock.advance(10_000)
  expect(details.r1?.kind).toBe('remote')
  await tool($, 'r1', 'Grep', 'u1')
  expect(details.r1?.kind).toBe('subagent')
  expect(details.r1?.steps).toBe(1)
  // and it stays one, though it has no tokens yet and the list never shows it
  await clock.advance(10_000)
  expect(details.r1?.kind).toBe('subagent')
})

test('a remote agent that is heard of stays within the stale cap', { timeoutMs: 30_000 }, async ($, on) => {
  engine(on)
  answerSpawn(on, 'r1')
  await start($)
  await spawn($, { workflow: { runId: 'w', agentIndex: 0 } })
  for (let i = 0; i < 2; i++) await clock.advance(10 * 60 * 1000)
  await tool($, 'r1', 'Grep', 'u1')
  // 32 minutes since it started, 12 since it was heard
  await clock.advance(12 * 60 * 1000)
  expect(details.r1?.status).toBe('running')
  // silent for 30 minutes from its last call: over
  for (let i = 0; i < 2; i++) await clock.advance(10 * 60 * 1000)
  expect(details.r1?.status).toBe('done')
})

test('a teammate reply at session.receive goes on its record, and is never consumed', async ($, on) => {
  engine(on)
  on('session.receive', (_, e) => ({ text: e.text }))
  answerSpawn(on, 't1', { teammateId: 'rev@team1' })
  await start($)
  await spawn($, { name: 'rev' })
  const r = await $.session.receive({ origin: { kind: 'peer', teammate: 'rev', isVerified: true }, text: 'looks good' } as never)
  expect(r).toEqual({ text: 'looks good' })
  expect(details.t1?.messages.map(m => `${m.from}:${m.text}`)).toEqual(['agent:looks good'])
  // the lead's own words to a teammate, a delivery without a teammate, and one for an agent's loop are no replies
  await $.session.receive({ origin: { kind: 'coordinator', teammate: 'team-lead', isVerified: true }, text: 'hello' } as never)
  await $.session.receive({ origin: { kind: 'peer' }, text: 'x' } as never)
  await $.session.receive({ origin: { kind: 'peer', teammate: 'rev', isVerified: true }, text: 'for a loop', agentId: 't1' } as never)
  expect(details.t1?.messages).toHaveLength(1)
})

test('a teammate strip is named by its roster name', async ($, on) => {
  engine(on)
  answerSpawn(on, 't1', { teammateId: 'rev@team1' })
  await start($)
  await spawn($, { name: undefined, description: 'Review the whole long task description of the lead' })
  expect(strip('t1')?.title).toBe('rev')
})

test('a strip falls back from the name to the description, the type, then a word', async ($, on) => {
  engine(on)
  let i = 0
  on('agent.spawn', () => ({ agentId: `w${++i}`, model: 'm' }) as never)
  await start($)
  await spawn($, { name: 'scout', description: 'Look around' })
  await spawn($, { description: '', subagentType: 'Explore' })
  await spawn($, { description: '', subagentType: '' })
  expect(['w1', 'w2', 'w3'].map(id => strip(id)?.title)).toEqual(['scout', 'Explore', 'Agent'])
  expect(details.w2?.name).toBe('Explore')
})

test('escape sequences and control characters in an answer and a message are dropped', async ($, on) => {
  engine(on)
  answerSpawn(on, 't1', { teammateId: 'rev@team1' })
  await start($)
  await spawn($, { name: 'rev' })
  await $.turn.complete({ agentId: 't1', answer: 'ok\u001b[31mred\u001b[0m\u0007\u009b2J\nsecond line', reason: 'answer' } as never)
  expect(details.t1?.answer).toBe('ok[31mred[0m2J\nsecond line')
  await $.tool.call({ tool: 'SendMessage', to: 'rev', message: 'a\u001bb\rc', tool_use_id: 'm1' } as never)
  expect(details.t1?.messages.at(-1)?.text).toBe('abc')
})

test('tokens are the sum of the agent usage when the list carries it', async ($, on) => {
  engine(on)
  answerSpawn(on, 'a1')
  await start($)
  await spawn($)
  rows = [row('a1', { tokenCount: 50, usage: [usage(1000, 500), usage(200, 100)] })]
  await clock.advance(5000)
  expect(details.a1?.tokens).toBe(1800)
  // a later, smaller figure never lowers it
  rows = [row('a1', { tokenCount: 50, usage: [usage(10, 5)] })]
  await clock.advance(5000)
  expect(details.a1?.tokens).toBe(1800)
})

test('a record kept across a reload whose agent is no longer listed ends on the first look', async ($, on) => {
  engine(on)
  const old: AgentDetail = {
    id: 'g1', kind: 'subagent', name: 'g1', task: 't', label: '', steps: 3, tokens: 100, cacheTokens: 0, log: [], messages: [],
    answer: '', status: 'running', touchedAt: NOW,
  }
  let held: unknown = { shape: 'details-2', value: { g1: old } }
  on('state.set', { plugin: 'mels-better-claude', key: 'details' }, ($, e, next) => {
    held = e.value
    return next(e)
  })
  on('state.get', { plugin: 'mels-better-claude', key: 'details' }, () => ({ value: { value: held, version: 1 }, }) as never)
  await start($)
  rows = []
  await clock.advance(6000)
  expect(details.g1?.status).toBe('done')
})
