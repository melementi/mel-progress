import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

type Test$ = Engine
type Surface = 'terminal' | 'desktop' | 'vscode' | 'mobile'
type Row = Record<string, unknown>

const NOW = 1_000_000
const wait = (ms: number) => new Promise<void>(r => (globalThis as unknown as { setTimeout: (f: () => void, n: number) => void }).setTimeout(r, ms))
const LONG = 'I changed the retry logic in sync.ts and added a test for the timeout case. All tests pass now.'
let forks: Record<string, unknown>[] = []
let fills: Record<string, unknown>[] = []
let suggests: string[] = []
let submits: unknown[] = []
let logs: string[] = []
let surfaces: Surface[] = ['terminal']
let agents: Row[] = []
let draft = ''
let reply: { isAnswered: boolean; text?: string; reason?: string } | 'throw' = { isAnswered: true, text: '*Run the full test suite\nRead sync.ts again\nCommit the change' }
let forkDelay = 0
let clock: ReturnType<typeof mock.clock>
let sessionId = 's1'

function engine(on: On, stored: Record<string, unknown> = {}) {
  forks = []
  fills = []
  suggests = []
  submits = []
  logs = []
  surfaces = ['terminal']
  agents = []
  draft = ''
  reply = { isAnswered: true, text: '*Run the full test suite\nRead sync.ts again\nCommit the change' }
  forkDelay = 0
  sessionId = 's1'
  mock.env(on, {})
  // the card ships off: these cases are of a person who turned it on for the terminal
  mock.store(on, { nextSteps: 'terminal', ...stored })
  on('turn.complete', () => ({ text: '' }) as never)
  on('session.end', (_, e) => ({ sessionId: (e as { sessionId: string }).sessionId }) as never)
  on('turn.start', (_, e) => ({ turnId: String((e as { turnId?: string }).turnId ?? 't') }) as never)
  on('theme.set', () => ({ value: { isDrawn: true, requestId: 'x' } }) as never)
  clock = mock.clock(on, { now: NOW })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('tool.list', () => ({ value: [{ name: 'Read' }] as never }))
  on('config.list', () => ({ value: [] }))
  on('session.id', () => ({ value: sessionId }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: agents as never }))
  on('tool.call', () => ({ result: {} }) as never)
  on('command.list', () => ({ value: [{ name: 'review', description: '', source: 'builtin' }] as never }))
  on('session.surfaces', () => ({ value: surfaces as never }))
  on('model.fork', async (_, e) => {
    forks.push(e as never)
    if (forkDelay) await wait(forkDelay)
    if (reply === 'throw') throw new Error('boom')
    return { value: { usage: {}, ...reply } as never }
  })
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } as never }))
  on('prompt.fill', (_, e) => {
    fills.push(e as never)
    return { isFilled: true } as never
  })
  on('prompt.submit', (_, e) => {
    submits.push(e)
    return { text: (e as { text: string }).text } as never
  })
  on('prompt.suggest', (_, e) => {
    suggests.push((e as { text: string }).text)
    return { isShown: true } as never
  })
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.log', (_, e) => {
    logs.push(String((e as { message?: string }).message ?? JSON.stringify(e)))
    return { value: undefined } as never
  })
}
const start = ($: Test$, surface: Surface = 'terminal') => $.session.start({ cwd: '/', surface, isInteractive: true })
const flush = () => wait(30)
const end = async ($: Test$, answer = LONG, more: Record<string, unknown> = {}) => {
  await $.turn.complete({ answer, reason: 'answer', turnId: 't1', durationMs: 5, isAborted: false, ...more } as never)
  await clock.advance(2)
  await flush()
}
const bandProps = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 100 }
const band = ($: Test$, surface: Surface, columns = 100) =>
  $.ui.mount({ plugin: 'mels-better-claude', surface, component: 'AbovePrompt', props: { ...bandProps, bodyColumns: columns }, viewport: { columns, rows: 40, isFullscreen: true } } as never)
const keys = async (ui: Awaited<ReturnType<typeof band>>) =>
  (await ui.findAll({ type: 'Button' })).map(b => String(b.key ?? b.props?.label ?? ''))
