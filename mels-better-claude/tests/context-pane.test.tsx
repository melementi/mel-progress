import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

type Row = Record<string, unknown>
const PANE = 'mels-better-claude-context'
let agents: Row[] = []
let clock: ReturnType<typeof mock.clock>
let usage: { tokens?: number; window?: number; percent?: number } = {}

const agent = (id: string, more: Row = {}): Row => ({
  id, description: 'd ' + id, type: 'general-purpose', status: 'running', kind: 'local_agent', taskStatus: 'running',
  label: '', startTime: 1, cwd: '/', tokenCount: 0, tokenSamples: [], ...more,
})

function engine(on: On) {
  agents = []
  usage = { tokens: 142000, window: 200000, percent: 71 }
  mock.env(on, {})
  mock.store(on)
  clock = mock.clock(on, { now: 1_000_000 })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('tool.list', () => ({ value: [{ name: 'Read' }] as never }))
  on('config.list', () => ({ value: [] }))
  on('session.id', () => ({ value: 's1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: agents as never }))
  on('session.usage', () => ({ value: { context: usage } }) as never)
  on('session.measure', () => ({ changed: [] }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.log', () => ({ value: undefined }) as never)
}
async function paneText($: Engine): Promise<string> {
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'mels-better-claude', surface: 'desktop', component: 'Pane', requestId: PANE, props: { title: 'Context', isFocused: false, bodyColumns: 80, placement: 'dock' } } as never)
  const texts = (await ui.findAll({ type: 'Text' })).map((t) => String(t.text ?? '')).join('\n')
  await ui.unmount()
  return texts
}

test('pane shows the session line', async ($, on) => {
  engine(on)
  const t = await paneText($)
  expect(t).toContain('Session')
  expect(t).toContain('142k / 200k (71%)')
  expect(t).toContain('No agents running')
})

test('pane lists live agents with tokens and share, not finished ones', async ($, on) => {
  engine(on)
  agents = [
    agent('a', { name: 'alpha', tokenCount: 100000, contextWindowSize: 200000 }),
    agent('b', { name: 'beta', tokenCount: 950, status: 'waiting', contextWindowSize: 1000000 }),
    agent('c', { name: 'gamma', status: 'completed', tokenCount: 7000 }),
  ]
  const t = await paneText($)
  expect(t).toContain('alpha')
  expect(t).toContain('100k')
  expect(t).toContain('50%')
  expect(t).toContain('beta')
  expect(t).toContain('950')
  expect(t).not.toContain('gamma')
  expect(t).not.toContain('No agents running')
})

test('agent without a window shows tokens only', async ($, on) => {
  engine(on)
  agents = [agent('a', { name: 'alpha', tokenCount: 42000 })]
  const t = await paneText($)
  expect(t).toContain('alpha')
  expect(t).toContain('42k')
  expect(t).not.toMatch(/alpha[^\n]*%/)
})

test('session without a window shows tokens only', async ($, on) => {
  engine(on)
  usage = { tokens: 142000 }
  const t = await paneText($)
  expect(t).toContain('142k')
  expect(t).not.toContain('142k /')
})

test('an open pane follows the agents while the main reading is steady', async ($, on) => {
  engine(on)
  agents = [agent('a', { name: 'alpha', tokenCount: 42000, contextWindowSize: 200000 })]
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'mels-better-claude', surface: 'desktop', component: 'Pane', requestId: PANE, props: { title: 'Context', isFocused: false, bodyColumns: 80, placement: 'dock' } } as never)
  const read = async () => (await ui.findAll({ type: 'Text' })).map((t) => String(t.text ?? '')).join('\n')
  expect(await read()).toContain('42k')
  agents = [agent('a', { name: 'alpha', tokenCount: 88000, contextWindowSize: 200000 })]
  await clock.advance(2000)
  expect(await read()).toContain('88k')
  await ui.unmount()
})
