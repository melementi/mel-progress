import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'


let clock: ReturnType<typeof mock.clock>
let model = 'claude-opus-5-6'
let blits: string[] = []
let writes = 0
let running: Promise<void> | null = null
let stop = () => {}
// what the tool does while its call is open
let during: ((tool: string) => Promise<void>) | null = null

function engine(on: On, held: Record<string, unknown> = {}) {
  model = 'claude-opus-5-6'
  blits = []
  writes = 0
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
  on('turn.start', () => ({}) as never)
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


const spawn = ($: Engine, id: string) => $.agent.spawn({ prompt: id, description: `Agent ${id}`, subagentType: 'general-purpose' } as never)
const AMBER = '#AD6400'
const start = ($: Engine) => $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
const alts = async ($: Engine) => (await pictures($)).map(p => p.alt).join('\n')

test('a terminal that hides agent rows is sent no frame of one', async ($, on) => {
  engine(on, { view: { terminal: { agents: false } } })
  await start($)
  await todo($, 'One', 'Two')
  await spawn($, 'a1')
  const ui = await band($, 'terminal')
  await clock.advance(3000)
  expect(blits.filter(k => k.startsWith('strip-'))).toEqual([])
  await ui.unmount()
})

// holds the next call open until let go
function hold() {
  let go = () => {}
  const gate = new Promise<void>(r => (go = r))
  let reached = () => {}
  const open = new Promise<void>(r => (reached = r))
  during = async () => {
    reached()
    await gate
  }
  return { open, go: () => go() }
}

test('an approved call stops saying it needs approval while it runs', async ($, on) => {
  engine(on)
  on('classic.PermissionRequest', () => ({}) as never)
  await start($)
  await todo($, 'One', 'Two')
  await spawn($, 'a1')
  const held = hold()
  const call = $.tool.call({ tool: 'Bash', agentId: 'a1', tool_use_id: 'u1', command: 'x' } as never)
  await Promise.race([held.open, call])
  await $.classic.PermissionRequest({ hook_event_name: 'PermissionRequest', agent_id: 'a1', tool_name: 'Bash', tool_input: {} } as never)
  expect(await alts($)).toContain('Needs approval')
  // allowed: the engine raises tool.run, and the command goes on for a while
  running = new Promise<void>(r => (stop = r))
  held.go()
  await clock.advance(10)
  expect(await alts($)).not.toContain('Needs approval')
  stop()
  await call
})

test('a plan put before the person turns the open bar amber until it is answered', async ($, on) => {
  engine(on)
  await start($)
  await todo($, 'One', 'Two')
  const held = hold()
  const call = $.tool.call({ tool: 'ExitPlanMode' } as never)
  await Promise.race([held.open, call])
  expect(await track($)).toContain(`fill="${AMBER}"`)
  held.go()
  await call
  expect(await track($)).not.toContain(`fill="${AMBER}"`)
})

test('agent rows that change every second do not write the store', async ($, on) => {
  engine(on)
  await start($)
  await todo($, 'One', 'Two')
  await spawn($, 'a1')
  await clock.advance(2100)
  const before = writes
  for (const t of ['Read', 'Grep', 'Edit']) {
    await $.tool.call({ tool: t, agentId: 'a1', tool_use_id: t } as never)
    await clock.advance(1100)
  }
  expect(writes).toBe(before)
})

test('a terminal with nothing set shows an agent row with its own task progress', async ($, on) => {
  engine(on)
  await start($)
  await todo($, 'One', 'Two')
  await spawn($, 'a1')
  await $.tool.call({ tool: 'TodoWrite', agentId: 'a1', tool_use_id: 't1', todos: [{ content: 'Look', activeForm: 'Look', status: 'completed' }, { content: 'Tell', activeForm: 'Tell', status: 'in_progress' }] } as never)
  await clock.advance(1100)
  const ui = await band($, 'terminal')
  const row = (await ui.findAll({ type: 'Raster' })).find(r => String(r.key).startsWith('strip-'))
  const words = new Uint32Array(Uint8Array.from(atob(String(row?.props.cells)), c => c.charCodeAt(0)).buffer)
  let text = ''
  for (let i = 0; i < words.length; i += 3) text += String.fromCodePoint(words[i] ?? 32)
  await ui.unmount()
  expect(text).toContain('Agent a1')
  expect(text).toContain('1/2')
})