const spawn = ($: Test$) => $.agent.spawn({ prompt: 'p', description: 'Count files', subagentType: 'general-purpose' } as never)

test('an eligible turn end makes one fork, no effort, a card of three rows with #1 Recommended', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ agentId: 'a1', model: 'm' }) as never)
  await start($)
  await end($)
  expect(forks).toHaveLength(1)
  expect(Object.keys(forks[0]!)).not.toContain('effort')
  expect(String(forks[0]!.prompt)).toContain('NONE')
  expect(suggests).toEqual(['Run the full test suite'])
  const ui = await band($, 'terminal')
  expect(await keys(ui)).toEqual(expect.arrayContaining(['next-1', 'next-2', 'next-3', 'next-0']))
  const text = (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join('|')
  expect(text).toContain('Next steps')
  expect(text).toContain('Recommended')
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.find(b => b.key === 'next-1')?.props?.hotkey).toBe('1')
  expect(buttons.find(b => b.key === 'next-0')?.props?.hotkey).toBe('0')
  expect(logs.filter(l => /skipped|refused|declined|failed/i.test(l))).toEqual([])
})

test('the card draws below the bars, on terminal and desktop', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ agentId: 'a1', model: 'm' }) as never)
  surfaces = ['terminal', 'desktop']
  await start($)
  await end($)
  await spawn($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await band($, surface)
    const ks = await keys(ui)
    expect(ks).toContain('next-1')
    const bar = ks.findIndex(k => k.startsWith('agent-'))
    if (bar >= 0) expect(bar).toBeLessThan(ks.indexOf('next-1'))
    await ui.unmount()
  }
})

test('mode off: no fork', async ($, on) => {
  engine(on, { nextSteps: 'off' })
  await start($)
  await end($)
  expect(forks).toHaveLength(0)
})

test('terminal mode with only the desktop attached: no fork', async ($, on) => {
  engine(on)
  surfaces = ['desktop']
  await start($, 'desktop')
  await end($)
  expect(forks).toHaveLength(0)
})

test('everywhere mode with only the desktop attached: fork', async ($, on) => {
  engine(on, { nextSteps: 'everywhere' })
  surfaces = ['desktop']
  await start($, 'desktop')
  await end($)
  expect(forks).toHaveLength(1)
})

test('a live agent blocks the fork, an idle one does not', async ($, on) => {
  engine(on)
  await start($)
  agents = [{ id: 'a1', description: 'd', status: 'running', tokenCount: 0, tokenSamples: [] }]
  await end($)
  expect(forks).toHaveLength(0)
  agents = [{ id: 'a1', description: 'd', status: 'waiting', tokenCount: 0, tokenSamples: [] }]
  await end($)
  expect(forks).toHaveLength(0)
  agents = [{ id: 'a1', description: 'd', status: 'completed', tokenCount: 0, tokenSamples: [] }]
  await end($)
  expect(forks).toHaveLength(1)
})

for (const tool of ['mcp__ccd_turn__wrap_up', 'AskUserQuestion']) {
  test(`last tool ${tool} blocks the fork; a new turn clears it`, async ($, on) => {
    engine(on)
    await start($)
    await $.turn.start({ turnId: 't0' } as never)
    await $.tool.call({ tool, tool_use_id: 'u1', recap: 'Done.', ask: 'Commit it?' } as never)
    await end($)
    expect(forks).toHaveLength(0)
    await $.turn.start({ turnId: 't1' } as never)
    await $.tool.call({ tool: 'Read', tool_use_id: 'u2' } as never)
    await end($)
    expect(forks).toHaveLength(1)
  })
}

test('a short answer, an aborted turn and an agent turn: no fork', async ($, on) => {
  engine(on)
  await start($)
  await end($, 'Done.')
  await end($, LONG, { reason: 'aborted', isAborted: true })
  await end($, LONG, { agentId: 'sub1' })
  expect(forks).toHaveLength(0)
})

test('headless: no surfaces, no fork', async ($, on) => {
  engine(on)
  surfaces = []
  await start($)
  await end($)
  expect(forks).toHaveLength(0)
})

