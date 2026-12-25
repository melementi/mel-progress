import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { AgentDetail, Plan } from '../types'

const NOW = 1_000_000
type Test$ = Engine
type Row = Record<string, unknown>

let details: Record<string, AgentDetail> = {}
let bars: Plan[] = []
let clock: ReturnType<typeof mock.clock>

const row = (id: string): Row => ({
  id, description: 'd', type: 'general-purpose', status: 'running', kind: 'local_agent', taskStatus: 'running',
  label: '', startTime: NOW, cwd: '/', tokenCount: 0, tokenSamples: [],
})

function engine(on: On) {
  details = {}
  bars = []
  on('state.set', { plugin: 'mels-better-claude', key: 'details' }, ($, e, next) => {
    details = (e.value as { value: Record<string, AgentDetail> }).value
    return next(e)
  })
  on('state.set', { plugin: 'mels-better-claude', key: 'plans' }, ($, e, next) => {
    bars = e.value as Plan[]
    return next(e)
  })
  mock.env(on, {})
  // the terminal draws agent rows only when its profile says so
  mock.store(on, { view: { terminal: { agents: true } } })
  clock = mock.clock(on, { now: NOW })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('tool.list', () => ({ value: [{ name: 'Read' }] as never }))
  on('config.list', () => ({ value: [] }))
  on('session.id', () => ({ value: 's1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: [row('a1'), row('a2')] as never }))
  on('tool.call', () => ({ result: {} }) as never)
  on('turn.complete', () => ({ text: '' }))
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.log', () => ({ value: undefined }) as never)
  let i = 0
  on('agent.spawn', () => ({ agentId: `a${++i}`, model: 'm' }) as never)
}
const start = ($: Test$, surface: 'terminal' | 'desktop' = 'terminal') => $.session.start({ cwd: '/', surface, isInteractive: true })
const spawn = ($: Test$, description: string) => $.agent.spawn({ prompt: 'p', description, subagentType: 'general-purpose' } as never)
const call = ($: Test$, agentId: string | undefined, name: string, input: Record<string, unknown>) =>
  $.tool.call({ tool: name, ...(agentId ? { agentId } : {}), tool_use_id: `u${Math.random()}`, ...input } as never)
const create = ($: Test$, agentId: string | undefined, subject: string) => call($, agentId, 'TaskCreate', { subject })
const mainSteps = () => bars.filter(p => p.id === 'tasks' || p.id === 'session').flatMap(p => p.stages.flatMap(s => s.steps.map(st => st.title)))

function cellRows(cells: string, columns: number): string[] {
  const bin = atob(cells)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const w = new Uint32Array(bytes.buffer)
  const out: string[] = []
  for (let i = 0; i < w.length / 3; i += columns) {
    let s = ''
    for (let x = 0; x < columns; x++) {
      const c = w[(i + x) * 3] ?? 32
      s += c >= 0x2800 && c < 0x2900 ? ' ' : String.fromCodePoint(c)
    }
    out.push(s.trimEnd())
  }
  return out
}

async function rowsOf($: Test$, surface: 'terminal' | 'desktop'): Promise<string[]> {
  const ui = await $.ui.mount({ plugin: 'mels-better-claude', surface, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 120 } } as never)
  let text: string[]
  if (surface === 'terminal') {
    const found = (await ui.findAll({ type: 'Raster' })).filter(f => String(f.key ?? '').startsWith('strip-'))
    text = found.map(f => cellRows(String(f.props.cells), Number(f.props.columns))[0] ?? '')
  } else {
    const found = (await ui.findAll({ type: 'Svg' })).filter(f => /^agent /.test(String(f.props.alt)))
    text = found.map(f => String(f.props.alt).replace(/^agent /, ''))
  }
  await ui.unmount()
  return text
}

async function paneText($: Test$): Promise<string> {
  const ui = await $.ui.mount({ plugin: 'mels-better-claude', surface: 'terminal', component: 'Pane', requestId: 'mels-better-claude-agent', props: { title: 'x', isFocused: false, bodyColumns: 80, placement: 'dock' } } as never)
  const texts = await ui.findAll({ type: 'Text' })
  await ui.unmount()
  return texts.map(t => String(t.text ?? '')).join('\n')
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`an agent with a list shows an N/M bar, one without keeps its row (${surface})`, async ($, on) => {
    engine(on)
    await start($, surface)
    await spawn($, 'With list')
    await spawn($, 'No list')
    await call($, 'a1', 'Read', {})
    await call($, 'a2', 'Read', {})
    await create($, 'a1', 'Step one')
    await create($, 'a1', 'Step two')
    await clock.advance(2000)
    const text = await rowsOf($, surface)
    const withList = text.find(t => t.includes('With list')) ?? ''
    const without = text.find(t => t.includes('No list')) ?? ''
    expect(withList).toMatch(/▱▱▱▱ 0\/2/)
    expect(without).not.toMatch(/[▰▱]/)
    expect(without).toMatch(/No list.*Read · 1 step · \ds/)
  })
}

test('list updates move the bar', async ($, on) => {
  engine(on)
  await start($)
  await spawn($, 'Worker')
  await create($, 'a1', 'Step one')
  await create($, 'a1', 'Step two')
  await call($, 'a1', 'TaskUpdate', { taskId: '1', status: 'completed' })
  expect((await rowsOf($, 'terminal'))[0]).toMatch(/▰▰▱▱ 1\/2/)
  await call($, 'a1', 'TaskUpdate', { taskId: '2', status: 'completed' })
  expect((await rowsOf($, 'terminal'))[0]).toMatch(/▰▰▰▰ 2\/2/)
  expect(details.a1?.list?.stages[0]?.steps.map(s => s.status)).toEqual(['done', 'done'])
})

test('update_plan and TodoWrite also keep an agent list', async ($, on) => {
  engine(on)
  await start($)
  await spawn($, 'Planner')
  await spawn($, 'Writer')
  await call($, 'a1', 'mcp__ccd_turn__update_plan', { items: [{ content: 'A', status: 'completed' }, { content: 'B', status: 'pending' }, { content: 'C', status: 'pending' }] })
  await call($, 'a2', 'TodoWrite', { todos: [{ content: 'X', status: 'in_progress' }] })
  expect(details.a1?.list?.stages[0]?.steps).toHaveLength(3)
  const text = await rowsOf($, 'terminal')
  expect(text.find(t => t.includes('Planner'))).toMatch(/1\/3/)
  expect(text.find(t => t.includes('Writer'))).toMatch(/0\/1/)
})

test('the agent list never changes the main bar', async ($, on) => {
  engine(on)
  await start($)
  await spawn($, 'Worker')
  await create($, 'a1', 'Agent step')
  await call($, 'a1', 'TodoWrite', { todos: [{ content: 'Agent todo', status: 'pending' }] })
  await call($, 'a1', 'mcp__ccd_turn__update_plan', { items: [{ content: 'Agent plan', status: 'pending' }] })
  expect(mainSteps()).toEqual([])
  // the main thread's own list is its own, and the agent's stays apart
  await create($, undefined, 'Main step')
  expect(mainSteps()).toEqual(['Main step'])
  await call($, 'a1', 'TaskUpdate', { taskId: '1', status: 'deleted' })
  expect(mainSteps()).toEqual(['Main step'])
})

test('the pane lists the agent steps', async ($, on) => {
  engine(on)
  await start($)
  await spawn($, 'Worker')
  await create($, 'a1', 'Find files')
  await create($, 'a1', 'Count them')
  await call($, 'a1', 'TaskUpdate', { taskId: '1', status: 'completed' })
  await call($, 'a1', 'TaskUpdate', { taskId: '2', status: 'in_progress' })
  await $.command.run({ command: 'mel-agent', args: '1' } as never)
  const text = await paneText($)
  expect(text).toContain('Tasks · 1/2')
  expect(text).toContain('✓ Find files')
  expect(text).toContain('● Count them')
})

test('a record saved before the list field loads and draws as it did', async ($, on) => {
  engine(on)
  await start($)
  await spawn($, 'Old')
  expect(details.a1?.list).toBeUndefined()
  await $.command.run({ command: 'mel-agent', args: '1' } as never)
  expect(await paneText($)).not.toContain('Tasks')
})
