import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { formatTokens, lookOf, rowText, teamText } from '../hooks/rows'
import type { AgentDetail, AgentRun, Plan } from '../types'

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
  // the terminal draws agent rows only when its profile says so
  mock.store(on, { view: { terminal: { agents: true } } })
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



const run = (more: Partial<AgentRun> = {}): AgentRun => ({ id: 'a', title: 'Count files', state: 'running', tool: 'Read', startedAt: 0, endedAt: null, depth: 0, steps: 4, tokens: 18_000, ...more })

test('rowText unit cases', () => {
  expect(rowText(run(), 42_000, 100)).toBe('Count files · Read · 4 steps · 42s · 18k')
  expect(rowText(run({ steps: 1 }), 42_000, 100)).toBe('Count files · Read · 1 step · 42s · 18k')
  // tokens go first, then the tool
  expect(rowText(run(), 42_000, 39)).toBe('Count files · Read · 4 steps · 42s')
  expect(rowText(run(), 42_000, 33)).toBe('Count files · 4 steps · 42s')
  // before the first count
  expect(rowText(run({ tokens: 0 }), 42_000, 100)).toBe('Count files · Read · 4 steps · 42s · …')
  // a finished row has no tool and stops its clock
  expect(rowText(run({ state: 'done', endedAt: 30_000 }), 99_000, 100)).toBe('Count files · 4 steps · 30s · 18k')
  // never wider than the room
  for (let c = 1; c < 60; c++) expect([...rowText(run({ title: 'A rather long agent name' }), 42_000, c)].length).toBeLessThanOrEqual(c)
})

test('token figures', () => {
  expect([950, 999, 1000, 1500, 9949, 18_000, 17_950, 999_600, 1_200_000, 12_400_000].map(formatTokens)).toEqual(['950', '999', '1k', '1.5k', '9.9k', '18k', '18k', '1M', '1.2M', '12M'])
})

test('a resting teammate reads idle, a waiting one waits for a message', () => {
  const mate = (status: AgentRun['status']) => run({ kind: 'teammate', team: 't', status, state: 'done', endedAt: 5000 })
  expect(rowText(mate('idle'), 99_000, 100)).toBe('Count files · idle · 4 steps · 5s · 18k')
  expect(rowText(mate('waiting'), 99_000, 100)).toBe('Count files · waiting for a message · 4 steps · 5s · 18k')
})

test('looks: pulse, grey, green, red', () => {
  const m = (status: AgentRun['status'], state: AgentRun['state'] = 'done') => run({ kind: 'teammate', team: 'c', status, state })
  expect([m('running', 'running'), m('running'), m('idle'), m('waiting'), m('done'), m('failed', 'error')].map(lookOf)).toEqual(['running', 'running', 'rest', 'rest', 'done', 'error'])
  // a subagent follows its strip state, whatever its detail says
  expect(lookOf(run({ state: 'waiting' }))).toBe('waiting')
  expect(lookOf(run({ state: 'done', status: 'idle' }))).toBe('done')
})

test('team header text', () => {
  const m = (status: AgentRun['status'], state: AgentRun['state'] = 'running') => run({ kind: 'teammate', team: 'crew', status, state })
  expect(teamText('crew', [m('running'), m('running'), m('idle', 'done')])).toBe('Team crew · 2 working · 1 idle')
  expect(teamText('crew', [m('done', 'done'), m('failed', 'error')])).toBe('Team crew · 1 done · 1 failed')
})

// the cells of a terminal Raster as text, one string per row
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

const props = (bodyColumns: number) => ({ hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns })

// every agent row the band draws, as text: terminal rasters decoded, desktop drawings by their alt (an array child's key
// does not reach the tree the test reads)
async function bandRows($: Test$, surface: 'terminal' | 'desktop', cols: number): Promise<{ keys: string[]; text: string[]; src: string[] }> {
  const ui = await $.ui.mount({ plugin: 'mels-better-claude', surface, component: 'AbovePrompt', props: props(cols) } as never)
  let keys: string[] = []
  let text: string[] = []
  let src: string[] = []
  if (surface === 'terminal') {
    const found = (await ui.findAll({ type: 'Raster' })).filter(f => String(f.key ?? '').startsWith('strip-'))
    keys = found.map(f => String(f.key))
    text = found.map(f => cellRows(String(f.props.cells), Number(f.props.columns))[0] ?? '')
  } else {
    const found = (await ui.findAll({ type: 'Svg' })).filter(f => /^(agent |Team |\d+ more agent)/.test(String(f.props.alt)))
    text = found.map(f => String(f.props.alt).replace(/^agent /, ''))
    src = found.map(f => String(f.props.source))
    keys = text.map(t => (t.startsWith('Team ') ? `team-${t.split(' ')[1]}` : /more agent/.test(t) ? '+' : 'agent'))
  }
  await ui.unmount()
  return { keys, text, src }
}

