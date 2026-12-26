import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { BETWEEN_MS, FIRST_CALLS, FIRST_MS, MORE_CALLS, asTopics, cleanPage, isDue, lookPrompt, newWatch, parseNote, surfacesAllow, withTopic } from '../hooks/should-know'

type Test$ = Engine
type Surface = 'terminal' | 'desktop' | 'vscode' | 'mobile'

const wait = (ms: number) => new Promise<void>(r => (globalThis as unknown as { setTimeout: (f: () => void, n: number) => void }).setTimeout(r, ms))
const NOTE = 'tag: Heads up\nnote: The backup job was switched off for the test and is still off.'
let forks: string[] = []
let fills: string[] = []
let opened: string[] = []
let toasts: string[] = []
let stored = new Map<string, unknown>()
let surfaces: Surface[] = ['desktop']
let replies: ({ isAnswered: boolean; text?: string; reason?: string } | 'throw')[] = []
let forkDelay = 0
let draft = ''
let sessionId = 's1'
let clock: ReturnType<typeof mock.clock>

function engine(on: On, seed: Record<string, unknown> = {}) {
  forks = []
  fills = []
  opened = []
  toasts = []
  surfaces = ['desktop']
  replies = [{ isAnswered: true, text: NOTE }]
  forkDelay = 0
  draft = ''
  sessionId = 's1'
  stored = new Map(Object.entries(seed))
  mock.env(on, {})
  on('store.get', (_, e) => ({ value: stored.get((e as { key: string }).key) }) as never)
  on('store.set', (_, e) => {
    const { key, value } = e as { key: string; value: unknown }
    stored.set(key, value)
    return { value: undefined } as never
  })
  on('store.delete', () => ({ value: undefined }) as never)
  on('store.keys', () => ({ value: [...stored.keys()] }) as never)
  on('turn.complete', () => ({ text: '' }) as never)
  on('turn.start', (_, e) => ({ turnId: String((e as { turnId?: string }).turnId ?? 't') }) as never)
  on('theme.set', () => ({ value: { isDrawn: true, requestId: 'x' } }) as never)
  clock = mock.clock(on, { now: 1_000_000 })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('command.list', () => ({ value: [] }) as never)
  on('tool.list', () => ({ value: [] }) as never)
  on('config.list', () => ({ value: [] }))
  on('session.id', () => ({ value: sessionId }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: surfaces }) as never)
  on('agent.list', () => ({ value: [] }) as never)
  on('tool.call', () => ({ result: {} }) as never)
  on('model.fork', async (_, e) => {
    forks.push(String((e as { prompt: string }).prompt))
    expect(Object.keys(e)).not.toContain('effort')
    const reply = replies.shift() ?? { isAnswered: true, text: 'NONE' }
    if (forkDelay) await wait(forkDelay)
    if (reply === 'throw') throw new Error('boom')
    return { value: { usage: {}, ...reply } as never }
  })
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }) as never)
  on('prompt.fill', (_, e) => {
    fills.push((e as { text: string }).text)
    return { isFilled: true } as never
  })
  on('prompt.submit', (_, e) => ({ text: (e as { text: string }).text }) as never)
  on('ui.open', (_, e) => {
    opened.push(String((e as { id?: string }).id))
    return { value: { isPlaced: true } } as never
  })
  on('ui.toast', (_, e) => {
    toasts.push(String((e as { text?: string }).text))
    return { value: undefined } as never
  })
  on('ui.log', () => ({ value: undefined }) as never)
}

