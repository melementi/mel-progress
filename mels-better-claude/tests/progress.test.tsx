import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { asKnown, setKnown, withPast } from '../hooks/history'
import { agentShare, heldAt, learnt, leftText, progressOf, setPaused, stampWork, steadyLeft, wordSeconds } from '../hooks/progress'
import { itemsOf, jobTitle, lookAt, masked, noteBrief, noteCall, readReply, withSaid } from '../hooks/scout'
import { fromUpdatePlan } from '../hooks/tasklist'
import type { AgentRun, Plan, StepStatus } from '../types'


let clock: ReturnType<typeof mock.clock>
let model = 'claude-opus-5-6'
let blits: string[] = []
let writes = 0
let stored = new Map<string, unknown>()
let asks: Record<string, unknown>[] = []
let openAsks = 0
let mostOpen = 0
let reply: unknown = null
let running: Promise<void> | null = null
let stop = () => {}
// what the tool does while its call is open
let during: ((tool: string) => Promise<void>) | null = null

function engine(on: On, held: Record<string, unknown> = {}) {
  model = 'claude-opus-5-6'
  blits = []
  writes = 0
  asks = []
  openAsks = mostOpen = 0
  reply = { value: { isAnswered: true, text: '{"title":"Tidy up","now":"Reading the files","seconds":200}', usage: {} } }
  during = null
  running = null
  mock.env(on, {})
  clock = mock.clock(on, { now: 1_000_000 })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('command.list', () => ({ value: [] as never }))
  on('tool.list', () => ({ value: [] as never }))
  on('config.list', () => ({ value: [] }))
  on('session.id', () => ({ value: 's1' }))
  on('session.model', () => ({ value: model }))
  on('session.surfaces', () => ({ value: ['terminal'] as never }))
  on('session.usage', () => ({ value: { context: { window: 1_000_000 } } }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: [] as never }))
  on('theme.set', () => ({ value: { isDrawn: false, reason: '' } }) as never)
  on('fs.exists', () => ({ value: false }) as never)
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '' } }) as never)
  on('audio.play', () => ({ value: undefined }) as never)
  on('ui.blit', (_, e) => {
    blits.push((e as unknown as { key: string }).key)
    return { value: {} } as never
  })
  const kept = new Map<string, unknown>(Object.entries(held))
  stored = kept
  on('store.get', (_, e) => ({ value: kept.get(e.key) }) as never)
  on('store.keys', () => ({ value: [...kept.keys()] }) as never)
  on('store.delete', (_, e) => {
    kept.delete(e.key)
    return { value: undefined } as never
  })
  on('store.set', (_, e) => {
    if (e.key.startsWith('plans:')) writes++
    kept.set(e.key, e.value)
    return { value: undefined } as never
  })
  // the kit runs a call through its permission check, then tool.run: the check is where a dialog would be up
  on('tool.check', async (_, e) => {
    await during?.(e.tool)
    return { decision: 'allow' } as never
  })
  on('tool.run', async () => {
    await running
    return { result: {} } as never
  })
  on('agent.spawn', (_, e) => ({ agentId: String((e as { prompt?: string }).prompt), model: 'claude-haiku-5-5' }) as never)
  on('turn.start', () => ({ turnId: 't' }) as never)
  on('turn.complete', () => ({ text: '' }))
  on('model.complete', async (_, e) => {
    asks.push(e as unknown as Record<string, unknown>)
    mostOpen = Math.max(mostOpen, ++openAsks)
    await Promise.resolve()
    openAsks--
    return reply as never
  })
}
const todo = ($: Engine, ...items: string[]) =>
  $.tool.call({ tool: 'TodoWrite', todos: items.map((content, i) => ({ content, activeForm: content, status: i === 0 ? 'in_progress' : 'pending' })) } as never)
const band = ($: Engine, surface: 'terminal' | 'desktop') =>
  $.ui.mount({ plugin: 'mels-better-claude', surface, component: 'AbovePrompt', props: { bodyColumns: 120, hasSurvey: false }, viewport: { columns: 120, rows: 40, isFullscreen: true } } as never)
