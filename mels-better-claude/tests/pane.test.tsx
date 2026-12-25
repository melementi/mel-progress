import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

type Test$ = Engine
type Row = Record<string, unknown>

const NOW = 1_000_000
const PANE = 'mels-better-claude-agent'
let clock: ReturnType<typeof mock.clock>
let opened: { id: string; title?: string }[] = []
let rows: Row[] = []
let registered: string[] = []

const row = (id: string, more: Row = {}): Row => ({
  id, description: 'd', type: 'general-purpose', status: 'running', kind: 'local_agent', taskStatus: 'running',
  label: '', startTime: NOW, cwd: '/', tokenCount: 0, tokenSamples: [], ...more,
})

function engine(on: On) {
  opened = []
  rows = []
  registered = []
  mock.env(on, {})
  // the terminal draws agent rows only when its profile says so
  mock.store(on, { view: { terminal: { agents: true } } })
  clock = mock.clock(on, { now: NOW })
  on('command.register', (_, e) => {
    registered.push((e as { name: string }).name)
    return { value: { command: 'x' } }
  })
  on('tool.list', () => ({ value: [{ name: 'Read' }] as never }))
  on('config.list', () => ({ value: [] }))
  on('session.id', () => ({ value: 's1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: rows as never }))
  on('tool.call', () => ({ result: {} }) as never)
  on('turn.complete', () => ({ text: '' }))
  on('ui.open', (_, e) => {
    opened.push({ id: e.id, title: e.title })
    return { value: { isPlaced: true } } as never
  })
  on('ui.log', () => ({ value: undefined }) as never)
}
const start = ($: Test$, surface: 'terminal' | 'desktop' | 'vscode' | 'mobile' = 'desktop') => $.session.start({ cwd: '/', surface, isInteractive: true })
const spawn = ($: Test$, input: Record<string, unknown> = {}) => $.agent.spawn({ prompt: 'p', description: 'Count files', subagentType: 'general-purpose', ...input } as never)
const tool = ($: Test$, agentId: string, name: string, id: string) => $.tool.call({ tool: name, agentId, tool_use_id: id } as never)
const usage = (i: number, o: number, cr = 0, cc = 0) => ({ input_tokens: i, output_tokens: o, cache_read_input_tokens: cr, cache_creation_input_tokens: cc, model: 'm' })
function answerSpawn(on: On, ids: string[], more: Record<string, unknown> = {}) {
  let i = 0
  on('agent.spawn', () => ({ agentId: ids[i++] ?? `x${i}`, model: 'm', ...more }) as never)
}

const bandProps = (bodyColumns = 100) => ({ hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns })
const paneProps = (bodyColumns = 80) => ({ title: 'x', isFocused: false, bodyColumns, placement: 'dock' })
// the terminal's clicks land only on the fullscreen layout: the main screen is mounted with isFullscreen false
const band = ($: Test$, surface: 'terminal' | 'desktop' | 'vscode' | 'mobile', isFullscreen = true) =>
  $.ui.mount({ plugin: 'mels-better-claude', surface, component: 'AbovePrompt', props: bandProps(), viewport: { columns: 100, rows: 40, isFullscreen } } as never)
const pane = ($: Test$, surface: 'terminal' | 'desktop' | 'vscode' | 'mobile') =>
  $.ui.mount({ plugin: 'mels-better-claude', surface, component: 'Pane', requestId: PANE, props: paneProps() } as never)
// every text the pane draws, joined
async function paneText($: Test$, surface: 'terminal' | 'desktop' | 'vscode' | 'mobile' = 'desktop'): Promise<string> {
  const ui = await pane($, surface)
  const texts = await ui.findAll({ type: 'Text' })
  await ui.unmount()
  return texts.map(t => String(t.text ?? '')).join('\n')
}
const run = ($: Test$, command: string, args = '') => $.command.run({ command, args } as never) as Promise<{ text?: string }>

for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
  test(`press opens pane for that agent (${surface})`, async ($, on) => {
    engine(on)
    answerSpawn(on, ['a1', 'a2'])
    await start($, surface)
    await spawn($, { description: 'First one' })
    await spawn($, { description: 'Second one' })
    const ui = await band($, surface)
    await ui.press({ key: 'agent-a1' })
    expect(opened.at(-1)).toEqual({ id: PANE, title: 'First one' })
    // another row retargets the same pane
    await ui.press({ key: 'agent-a2' })
    expect(opened.at(-1)).toEqual({ id: PANE, title: 'Second one' })
    await ui.unmount()
    expect(await paneText($, surface)).toContain('Second one')
  })
}

test('a team header opens its first teammate', async ($, on) => {
  engine(on)
  let i = 0
  on('agent.spawn', () => ({ agentId: `t${++i}`, model: 'm', teammateId: `m${i}@crew` }) as never)
  await start($)
  await spawn($, { name: 'm1' })
  await spawn($, { name: 'm2' })
  await clock.advance(2000)
  const ui = await band($, 'desktop')
  await ui.press({ key: 'team-open-crew' })
  expect(opened.at(-1)?.title).toBe('m1')
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
  test(`pane shows timeline and tokens (${surface})`, async ($, on) => {
    engine(on)
    answerSpawn(on, ['a1'])
    await start($, surface)
    await spawn($, { description: 'Count files', prompt: 'Count all the files in src and report' })
    await tool($, 'a1', 'Read', 'u1')
    await clock.advance(1500)
    await tool($, 'a1', 'Glob', 'u2')
    await $.turn.complete({ agentId: 'a1', answer: 'Found 12 files', reason: 'answer', usage: usage(1000, 500, 4000, 100) } as never)
    await run($, 'mel-agent', '1')
    const text = await paneText($, surface)
    expect(text).toContain('Count files')
    expect(text).toMatch(/Read/)
    expect(text).toMatch(/Glob/)
    expect(text).toMatch(/2 steps/)
    expect(text).toMatch(/1\.5k/)
    // the cache is counted apart
    expect(text).toMatch(/cache 4\.1k/)
    expect(text).toContain('Found 12 files')
    expect(text).toMatch(/done/)
  })
}

test('the pane follows the agent live and stays open after it ends', async ($, on) => {
  engine(on)
  answerSpawn(on, ['a1'])
  await start($)
  await spawn($)
  await run($, 'mel-agent', '1')
  // one drawing of the pane, kept: it is redrawn as the agent works
  const ui = await pane($, 'desktop')
  const shown = async () => (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join('\n')
  expect(await shown()).toMatch(/0 steps/)
  await tool($, 'a1', 'Grep', 'u1')
  expect(await shown()).toMatch(/1 step\b/)
  expect(await shown()).toMatch(/running/)
  await $.turn.complete({ agentId: 'a1', answer: 'ok', reason: 'answer', usage: usage(1, 1) } as never)
  expect(await shown()).toMatch(/done/)
  await ui.unmount()
})

test('a teammate pane shows the messages', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ agentId: 't1', model: 'm', teammateId: 'm1@crew' }) as never)
  await start($)
  await spawn($, { name: 'm1' })
  await $.tool.call({ tool: 'SendMessage', to: 'm1', message: 'please check the logs' } as never)
  await run($, 'mel-agent', '1')
  const text = await paneText($)
  expect(text).toContain('please check the logs')
  expect(text).toMatch(/teammate/)
})