for (const r of [{ isAnswered: true, text: 'NONE' }, { isAnswered: false, reason: 'api-error' }, { isAnswered: true, text: 'Next:\n\n' }, 'throw'] as const) {
  test(`fork answer ${JSON.stringify(r)}: no card, no failure`, async ($, on) => {
    engine(on)
    reply = r
    await start($)
    await end($)
    expect(forks).toHaveLength(1)
    const ui = await band($, 'terminal')
    expect((await keys(ui)).filter(k => k.startsWith('next-'))).toEqual([])
    expect(suggests).toEqual([])
    expect(logs.filter(l => /fail|error|boom/i.test(l))).toEqual([])
  })
}

test('one turn end during a fork makes exactly one fork call', async ($, on) => {
  engine(on)
  forkDelay = 80
  await start($)
  await $.turn.complete({ answer: LONG, reason: 'answer', turnId: 't1', durationMs: 5, isAborted: false } as never)
  await clock.advance(2)
  await $.turn.complete({ answer: LONG, reason: 'answer', turnId: 't1', durationMs: 5, isAborted: false } as never)
  await clock.advance(2)
  await wait(200)
  expect(forks).toHaveLength(1)
})

test('the commands list is sent; a /command not in the session is dropped', async ($, on) => {
  engine(on)
  reply = { isAnswered: true, text: '*/review the diff\n/nothere now\nRun it' }
  await start($)
  await end($)
  expect(String(forks[0]!.prompt)).toContain('/review')
  const ui = await band($, 'terminal')
  const texts = (await ui.findAll({ type: 'Button' })).map(b => JSON.stringify(b.props))
  expect(texts.join('|')).not.toContain('nothere')
})

test('key 1 on an empty prompt drafts suggestion 1 and does not submit', async ($, on) => {
  engine(on)
  await start($)
  await end($)
  const ui = await band($, 'terminal')
  await ui.press({ key: 'next-1' })
  expect(fills.map(f => f.text)).toEqual(['Run the full test suite'])
  expect(submits).toEqual([])
})

test('a press with text already in the box takes nothing', async ($, on) => {
  engine(on)
  await start($)
  await end($)
  draft = 'my own words'
  const ui = await band($, 'terminal')
  await ui.press({ key: 'next-2' })
  expect(fills).toEqual([])
})

test('key 0 dismisses the card; a new turn also hides it', async ($, on) => {
  engine(on)
  await start($)
  await end($)
  let ui = await band($, 'terminal')
  await ui.press({ key: 'next-0' })
  ui = await band($, 'terminal')
  expect((await keys(ui)).filter(k => k.startsWith('next-'))).toEqual([])
  await end($)
  ui = await band($, 'terminal')
  expect(await keys(ui)).toContain('next-1')
  await $.turn.start({ turnId: 't2' } as never)
  ui = await band($, 'terminal')
  expect((await keys(ui)).filter(k => k.startsWith('next-'))).toEqual([])
})

test("the engine's own suggestion is rewritten to #1 while the card is up", async ($, on) => {
  engine(on)
  await start($)
  await end($)
  suggests = []
  const r = await $.prompt.suggest({ text: 'something else', origin: { kind: 'suggestion' } } as never)
  void r
  expect(suggests.at(-1)).toBe('Run the full test suite')
})

test('a suggestion is cleaned of escape sequences before it is drawn', async ($, on) => {
  engine(on)
  reply = { isAnswered: true, text: '*Run \x1b[31mthe tests\x1b[0m now\u202e' }
  await start($)
  await end($)
  expect(suggests).toEqual(['Run the tests now'])
})

test('a choice the store holds in no known word: the default, off', async ($, on) => {
  engine(on, { nextSteps: 'odd' })
  await start($)
  await end($)
  expect(forks).toHaveLength(0)
})


test('a fork that resolves after a session switch draws no card and suggests nothing', async ($, on) => {
  engine(on)
  forkDelay = 80
  await start($)
  await $.turn.complete({ answer: LONG, reason: 'answer', turnId: 't1', durationMs: 5, isAborted: false } as never)
  await clock.advance(2)
  await wait(10)
  sessionId = 's2'
  await wait(200)
  expect(forks).toHaveLength(1)
  expect(suggests).toEqual([])
  const ui = await band($, 'terminal')
  expect((await keys(ui)).filter(k => k.startsWith('next-'))).toEqual([])
})