async function agentsWith($: Test$, on: On, n: number, extra: Record<string, unknown> = {}) {
  let i = 0
  on('agent.spawn', () => ({ agentId: `a${++i}`, model: 'm', ...extra }) as never)
  await start($)
  for (let k = 1; k <= n; k++) await spawn($, { description: `Agent ${k}` })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`row shows name tool steps time tokens (${surface})`, async ($, on) => {
    engine(on)
    await agentsWith($, on, 1)
    await tool($, 'a1', 'Read', 'u1')
    await tool($, 'a1', 'Glob', 'u2')
    rows = [row('a1', { tokenCount: 18_000 })]
    await clock.advance(42_000)
    const r = await bandRows($, surface, 120)
    expect(r.keys.length).toBe(1)
    if (surface === 'terminal') expect(r.keys[0]).toMatch(/^strip-.*-a1$/)
    expect(r.text[0]).toMatch(/Agent 1/)
    expect(r.text[0]).toMatch(/Glob · 2 steps · 4\ds · 18k/)
  })

  test(`a row waits with … before the first token count (${surface})`, async ($, on) => {
    engine(on)
    await agentsWith($, on, 1)
    const r = await bandRows($, surface, 120)
    expect(r.text[0]).toMatch(/0 steps · \ds · …/)
  })

  test(`narrow band drops tokens then tool (${surface})`, async ($, on) => {
    engine(on)
    await agentsWith($, on, 1)
    await tool($, 'a1', 'Glob', 'u1')
    rows = [row('a1', { tokenCount: 18_000 })]
    await clock.advance(5000)
    // what the row draws: the terminal's cells, the desktop's drawing source (its alt always says it all)
    const shown = async (cols: number) => {
      const r = await bandRows($, surface, cols)
      return surface === 'terminal' ? r.text : r.src
    }
    const wide = await shown(120)
    expect(wide[0]).toContain('18k')
    expect(wide[0]).toContain('Glob')
    if (surface === 'terminal') {
      const mid = await shown(40)
      expect(mid[0]).not.toContain('18k')
      expect(mid[0]).toContain('Glob')
      const thin = await shown(28)
      expect(thin[0]).not.toContain('18k')
      expect(thin[0]).not.toContain('Glob')
      expect(thin[0]).toContain('1 step')
      for (const c of [40, 28, 20, 12, 6]) for (const t of await shown(c)) expect(t.length).toBeLessThanOrEqual(c)
    } else {
      // the narrowest picture has room for all of it beside so short a name, and no small bar
      const narrow = await shown(10)
      expect(narrow[0]).toContain('Glob')
      expect(narrow[0]).not.toContain('class="lk"')
      expect(wide[0]).toContain('class="lk"')
    }
  })

  test(`12 agents show +N more (${surface})`, async ($, on) => {
    engine(on)
    await agentsWith($, on, 12)
    const r = await bandRows($, surface, 100)
    // one bar of a single plan: 5 rows at most, the last "+N more agents"
    expect(r.keys.length).toBeLessThanOrEqual(5)
    expect(r.keys.at(-1)).toMatch(surface === 'terminal' ? /-\+$/ : /^\+$/)
    expect(r.text.at(-1)).toMatch(/more agents/)
    const hidden = Number(/(\d+) more agents/.exec(r.text.at(-1) ?? '')?.[1])
    expect(hidden + r.keys.length - 1).toBe(12)
  })

  test(`team header counts (${surface})`, async ($, on) => {
    engine(on)
    let i = 0
    on('agent.spawn', () => ({ agentId: `t${++i}`, model: 'm', teammateId: `m${i}@crew` }) as never)
    await start($)
    for (let k = 1; k <= 3; k++) await spawn($, { name: `m${k}` })
    await $.turn.complete({ agentId: 't3', answer: 'ok', reason: 'answer', usage: usage(1, 1) } as never)
    await clock.advance(2000)
    const r = await bandRows($, surface, 120)
    expect(r.keys.length).toBe(4)
    expect(r.keys[0]).toMatch(/team-crew$/)
    expect(r.text[0]).toMatch(/Team crew · 2 working · 1 idle/)
    expect(r.text[3]).toMatch(/idle/)
    expect(r.text[1]).not.toMatch(/idle/)
  })
}

test('a resting teammate is grey and still, a working one pulses (desktop)', async ($, on) => {
  engine(on)
  let i = 0
  on('agent.spawn', () => ({ agentId: `t${++i}`, model: 'm', teammateId: `m${i}@crew` }) as never)
  await start($)
  for (let k = 1; k <= 2; k++) await spawn($, { name: `m${k}` })
  await $.turn.complete({ agentId: 't2', answer: 'ok', reason: 'answer', usage: usage(1, 1) } as never)
  await clock.advance(2000)
  const r = await bandRows($, 'desktop', 120)
  const [, working, resting] = r.src
  expect(working).toContain('class="sd"')
  expect(resting).toContain('#8A8A8A')
  expect(resting).not.toContain('class="sd"')
  expect(resting).not.toContain('fill-opacity=".32"')
})