test('/agents lists numbered', async ($, on) => {
  engine(on)
  answerSpawn(on, ['a1', 'a2', 'a3'])
  await start($)
  await spawn($, { description: 'Alpha' })
  await spawn($, { description: 'Beta' })
  await spawn($, { description: 'Gamma' })
  await $.turn.complete({ agentId: 'a2', answer: 'ok', reason: 'answer', usage: usage(1, 1) } as never)
  const { text } = await run($, 'mel-agents')
  const lines = String(text).split('\n').filter(Boolean)
  expect(lines[0]).toMatch(/^1\. Alpha — running/)
  expect(lines[1]).toMatch(/^2\. Beta — done/)
  expect(lines[2]).toMatch(/^3\. Gamma — running/)
})

test('/agents lists every agent beyond the row budget', async ($, on) => {
  engine(on)
  answerSpawn(on, Array.from({ length: 12 }, (_, i) => `a${i + 1}`))
  await start($)
  for (let k = 1; k <= 12; k++) await spawn($, { description: `Agent ${k}` })
  const { text } = await run($, 'mel-agents')
  expect(String(text).split('\n').filter(Boolean)).toHaveLength(12)
  expect(String(text)).toMatch(/12\. Agent 12 — running/)
})

test('/agent 2 opens the second', async ($, on) => {
  engine(on)
  answerSpawn(on, ['a1', 'a2'])
  await start($)
  await spawn($, { description: 'Alpha' })
  await spawn($, { description: 'Beta' })
  const r = await run($, 'mel-agent', '2')
  expect(opened.at(-1)).toEqual({ id: PANE, title: 'Beta' })
  expect(r.text).toMatch(/Beta/)
  const bad = await run($, 'mel-agent', '9')
  expect(bad.text).toMatch(/No agent 9/)
  const none = await run($, 'mel-agent', '')
  expect(none.text).toMatch(/\/mel-agent <n>/)
})