const pictures = async ($: Engine) => {
  const ui = await band($, 'desktop')
  const out = (await ui.findAll({ type: 'Svg' })).map(s => ({ alt: String(s.props.alt), source: String(s.props.source) }))
  await ui.unmount()
  return out
}
const track = async ($: Engine) => (await pictures($)).find(p => p.source.includes('id="pill"'))?.source ?? ''


const start = ($: Engine) => $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
const words = async ($: Engine) => {
  const ui = await band($, 'desktop')
  const out = (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join('|')
  await ui.unmount()
  return out
}
const pct = async ($: Engine) => Number((/~[^<%]* (\d+)%/.exec(await track($)) ?? /(\d+)%/.exec(await words($)))?.[1])
const live = ($: Engine) => $.turn.start({ turnId: 't', prompt: 'x' } as never)

const MIN = 60_000
const plan = (steps: [string, StepStatus, number?][], more: Partial<Plan> = {}): Plan => ({
  id: 'session', title: 'T', kind: 'todo', state: 'running', note: null, startedAt: 0,
  stages: [{ name: 'T', steps: steps.map(([title, status, at]) => ({ title, status, substeps: [], ...(at === undefined ? {} : { doneAt: at, workedAt: at }) })) }],
  ...more,
})

test('a step is as long as its words say, so equal steps are not equal shares', () => {
  expect(wordSeconds('Record it in the docs')).toBeLessThan(wordSeconds('Build the new parser'))
  const marks = progressOf(plan([['Record it', 'active'], ['Build the parser', 'pending'], ['Commit', 'pending']]), 0).marks
  const [a = 0, b = 0, c = 0] = marks
  expect(b - a).toBeGreaterThan(2 * a)
  expect(Math.round((c ?? 0) * 1e4) / 1e4).toBe(1)
})

test('the share grows with time inside a step and never reaches the end by itself', () => {
  const at = (ms: number) => progressOf(plan([['Read', 'done', 30_000], ['Build it', 'active'], ['Record', 'pending']]), ms).frac
  expect(at(60_000)).toBeGreaterThan(at(35_000))
  expect(at(100 * MIN)).toBeLessThan(1)
})

test('steps that run long push the time left up; a guess of Haiku moves it', () => {
  const steps: [string, StepStatus, number?][] = [['Read', 'done', 10 * MIN], ['Check', 'active'], ['Check again', 'pending']]
  const slow = progressOf(plan(steps), 10 * MIN).left ?? 0
  const usual = progressOf(plan([['Read', 'done', MIN], ...steps.slice(1)] as typeof steps), MIN).left ?? 0
  expect(slow).toBeGreaterThan(2 * usual)
  const guessed = progressOf(plan(steps, { scout: { job: 'T', steps: [], left: {}, whole: { 'check again': { s: 3000, at: 10 * MIN } } } }), 10 * MIN).left ?? 0
  expect(guessed).toBeGreaterThan(slow)
})

test('waiting is not work: the clock stands and goes on', () => {
  const p = plan([['Read', 'active'], ['Check', 'pending']])
  const held = setPaused(p, false, MIN)
  expect(progressOf(held, 60 * MIN)).toEqual(progressOf(held, MIN))
  const on = setPaused(held, true, 60 * MIN)
  expect(progressOf(on, 61 * MIN)).toEqual(progressOf(p, 2 * MIN))
  const done = stampWork({ ...on, stages: [{ name: 'T', steps: [{ title: 'Read', status: 'done', substeps: [], doneAt: 61 * MIN }, { title: 'Check', status: 'active', substeps: [] }] }] })
  expect(done.stages[0]?.steps[0]?.workedAt).toBe(2 * MIN)
})

test('it never goes back, and the marks go with it', () => {
  const x = heldAt({ frac: 0.4, marks: [0.4, 0.7, 1], left: 1, step: null }, 0.5)
  expect(x.frac).toBe(0.5)
  expect(Math.round((x.marks[0] ?? 0) * 1e4) / 1e4).toBe(0.5)
  expect(Math.round((x.marks[1] ?? 0) * 1e4) / 1e4).toBe(0.75)
  expect(Math.round((x.marks[2] ?? 0) * 1e4) / 1e4).toBe(1)
})

test('other bars go by their count, with no time', () => {
  expect(progressOf(plan([['a', 'done', 1], ['b', 'active']], { id: 'plan' }), 5 * MIN)).toEqual({ frac: 0.5, marks: [0.5, 1], left: null, step: null })
})

test('the words of the time left', () => {
  expect([null, 20_000, 6 * MIN, 23 * MIN, 58 * MIN, 82 * MIN, 121 * MIN].map(leftText)).toEqual(['', '~1m left', '~6m left', '~23m left', '~58m left', '~1h 22m left', '~2h 1m left'])
})

test('the minutes shown change only once the estimate is well past them', () => {
  expect([steadyLeft(null, 5 * MIN), steadyLeft(100, null), steadyLeft(2.6 * MIN, null)]).toEqual([null, MIN, 3 * MIN])
  expect([steadyLeft(2.4 * MIN, 3 * MIN), steadyLeft(3.6 * MIN, 3 * MIN), steadyLeft(2.2 * MIN, 3 * MIN)]).toEqual([3 * MIN, 3 * MIN, 2 * MIN])
})

const run = (id: string, more: Partial<AgentRun> = {}): AgentRun => ({ id, title: `Task ${id}`, state: 'running', tool: 'Read', startedAt: 0, endedAt: null, depth: 0, ...more })

test('each item has a Haiku of its own: the job, the step at work, the agents, then the steps to come', () => {
  const p = plan([['Read', 'done', MIN], ['Check', 'active'], ['Tell', 'pending']], { agents: [run('a1'), run('a2'), run('a3', { state: 'done', endedAt: MIN })] })
  expect(itemsOf(p).map(x => `${x.kind} ${x.id} ${x.since}`)).toEqual(['job  0', 'step check 0', 'agent a1 0', 'agent a2 0', 'step tell null'])
  expect(itemsOf(plan([['Read', 'done', MIN]]))).toEqual([])
  // two steps of one title are one item
  expect(itemsOf(plan([['Test', 'active'], ['Fix', 'pending'], ['Test', 'pending'], ['Fix', 'pending']])).map(x => x.id)).toEqual(['', 'test', 'fix'])
  const look = (kind: 'job' | 'step' | 'agent', id = '') => {
    const x = lookAt(p, { kind, id }, 2 * MIN)
    if (!x) throw new Error('no look')
    return x
  }
  expect(look('step', 'tell').prompt).toContain('"this":"Tell","state":"not begun"')
  expect(look('step', 'check').prompt).toContain('"this":"Check","state":"running for 60 s"')
  expect([lookAt(p, { kind: 'step', id: 'read' }, MIN), lookAt(p, { kind: 'agent', id: 'a3' }, MIN)]).toEqual([null, null])
  // no escape character gets through; an answer without a time says nothing of a step or an agent
  const job = readReply('```json\n{"title":"\\u001b[31mNew job.","now":"x","steps":[[1,5],[2,60],[3,"2 min"],[9,5]]}\n```', look('job'))
  if (!job) throw new Error('not read')
  expect(job.title).toBe('[31mNew job')
  // a number that was never sent is no answer
  expect(job.all).toEqual({ read: 5, check: 60, tell: 120 })
  for (const bad of ['', 'about a minute', '[1,2]', 'null', '{}', '{"seconds":-1}', '{"seconds":"soon"}', '{"steps":5}', '{"steps":[[2,-1]]}']) for (const x of [look('job'), look('step', 'check'), look('agent', 'a2')]) expect(readReply(bad, x)).toBe(null)
  let next = withSaid(p, look('job'), job)
  next = withSaid(next, look('step', 'check'), { title: '', now: '', s: 90 })
  next = withSaid(next, look('step', 'tell'), { title: '', now: '', s: 120 })
  next = withSaid(next, look('agent', 'a2'), { title: 'Second one', now: '', s: 40 })
  expect(next.scout?.left).toEqual({ check: { s: 90, at: 2 * MIN }, tell: { s: 120, at: 2 * MIN } })
  expect(next.agents?.map(a => [a.short, a.told?.s])).toEqual([[undefined, undefined], ['Second one', 40], [undefined, undefined]])
  // a name once given stays, a new list drops the times of steps it has not
  next = withSaid(withSaid(next, look('job'), { title: 'Other', now: '', s: null }), look('agent', 'a2'), { title: 'Renamed', now: '', s: 5 })
  expect([jobTitle(next), next.agents?.[1]?.short, next.agents?.[1]?.told?.s]).toEqual(['[31mNew job', 'Second one', 5])
  const other = withSaid({ ...next, stages: plan([['Check', 'active']]).stages }, look('step', 'check'), { title: '', now: '', s: 7 })
  expect(Object.keys(other.scout?.left ?? {})).toEqual(['check'])
})

test('Haiku is told what names the work, never a command or a whole address', () => {
  noteBrief('a1', 'Count the routes', 'Explore')
  noteCall('a1', 'Bash', { command: 'curl -H "token: hunter2" x', description: 'Fetch the list' }, 1000)
  noteCall('a1', 'Bash', { command: 'echo hunter2' }, 1000)
  noteCall('a1', 'Read', { file_path: '/home/me/secret-folder/notes.md' }, 1000)
  noteCall('a1', 'WebFetch', { url: 'https://user:hunter2@example.com/a?key=hunter2' }, 1000)
  noteCall('a1', 'WebFetch', { url: 'https://example.com/a?key=hunter2' }, 1000)
  const text = lookAt(plan([['Read', 'active']], { agents: [run('a1')] }), { kind: 'agent', id: 'a1' }, 5000)?.prompt ?? ''
  for (const s of ['Count the routes', 'Bash: Fetch the list', 'Read notes.md', 'WebFetch example.com']) expect(text).toContain(s)
  for (const s of ['hunter2', 'secret-folder']) expect(text).not.toContain(s)
})

test('an agent goes by time: it grows, never ends by itself, and is whole once it ended', () => {
  const at = (ms: number, more: Partial<AgentRun> = {}) => agentShare(run('a', more), ms)?.frac ?? -1
  expect(at(5000)).toBeLessThan(0.2)
  expect(at(4 * MIN)).toBeGreaterThan(at(MIN))
  expect(at(10 * 60 * MIN)).toBeLessThan(1)
  expect(at(MIN, { told: { s: 20, at: MIN } })).toBeGreaterThan(at(MIN, { told: { s: 2000, at: MIN } }))
  expect(at(MIN, { state: 'done', endedAt: MIN })).toBe(1)
  // a teammate between its turns has no share
  expect(agentShare(run('a', { state: 'done', kind: 'teammate', status: 'idle' }), MIN)).toBe(null)
})

test('the agents bar is as far as its agents, and ends with the last of them', () => {
  const agents = [run('a', { state: 'done', endedAt: MIN }), run('b', { told: { s: 600, at: 2 * MIN } }), run('c', { told: { s: 30, at: 2 * MIN } })]
  const x = progressOf(plan([], { id: 'agents:auto', agents }), 2 * MIN)
  expect(x.left).toBe(Math.max(...agents.slice(1).map(a => agentShare(a, 2 * MIN)?.left ?? 0)))
  expect(x.marks.length).toBe(3)
  expect(x.frac).toBeGreaterThan(0.2)
  expect(x.frac).toBeLessThan(0.9)
})

test('a step ends no sooner than the agents at work under it', () => {
  const steps: [string, StepStatus, number?][] = [['Record it', 'active'], ['Tell', 'pending']]
  const slow = run('a', { told: { s: 3000, at: MIN } })
  const alone = progressOf(plan(steps), MIN).step?.left ?? 0
  const held = progressOf(plan(steps, { agents: [slow] }), MIN).step?.left ?? 0
  expect(held).toBeGreaterThan(alone)
  expect(held).toBe(agentShare(slow, MIN)?.left ?? -1)
})

const EACH = { tuning: { flags: { stepLooks: true } } }
test('by default one look judges the whole list', async ($, on) => {
  engine(on)
  await start($)
  await live($)
  await todo($, 'Read it', 'Do the thing', 'Tell')
  await clock.advance(12_000)
  expect(asks.length).toBe(1)
  expect([asks[0]!.model, asks[0]!.effort, typeof asks[0]!.schema]).toEqual(['haiku', 'low', 'object'])
})

test('Haiku looks once a list has stood, again when a step ends and now and then, with nothing of the conversation', async ($, on) => {
  engine(on, EACH)
  await start($)
  await live($)
  await todo($, 'Read it', 'Do the thing', 'Tell')
  await clock.advance(12_000)
  // one for the job and one for each step
  expect(asks.length).toBe(4)
  for (const a of asks) expect([a.model, a.from ?? null]).toEqual(['haiku', null])
  expect(asks.slice(1).map(a => (JSON.parse(String(a.prompt)) as { this: string }).this)).toEqual(['Read it', 'Do the thing', 'Tell'])
  // its title stands in place of the bar's own, the pill has the time left and the line under it what is worked on
  expect(await words($)).toContain('Tidy up')
  const shown = await pictures($)
  expect(shown.some(p => p.source.includes('id="pill"') && /~\dm \d+%/.test(p.source))).toBe(true)
  expect(shown.find(p => p.alt.startsWith('now: '))?.source).toContain('Reading the files')
  // a step that ends asks again of the job and of the step whose turn it is, and a long quiet stretch now and then of both
  await $.tool.call({ tool: 'TodoWrite', todos: ['Read it', 'Do the thing', 'Tell'].map((content, i) => ({ content, activeForm: content, status: i === 0 ? 'completed' : i === 1 ? 'in_progress' : 'pending' })) } as never)
  await clock.advance(20_000)
  expect(asks.length).toBe(6)
  await clock.advance(30_000)
  expect(asks.length).toBe(6)
  // nothing is heard of the work meanwhile, so the next looks take their time
  await clock.advance(3 * MIN)
  expect(asks.length).toBeGreaterThan(6)
  expect(asks.length).toBeLessThan(10)
})

test('a failed call leaves the bar on the words of its steps and is not repeated at once', async ($, on) => {
  engine(on, EACH)
  reply = { value: { isAnswered: false, reason: 'api-error', status: 529 } }
  await start($)
  await live($)
  await todo($, 'Read it', 'Do the thing')
  await clock.advance(30_000)
  expect(asks.length).toBe(3)
  expect(await track($)).toMatch(/~\d+m \d+%/)
})

test('switched off, no call is made', async ($, on) => {
  engine(on, { timeGuess: false })
  await start($)
  await live($)
  await todo($, 'Read it', 'Do the thing')
  await clock.advance(20_000)
  expect(asks).toEqual([])
  expect(await track($)).toMatch(/~\d+m \d+%/)
})

test('the percent moves by itself while Claude works, and stands once the turn is over', async ($, on) => {
  engine(on)
  await start($)
  await live($)
  await todo($, 'Read it', 'Do the thing')
  const first = await pct($)
  await clock.advance(40_000)
  const later = await pct($)
  expect(later).toBeGreaterThan(first)
  await $.turn.complete({ turnId: 't', answer: 'Later.', reason: 'answer', usage: {} } as never)
  await clock.advance(7000)
  const stood = await pct($)
  await clock.advance(10 * MIN)
  expect(await pct($)).toBe(stood)
})

test('a finished bar that goes on leaves out the time it stood finished, and starts below its 100 %', async ($, on) => {
  const items = (last: string) => [{ content: 'Read', status: 'completed' }, { content: 'Tell', status: last }]
  const first = fromUpdatePlan(null, { intro: 'X', items: items('in_progress'), scope: 'first_task' } as never, 0)
  const done = fromUpdatePlan(first, { items: items('completed'), scope: 'continuation' } as never, 2 * MIN)
  const again = fromUpdatePlan(done, { items: items('in_progress'), scope: 'continuation' } as never, 62 * MIN)
  expect([done?.state, again?.state, again?.pausedMs]).toEqual(['done', 'running', 60 * MIN])
  engine(on)
  await start($)
  await live($)
  const send = (last: string) => $.tool.call({ tool: 'TodoWrite', todos: ['Read it', 'Do the thing'].map((content, i) => ({ content, activeForm: content, status: i === 0 ? 'completed' : last })) } as never)
  await send('in_progress')
  await clock.advance(10_000)
  await send('completed')
  await clock.advance(1000)
  await send('in_progress')
  expect(await pct($)).toBeLessThan(90)
})

test('a new list under the same name does not keep the old title', () => {
  const p = plan([['Check', 'active']])
  const look = lookAt(p, { kind: 'job', id: '' }, MIN)
  if (!look) throw new Error('no look')
  const told = withSaid(p, look, { title: 'Login fix', now: '', s: null })
  expect(jobTitle(told)).toBe('Login fix')
  const other = { ...told, stages: plan([['Write the letter', 'active']]).stages }
  expect(jobTitle(other)).toBe('T')
  const next = lookAt(other, { kind: 'job', id: '' }, 2 * MIN)
  if (!next) throw new Error('no look')
  expect(jobTitle(withSaid(other, next, { title: 'Tax letter', now: '', s: null }))).toBe('Tax letter')
})

test('of a long list the steps to come are asked about, with the latest finished ones', () => {
  const p = plan(Array.from({ length: 60 }, (_, i): [string, StepStatus, number?] => (i < 40 ? [`Step ${i + 1}`, 'done', (i + 1) * 1000] : [`Step ${i + 1}`, i === 40 ? 'active' : 'pending'])))
  const items = itemsOf(p)
  expect([items.length, items[1]?.id, items.at(-1)?.id]).toEqual([13, 'step 41', 'step 52'])
  const look = lookAt(p, { kind: 'step', id: 'step 41' }, MIN)
  expect(look?.prompt).toContain('"step":"Step 40","done":true,"took_s":1')
  expect(look?.prompt).not.toContain('"Step 5"')
})

test('a title has no mark that turns the writing and no half character; a query stays out of what is told', () => {
  const p = plan([['Check', 'active']])
  const look = lookAt(p, { kind: 'job', id: '' }, MIN)
  if (!look) throw new Error('no look')
  const said = readReply(JSON.stringify({ title: `\u202E${'x'.repeat(47)}\u{1F600}\u{1F600}`, now: 'a' }), look)
  expect(said?.title).toBe(`${'x'.repeat(47)}\u{1F600}`)
  noteCall('a9', 'Fetch', { path: '/api/reset?token=hunter2' }, 1000)
  const text = lookAt(plan([['Read', 'active']], { agents: [run('a9')] }), { kind: 'agent', id: 'a9' }, 5000)?.prompt ?? ''
  expect(text).toContain('Fetch reset')
  expect(text).not.toContain('hunter2')
})

test('what looks like a secret is taken out of what Haiku is told; plain words stay', () => {
  for (const t of ['curl -H "Authorization: Bearer sk-hunter2x" x', 'DB_PASSWORD=hunter2', 'token: hunter2', 'https://bob:hunter2@example.com/a', 'use abcdefhunter2ghijklmnopqrstuv now']) expect(masked(t)).not.toContain('hunter2')
  for (const t of ['Fix the token parser and its tests', 'Read progress-bar-rendering-for-terminals.ts', 'Reset the password page']) expect(masked(t)).toBe(t)
  noteBrief('b1', 'Deploy with API_KEY=hunter2', 'x')
  expect(lookAt(plan([['Read', 'active']], { agents: [run('b1')] }), { kind: 'agent', id: 'b1' }, 5000)?.prompt).not.toContain('hunter2')
})

test('finished jobs and agents teach the next estimates; a store of any shape is read', async ($, on) => {
  const done = plan([['Read the parser', 'done', MIN], ['Fix the parser', 'done', 10 * MIN]], { state: 'done', endedAt: 10 * MIN, agents: [run('a', { state: 'done', endedAt: 5 * MIN, model: 'claude-haiku-5-5' }), run('b', { state: 'error', endedAt: MIN }), run('c', { state: 'done', endedAt: 1000 })] })
  const { jobs, agents } = learnt(done)
  expect([jobs.length, jobs[0]?.s, agents]).toEqual([1, 600, [{ t: 'Task a', s: 300, k: 'haiku', i: 0 }]])
  expect(learnt({ ...done, state: 'running', endedAt: null }).jobs).toEqual([])
  expect([withPast(jobs, jobs).length, withPast([], Array.from({ length: 400 }, (_, i) => ({ t: 'x', s: 9, i }))).length]).toEqual([1, 300])
  // a job that went on is kept once, as it ended last
  expect(withPast(jobs, jobs.map(j => ({ ...j, t: 'more', s: 900 })), true).map(j => j.s)).toEqual([900])
  for (const odd of [null, 5, { jobs: 3 }, { jobs: [null, { t: 1, s: 1 }, { t: 'x', s: -1 }, { t: 'x', s: 5, u: 0 }] }]) expect(asKnown(odd)).toEqual({ jobs: [], agents: [] })
  // a job alike that took long makes the next one longer; one with other words does not
  const next = plan([['Read the parser', 'active'], ['Fix the parser', 'pending']])
  const before = progressOf(next, 5000).left ?? 0
  setKnown({ jobs: [{ t: 'Read the parser Fix the parser', s: 3000, u: 120 }], agents: [] })
  const after = progressOf(next, 5000).left ?? 0
  setKnown({ jobs: [{ t: 'Paint a wall', s: 3000, u: 120 }], agents: [] })
  const other = progressOf(next, 5000).left ?? 0
  setKnown({ jobs: [], agents: [] })
  expect(after).toBeGreaterThan(1.5 * before)
  expect(other).toBe(before)
  // kept in the store as the bar finishes, once
  engine(on)
  await start($)
  await live($)
  await todo($, 'Read it', 'Do the thing')
  await clock.advance(60_000)
  await $.tool.call({ tool: 'TodoWrite', todos: ['Read it', 'Do the thing'].map(content => ({ content, activeForm: content, status: 'completed' })) } as never)
  await clock.advance(5000)
  expect((stored.get('past') as { jobs: unknown[] }).jobs.length).toBe(1)
  setKnown({ jobs: [], agents: [] })
})

test('the job says how much there is in all, each step its part of it', () => {
  const at = (own: number[], all: number[]) => {
    const told = (list: number[]) => Object.fromEntries(list.map((s, i) => [`step ${i + 1}`, { s, at: 0 }]))
    return progressOf(plan([['Step 1', 'active'], ['Step 2', 'pending']], { scout: { job: 'T', steps: [], left: told(own), whole: told(all) } }), 0)
  }
  const even = at([60, 60], [60, 60])
  // steps told ten times as long by their own change nothing while they are alike; one longer than the other moves the mark
  expect(at([600, 600], [60, 60])).toEqual(even)
  expect(at([60, 60], [600, 600]).left ?? 0).toBeGreaterThan(even.left ?? 0)
  const late = at([300, 60], [60, 60])
  expect(Math.abs((late.left ?? 0) - (even.left ?? 0))).toBeLessThan(1)
  expect(late.marks[0]).toBeGreaterThan(even.marks[0] ?? 1)
})

test('an agent is looked at by one of its own, a few at a time', async ($, on) => {
  engine(on)
  await start($)
  await live($)
  await todo($, 'Read it', 'Do the thing')
  for (let i = 0; i < 10; i++) await $.agent.spawn({ prompt: `ag${i}`, description: `Look at part ${i}`, agentType: 'Explore' } as never)
  await clock.advance(20_000)
  const tasks = asks.map(a => (JSON.parse(String(a.prompt)) as { this?: { task?: string } }).this?.task).filter(Boolean)
  expect([tasks.length, new Set(tasks).size]).toEqual([10, 10])
  expect([mostOpen > 1, mostOpen < 7]).toEqual([true, true])
})