test('session.start resets the last tool and the fork flag', async ($, on) => {
  engine(on)
  await start($)
  await $.turn.start({ turnId: 't0' } as never)
  await $.tool.call({ tool: 'AskUserQuestion', tool_use_id: 'u1' } as never)
  await start($)
  await end($)
  expect(forks).toHaveLength(1)
})

test('session.end resets the last tool', async ($, on) => {
  engine(on)
  await start($)
  await $.turn.start({ turnId: 't0' } as never)
  await $.tool.call({ tool: 'AskUserQuestion', tool_use_id: 'u1' } as never)
  await $.session.end({ sessionId: 's1' } as never)
  await end($)
  expect(forks).toHaveLength(1)
})

test('an agent turn start does not reset the last main tool: no fork after AskUserQuestion', async ($, on) => {
  engine(on)
  await start($)
  await $.turn.start({ turnId: 't0' } as never)
  await $.tool.call({ tool: 'AskUserQuestion', tool_use_id: 'u1' } as never)
  await $.turn.start({ turnId: 'a1', agentId: 'sub1' } as never)
  await end($)
  expect(forks).toHaveLength(0)
})

test('an agent turn start leaves the card up', async ($, on) => {
  engine(on)
  await start($)
  await end($)
  await $.turn.start({ turnId: 'a1', agentId: 'sub1' } as never)
  const ui = await band($, 'terminal')
  expect(await keys(ui)).toContain('next-1')
})

test('an agent turn start does not drop a fork in flight', async ($, on) => {
  engine(on)
  forkDelay = 80
  await start($)
  await end($)
  await $.turn.start({ turnId: 'a1', agentId: 'sub1' } as never)
  await wait(200)
  const ui = await band($, 'terminal')
  expect(await keys(ui)).toContain('next-1')
})

test('a pending agent blocks the fork', async ($, on) => {
  engine(on)
  await start($)
  agents = [{ id: 'a1', description: 'd', status: 'pending', tokenCount: 0, tokenSamples: [] }]
  await end($)
  expect(forks).toHaveLength(0)
})

const turnFrom = async ($: Test$, origin: Record<string, unknown>) => {
  await $.prompt.submit({ text: 'go', origin } as never)
  await $.turn.start({ turnId: 't1' } as never)
  await end($)
}

for (const kind of ['scheduled-trigger', 'task-notification', 'peer']) {
  test(`a turn that began as ${kind} makes no fork`, async ($, on) => {
    engine(on)
    await start($)
    await turnFrom($, { kind })
    expect(forks).toHaveLength(0)
  })
}

for (const origin of [{ kind: 'composer' }, { kind: 'bridge' }, { kind: 'slack-ping' }, { kind: 'sdk' }, { kind: 'plugin', name: 'mels-better-claude', asUser: true }]) {
  test(`a turn the person started (${origin.kind}) makes a fork`, async ($, on) => {
    engine(on)
    await start($)
    await turnFrom($, origin)
    expect(forks).toHaveLength(1)
  })
}

test('an sdk turn with no surface attached makes no fork', async ($, on) => {
  engine(on)
  await start($)
  surfaces = []
  await turnFrom($, { kind: 'sdk' })
  expect(forks).toHaveLength(0)
})

test('a scheduled turn after a person turn makes no fork; the next person turn does', async ($, on) => {
  engine(on)
  await start($)
  await turnFrom($, { kind: 'composer' })
  expect(forks).toHaveLength(1)
  await clock.advance(2)
  await wait(50)
  await turnFrom($, { kind: 'scheduled-trigger' })
  expect(forks).toHaveLength(1)
  await turnFrom($, { kind: 'composer' })
  expect(forks).toHaveLength(2)
})

test("another plugin's suggestion is left alone while the card is up", async ($, on) => {
  engine(on)
  await start($)
  await end($)
  suggests = []
  await $.prompt.suggest({ text: 'theirs', origin: { kind: 'plugin', name: 'other' } } as never)
  expect(suggests.at(-1)).toBe('theirs')
})