test('folded agent still opens', async ($, on) => {
  engine(on)
  answerSpawn(on, ['a1'])
  await start($)
  await spawn($, { description: 'Count files' })
  await tool($, 'a1', 'Read', 'u1')
  await $.turn.complete({ agentId: 'a1', answer: 'All done here', reason: 'answer', usage: usage(10, 5) } as never)
  // past FOLD_MS: the strip is folded away
  await clock.advance(9000)
  const ui = await band($, 'desktop')
  expect((await ui.findAll({ type: 'Svg' })).filter(f => /^agent /.test(String(f.props.alt)))).toHaveLength(0)
  await ui.unmount()
  const r = await run($, 'mel-agent', '1')
  expect(r.text).toMatch(/Count files/)
  expect(opened.at(-1)?.title).toBe('Count files')
  const text = await paneText($)
  expect(text).toContain('All done here')
  expect(text).toMatch(/Read/)
})

test('an agent whose strip a later batch cleared still opens, after the newer ones', async ($, on) => {
  engine(on)
  answerSpawn(on, ['a1', 'a2'])
  await start($)
  await spawn($, { description: 'Old one' })
  await $.turn.complete({ agentId: 'a1', answer: 'ok', reason: 'answer', usage: usage(1, 1) } as never)
  await clock.advance(9000)
  await spawn($, { description: 'New one' })
  const { text } = await run($, 'mel-agents')
  const lines = String(text).split('\n').filter(Boolean)
  expect(lines[0]).toMatch(/^1\. New one/)
  expect(lines[1]).toMatch(/^2\. Old one — done/)
  await run($, 'mel-agent', '2')
  expect(opened.at(-1)?.title).toBe('Old one')
})

test('remote agent shows no-detail line', async ($, on) => {
  engine(on)
  answerSpawn(on, ['r1'], { })
  await start($)
  await spawn($, { description: 'Remote job', workflow: true, tool_use_id: 'w1' })
  // never listed, no loop of its own: taken as a remote agent after a look is due
  await clock.advance(7000)
  await run($, 'mel-agent', '1')
  expect(await paneText($)).toContain('No local detail for this agent.')
})

test('no agents: /agents and /agent say so', async ($, on) => {
  engine(on)
  await start($)
  expect((await run($, 'mel-agents')).text).toMatch(/No agents/)
  expect((await run($, 'mel-agent', '1')).text).toMatch(/No agent 1|No agents/)
  expect(row('x')).toBeTruthy()
})

test('only mel-agents and mel-agent are registered', async ($, on) => {
  engine(on)
  await start($)
  expect(registered).toContain('mel-agents')
  expect(registered).toContain('mel-agent')
  expect(registered).not.toContain('agents')
  expect(registered).not.toContain('agent')
})

// two bars: the task list's bar and the agents of another; the number a row carries is the n /mel-agent opens
for (const surface of ['terminal', 'desktop'] as const) {
  test(`a row's number is the n that /mel-agent opens, with two bars (${surface})`, async ($, on) => {
    engine(on)
    answerSpawn(on, ['a1', 'a2', 'b1'])
    await start($, surface)
    await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'First', status: 'in_progress', activeForm: 'Doing first' }] } as never)
    await spawn($, { description: 'Alpha' })
    await spawn($, { description: 'Beta' })
    await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'Second', status: 'in_progress', activeForm: 'Doing second' }] } as never)
    await spawn($, { description: 'Gamma' })
    const lines = String((await run($, 'mel-agents')).text).split('\n').filter(Boolean)
    const ui = await band($, surface)
    const drawn: { name: string; n: number }[] = []
    if (surface === 'terminal') {
      // the number is the label of the Button in the row's gutter
      const names: Record<string, string> = { a1: 'Alpha', a2: 'Beta', b1: 'Gamma' }
      for (const b of await ui.findAll({ type: 'Button' })) {
        const id = /^agent-(\w+)$/.exec(String(b.key ?? ''))?.[1]
        if (id) drawn.push({ name: names[id] ?? '', n: Number(b.props.label) })
      }
    } else if (surface === 'desktop') {
      for (const f of await ui.findAll({ type: 'Svg' })) {
        const src = String(f.props.source)
        const m = /class="sn sg">(\d+)<\/text>/.exec(src)
        const alt = /^agent (\w+)/.exec(String(f.props.alt))
        if (m && alt) drawn.push({ name: alt[1] ?? '', n: Number(m[1]) })
      }
    }
    await ui.unmount()
    expect(drawn.length).toBe(3)
    for (const d of drawn) {
      expect(lines[d.n - 1]).toMatch(new RegExp(`^${d.n}\\. ${d.name}\\b`))
      await run($, 'mel-agent', String(d.n))
      expect(opened.at(-1)?.title).toBe(d.name)
    }
  })
}