const start = ($: Test$) => $.session.start({ cwd: '/', surface: surfaces[0] ?? 'desktop', isInteractive: true } as never)
const begin = ($: Test$, turnId = 't1') => $.turn.start({ turnId, prompt: 'go' } as never)
const calls = async ($: Test$, n: number, more: Record<string, unknown> = {}) => {
  for (let i = 0; i < n; i++) await $.tool.call({ tool: 'Read', file_path: '/x', ...more } as never)
}
const settle = async () => {
  await clock.advance(2)
  await wait(30)
}
const longTurn = async ($: Test$) => {
  await begin($)
  await calls($, FIRST_CALLS - 1)
  await clock.advance(FIRST_MS)
  await calls($, 1)
  await settle()
}
const end = async ($: Test$) => {
  await $.turn.complete({ answer: 'Done.', reason: 'answer', turnId: 't1', durationMs: 5, isAborted: false } as never)
  await settle()
}
const band = ($: Test$, surface: Surface = 'desktop') =>
  $.ui.mount({ plugin: 'mels-better-claude', surface, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns: 100 }, viewport: { columns: 100, rows: 40, isFullscreen: true } } as never)
const has = async (ui: Awaited<ReturnType<typeof band>>) => (await ui.findAll({ type: 'Button' })).some(b => b.key === 'know-more')
const words = async (ui: Awaited<ReturnType<typeof band>>) => (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join('|')

test('a long desktop turn gets one look in the middle, and the note shows above the prompt', async ($, on) => {
  engine(on)
  await start($)
  await longTurn($)
  expect(forks).toHaveLength(1)
  const ui = await band($)
  expect(await has(ui)).toBe(true)
  expect(await words(ui)).toContain('still off')
  expect(await words(ui)).toContain('Heads up')
  // a note was shown: the turn's end asks no more, however long it went on
  await clock.advance(BETWEEN_MS)
  await calls($, MORE_CALLS)
  await end($)
  expect(forks).toHaveLength(1)
  expect(await has(await band($))).toBe(true)
})

test('nothing for a short turn, a quick one, or bookkeeping calls', async ($, on) => {
  engine(on)
  await start($)
  await begin($)
  await calls($, FIRST_CALLS)
  await settle()
  expect(forks).toHaveLength(0)
  await begin($, 't2')
  await clock.advance(FIRST_MS)
  await calls($, FIRST_CALLS - 1)
  await calls($, 5, { tool: 'ToolSearch', query: 'x' })
  await calls($, 5, { agentId: 'a1' })
  await end($)
  expect(forks).toHaveLength(0)
})

test('left to the built-in notes with a terminal attached, and nothing with no screen', async ($, on) => {
  engine(on)
  surfaces = ['terminal', 'desktop']
  await start($)
  await longTurn($)
  surfaces = []
  await longTurn($)
  expect(forks).toHaveLength(0)
})

test('a terminal never draws the note', async ($, on) => {
  engine(on)
  await start($)
  await longTurn($)
  expect(await has(await band($, 'terminal'))).toBe(false)
})

test('switched off: no look', async ($, on) => {
  engine(on, { shouldKnow: false })
  await start($)
  await longTurn($)
  expect(forks).toHaveLength(0)
})

test('NONE, a failure and a throw show nothing; a long rest of the turn gets one more look at its end', async ($, on) => {
  engine(on)
  replies = [{ isAnswered: true, text: 'NONE' }, { isAnswered: true, text: NOTE }]
  await start($)
  await longTurn($)
  expect(await has(await band($))).toBe(false)
  await clock.advance(BETWEEN_MS)
  await calls($, MORE_CALLS)
  await settle()
  expect(forks).toHaveLength(1)
  await end($)
  expect(forks).toHaveLength(2)
  expect(await has(await band($))).toBe(true)
  for (const bad of ['throw', { isAnswered: false, reason: 'api-error' }] as const) {
    replies = [bad]
    await clock.advance(BETWEEN_MS)
    await longTurn($)
    expect(await has(await band($))).toBe(false)
  }
})

test("the person's next turn takes the note away, and a look still out is dropped", async ($, on) => {
  engine(on)
  await start($)
  await longTurn($)
  expect(await has(await band($))).toBe(true)
  await begin($, 't2')
  expect(await has(await band($))).toBe(false)
  forkDelay = 80
  replies = [{ isAnswered: true, text: NOTE.replace('backup', 'mail') }]
  await clock.advance(BETWEEN_MS)
  await longTurn($)
  await begin($, 't3')
  await wait(120)
  expect(forks).toHaveLength(2)
  expect(await has(await band($))).toBe(false)
})

test('a background turn keeps the note', async ($, on) => {
  engine(on)
  await start($)
  await longTurn($)
  await $.prompt.submit({ text: 'agent done', origin: { kind: 'task-notification' } } as never)
  await begin($, 't2')
  expect(await has(await band($))).toBe(true)
})

test('Learn more opens the pane with an explanation; Ask in chat drafts, never sends', async ($, on) => {
  engine(on)
  replies.push({ isAnswered: true, text: '**Backups are off**\n\n- They were paused.\n- Turn them on.' })
  await start($)
  await longTurn($)
  const ui = await band($)
  await ui.press({ key: 'know-more' } as never)
  await settle()
  expect(opened).toEqual(['mels-better-claude-know'])
  expect(forks[1]).toContain('still off')
  expect(await has(await band($))).toBe(false)
  const pane = await $.ui.mount({ plugin: 'mels-better-claude', surface: 'desktop', component: 'Pane', requestId: 'mels-better-claude-know', props: { title: 'x', bodyColumns: 60, bodyRows: 30 } } as never)
  const md = await pane.findAll({ type: 'Markdown' })
  expect(String(md[0]?.props?.text)).toContain('- They were paused.\n- Turn them on.')
  await pane.press({ key: 'know-ask' } as never)
  await settle()
  expect(fills[0]).toContain('still off')
  draft = 'half a thought'
  await pane.press({ key: 'know-ask' } as never)
  await settle()
  expect(fills).toHaveLength(1)
  expect(toasts).toHaveLength(1)
})

test('what was shown and what the person knows goes with the next look', async ($, on) => {
  engine(on)
  await start($)
  await longTurn($)
  const ui = await band($)
  await ui.press({ key: 'know-known' } as never)
  await settle()
  expect(await has(await band($))).toBe(false)
  expect(asTopics(stored.get('knowSeen'))).toHaveLength(1)
  expect(asTopics(stored.get('knowKnown'))).toHaveLength(1)
  // the same note again is dropped even if the model repeats it
  replies = [{ isAnswered: true, text: NOTE }]
  await clock.advance(BETWEEN_MS)
  await longTurn($)
  expect(forks[1]).toContain('already know')
  expect(await has(await band($))).toBe(false)
})

test('the reply is read strictly', async () => {
  expect(parseNote('NONE')).toBe(null)
  expect(parseNote('tag: Heads up\nnote: none')).toBe(null)
  expect(parseNote('I think everything is fine.')).toBe(null)
  expect(parseNote(`tag: Heads up\nnote: ${'x'.repeat(400)}`)).toBe(null)
  expect(parseNote('**tag:** You should know\n**note:** The disk is\u200b full.')).toEqual({ tag: 'You should know', text: 'The disk is full.' })
  expect(cleanPage('a\u001b[31m\nb')).toBe('a\nb')
  for (const s of ['[see [1]](https://e.example/a)', '[x](https://e.example/a_(b))', '[x][y]\n[y]: https://e.example']) expect(cleanPage(s)).not.toMatch(/\](\(|\[|:)/)
})

test('the rules of a look', async () => {
  const w = { ...newWatch(0), calls: FIRST_CALLS }
  expect(isDue(w, FIRST_MS - 1, -Infinity, false)).toBe(false)
  expect(isDue(w, FIRST_MS, -Infinity, false)).toBe(true)
  expect(isDue(w, FIRST_MS, FIRST_MS - 10, false)).toBe(false)
  expect(surfacesAllow(['desktop'])).toBe(true)
  expect(surfacesAllow(['desktop', 'terminal'])).toBe(false)
  expect(surfacesAllow(['mobile'])).toBe(false)
  let t: string[] = []
  for (let i = 0; i < 40; i++) t = withTopic(t, `n${i}`)
  expect(t).toHaveLength(30)
  expect(lookPrompt([], [])).not.toContain('Already shown')
})