test('the desktop row Button covers the row and is never wider, or its blank label ends in an ellipsis over the row', async ($, on) => {
  engine(on)
  answerSpawn(on, ['a1'])
  await start($)
  await spawn($, { description: 'Alpha' })
  const ui = await band($, 'desktop')
  const svg = (await ui.findAll({ type: 'Svg' })).find(f => /^agent /.test(String(f.props.alt)))
  const btn = await ui.find({ key: 'agent-a1' })
  await ui.unmount()
  expect(svg && btn).toBeTruthy()
  const label = String(btn?.props.label ?? '')
  // a figure space is a digit wide (7.8 px at the Button's 14 px, up to 9 in a wide face), with 12 px of padding
  const width = Number(svg?.props.width)
  expect([...label].length * 9 + 12).toBeLessThanOrEqual(width)
  expect([...label].length * 7.8 + 12).toBeGreaterThan(width * 0.84)
})

// the terminal's rows: no Button laid over the cells; the number is the press, in a gutter beside them
test('a terminal row has no Button over its cells and the number is the press', async ($, on) => {
  engine(on)
  answerSpawn(on, ['a1', 'a2'])
  await start($, 'terminal')
  await spawn($, { description: 'First one' })
  await spawn($, { description: 'Second one' })
  const ui = await band($, 'terminal')
  const buttons = (await ui.findAll({ type: 'Button' })).filter(b => /^agent-/.test(String(b.key ?? '')))
  expect(buttons.map(b => String(b.props.label))).toEqual(['1', '2'])
  // none is a blank label laid over the row
  expect(buttons.every(b => String(b.props.label).trim() !== '')).toBe(true)
  await ui.press({ key: 'agent-a2' })
  expect(opened.at(-1)?.title).toBe('Second one')
  await ui.unmount()
})

test('on the terminal main screen a row has no Button and its number is dim text', async ($, on) => {
  engine(on)
  answerSpawn(on, ['a1', 'a2'])
  await start($, 'terminal')
  await spawn($, { description: 'First one' })
  await spawn($, { description: 'Second one' })
  const ui = await band($, 'terminal', false)
  expect((await ui.findAll({ type: 'Button' })).filter(b => /^agent-/.test(String(b.key ?? '')))).toHaveLength(0)
  const texts = (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? ''))
  expect(texts).toContain('1')
  expect(texts).toContain('2')
  await ui.unmount()
})

test('the pane shows the last 12 calls and counts the earlier ones', async ($, on) => {
  engine(on)
  answerSpawn(on, ['a1'])
  await start($)
  await spawn($)
  for (let i = 0; i < 20; i++) await tool($, 'a1', `Tool${i}`, `u${i}`)
  await run($, 'mel-agent', '1')
  const text = await paneText($)
  expect(text).toContain('… 8 earlier')
  expect(text).toContain('Tool19')
  expect(text).toContain('Tool8')
  expect(text).not.toContain('Tool7 ')
  expect(text).not.toMatch(/Tool7\b/)
})

test('once done the pane puts the answer before the timeline', async ($, on) => {
  engine(on)
  answerSpawn(on, ['a1'])
  await start($)
  await spawn($)
  await tool($, 'a1', 'Read', 'u1')
  await $.turn.complete({ agentId: 'a1', answer: 'Found 12 files', reason: 'answer', usage: usage(10, 5) } as never)
  await run($, 'mel-agent', '1')
  const text = await paneText($)
  expect(text.indexOf('Found 12 files')).toBeGreaterThan(-1)
  expect(text.indexOf('Found 12 files')).toBeLessThan(text.indexOf('Timeline'))
})

test('a loop heard from a remote agent shows its detail in the pane', async ($, on) => {
  engine(on)
  answerSpawn(on, ['r1'])
  await start($)
  await spawn($, { workflow: { runId: 'w', agentIndex: 0 } })
  await clock.advance(10_000)
  await run($, 'mel-agent', '1')
  expect(await paneText($)).toContain('No local detail')
  await tool($, 'r1', 'Grep', 'u1')
  const text = await paneText($)
  expect(text).not.toContain('No local detail')
  expect(text).toContain('Grep')
})
