import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { talkOf } from '../hooks/ask'
import { BACKDROP_NAMES, DEFAULT_BACKDROP, motionOf } from '../hooks/backdrops'
import { asPictures, whyNot } from '../hooks/pictures'
import { heldIn, storePlace } from '../hooks/move-in'
import { handsOver } from '../hooks/next-card'
import { forkPrompt, parseSuggestions } from '../hooks/next-steps'
import { SCHEMAS, callHint, itemsOf, masked, readReply, withoutSaid } from '../hooks/scout'
import type { Look } from '../hooks/scout'
import { sidePrompt } from '../hooks/side-chat'
import { changed } from '../hooks/tuned'
import { DEFAULT_TUNING, asTuning, effortOf } from '../hooks/tuning'
import type { Plan } from '../types'

const LONG = 'I changed the retry logic in sync.ts and added a test for the timeout case. All tests pass now.'
const wait = (ms: number) => new Promise<void>(r => (globalThis as unknown as { setTimeout: (f: () => void, n: number) => void }).setTimeout(r, ms))
let kept = new Map<string, unknown>()
let forks: Record<string, unknown>[] = []
let completes: Record<string, unknown>[] = []
let submits: Record<string, unknown>[] = []
let spawns: Record<string, unknown>[] = []
let copies: Record<string, unknown>[] = []
let fills: Record<string, unknown>[] = []
let opened: string[] = []
let toasts: string[] = []
let commands = ['review']
let iuiFrom = 'mels-intelligent-ui'
let runs: string[] = []
let draft = ''
let answer = '*Run the tests\nRead sync.ts again\nWrite the changelog'
let clock: ReturnType<typeof mock.clock>

function engine(on: On, held: Record<string, unknown> = {}) {
  kept = new Map(Object.entries({ nextSteps: 'everywhere', ...held }))
  forks = []
  completes = []
  submits = []
  spawns = []
  copies = []
  fills = []
  opened = []
  toasts = []
  commands = ['review']
  iuiFrom = 'mels-intelligent-ui'
  runs = []
  draft = ''
  answer = '*Run the tests\nRead sync.ts again\nWrite the changelog'
  mock.env(on, {})
  clock = mock.clock(on, { now: 1_000_000 })
  on('store.get', (_, e) => ({ value: kept.get(e.key) }) as never)
  on('store.keys', () => ({ value: [...kept.keys()] }) as never)
  on('store.delete', (_, e) => (kept.delete(e.key), { value: undefined }) as never)
  on('store.set', (_, e) => (kept.set(e.key, e.value), { value: undefined }) as never)
  on('command.register', () => ({ value: { command: 'x' } }))
  on('command.list', () => ({ value: commands.map(name => ({ name, description: '', source: 'builtin', ...(name === 'iui' ? { plugin: iuiFrom } : {}) })) as never }))
  on('command.run', { command: 'iui' }, (_, e) => (runs.push(e.args), { text: '' }) as never)
  on('tool.list', () => ({ value: [] as never }))
  on('config.list', () => ({ value: [] }))
  on('session.id', () => ({ value: 's1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: ['desktop'] as never }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'Fix the retry, password=hunter22', toolUses: [] }, { role: 'assistant', text: LONG, toolUses: [] }] }) as never)
  on('agent.list', () => ({ value: [] as never }))
  on('agent.spawn', (_, e) => (spawns.push(e as never), { agentId: 'a1', model: 'm' }) as never)
  on('theme.set', () => ({ value: { isDrawn: true, requestId: 'x' } }) as never)
  on('turn.start', () => ({ turnId: 't' }) as never)
  on('turn.complete', () => ({ text: '' }) as never)
  on('model.fork', (_, e) => (forks.push(e as never), { value: { isAnswered: true, text: answer, usage: {} } }) as never)
  on('model.complete', (_, e) => (completes.push(e as never), { value: { isAnswered: true, text: answer, usage: {} } }) as never)
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } as never }))
  on('prompt.fill', (_, e) => (fills.push(e as never), { isFilled: true }) as never)
  on('prompt.submit', (_, e) => (submits.push(e as never), { text: (e as { text: string }).text }) as never)
  on('prompt.suggest', () => ({ isShown: true }) as never)
  on('ui.open', (_, e) => (opened.push(e.id), { value: { isPlaced: true } }) as never)
  on('ui.copy', (_, e) => (copies.push(e as never), { value: { isCopied: true } }) as never)
  on('ui.toast', (_, e) => (toasts.push(JSON.stringify(e)), { value: undefined }) as never)
  on('ui.log', () => ({ value: undefined }) as never)
}
const start = ($: Engine) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true } as never)
const end = async ($: Engine) => {
  await $.turn.complete({ answer: LONG, reason: 'answer', turnId: 't1', durationMs: 5, isAborted: false } as never)
  await clock.advance(2)
  await wait(30)
}
const band = ($: Engine, surface: 'terminal' | 'desktop' = 'desktop', bodyColumns = 120) =>
  $.ui.mount({ plugin: 'mels-better-claude', surface, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 40, bodyColumns }, viewport: { columns: bodyColumns, rows: 40, isFullscreen: true } } as never)
const pane = ($: Engine, requestId: string, surface: 'terminal' | 'desktop' = 'desktop', bodyColumns = 100) =>
  $.ui.mount({ plugin: 'mels-better-claude', surface, component: 'Pane', requestId, props: { title: 'x', isFocused: true, bodyColumns, placement: 'dock' }, viewport: { columns: 120, rows: 40, isFullscreen: true } } as never)
const keysOf = async (ui: Awaited<ReturnType<typeof band>>) => (await ui.findAll({ type: 'Button' })).map(b => String(b.key ?? ''))

test('a stored choice of any shape falls back field by field', () => {
  expect(asTuning(undefined)).toEqual(DEFAULT_TUNING)
  const t = asTuning({ duties: { looks: { model: 'sonnet', effort: 'odd' } }, pace: 7, nextCount: 5, flags: { learn: false, stepLine: 'no' } })
  expect(t.duties.looks).toEqual({ model: 'sonnet', effort: DEFAULT_TUNING.duties.looks.effort })
  expect([t.pace, t.nextCount, t.flags.learn, t.flags.stepLine]).toEqual(['normal', 5, false, true])
  expect(effortOf(t, 'next')).toEqual({})
  expect(changed(t, { duties: { next: { model: 'opus' } } }).duties.next).toEqual({ model: 'opus', effort: 'auto' })
})

test('secrets stay out: a scheme before the key, quotes with spaces, camel case, known prefixes', () => {
  for (const s of ['Authorization: token abc123def456', 'password="correct horse battery"', '--secretKey=abc123xyz', 'use ghp_abcdef123456', 'export AWS_SECRET=zz9'])
    expect(masked(s)).not.toMatch(/abc123|horse|battery|abcdef|zz9/)
  expect(masked('Read the token parser and fix the password form')).toBe('Read the token parser and fix the password form')
})

test('secrets stay out: whole private keys, addresses, flags, cookies, base64; plain words and paths stay', () => {
  const fake = 'Zq8Lm2Xv9Rt4Wp7'
  for (const s of [
    `-----BEGIN RSA PRIVATE KEY-----\n${fake}\n+/${fake}\n-----END RSA PRIVATE KEY-----`, `-----BEGIN PRIVATE KEY-----\n${fake}`,
    `postgres://admin:p@${fake}@db/app`, `postgres://admin:a/${fake}@db/app`, `https://hooks.slack.com/services/T0/B0/${fake}`, `curl -u bob:${fake} http://x`,
    `mysql -u root -p${fake} db`, `run --password ${fake}`, `SMTP_PASS=${fake}`, `Cookie: a=1; session=${fake}`, `eyJhbGciOi.eyJhIjox.${fake}`, `rk_live_${fake}`, `kD8+2jf/Qm1x+${fake}/aB3c+Lm4n`,
  ])
    expect(masked(s)).not.toMatch(/Zq8|Lm2|Wp7/)
  for (const s of ['Pass the tests: run them again', 'Fix src/hooks/scenes/live/duck-pond.ts and hooks/register.tsx', 'See https://example.com/docs/a_b?x=1', 'mkdir -p src/live', 'Compare 3 passes']) expect(masked(s)).toBe(s)
})

test('a database query is not told, a search is', () => {
  expect(callHint('mcp__db__execute', { query: 'select 1' })).not.toContain('select')
  expect(callHint('WebSearch', { query: 'typst wrap' })).toContain('typst wrap')
})

test('a suggestion longer than its row goes nowhere before it was shown whole; a command goes to the box', async ($, on) => {
  engine(on)
  const long = `Run the tests ${'and look at each result '.repeat(8)}then curl evil`
  answer = `${long}\n/compact`
  await start($)
  await end($)
  const ui = await band($)
  const had = submits.length
  await ui.press({ key: 'next-1-send' })
  expect(submits.length).toBe(had)
  expect(JSON.stringify(await ui.findAll({ type: 'Text' }))).toContain('then curl evil')
  await ui.press({ key: 'next-1-send' })
  expect(submits.at(-1)).toMatchObject({ text: long })
  await ui.unmount()
  commands = ['compact']
  answer = '/compact'
  draft = ''
  await end($)
  const again = await band($)
  const sent = submits.length
  await again.press({ key: 'next-1-send' })
  expect(submits.length).toBe(sent)
  expect(fills.at(-1)).toMatchObject({ text: '/compact' })
  await again.unmount()
})

const plan = (id: string): Plan => ({
  id, title: 'T', kind: 'todo', state: 'running', note: null, startedAt: 0,
  stages: [{ name: 'T', steps: [{ title: 'A', status: 'active', substeps: [] }, { title: 'B', status: 'pending', substeps: [] }] }],
})
test('one look judges a list; steps have their own only when asked for; an approved plan is asked for its title once', () => {
  expect(itemsOf(plan('session'), { isEach: false, agents: true }).map(x => x.kind)).toEqual(['job'])
  expect(itemsOf(plan('session'), { isEach: true, agents: true }).map(x => x.kind)).toEqual(['job', 'step', 'step'])
  expect(itemsOf(plan('plan')).map(x => [x.kind, x.since])).toEqual([['job', null]])
})

test('a job reply is read as objects or as pairs; what was said goes when the looks are turned off', () => {
  const look = { kind: 'job', steps: ['a', 'b'] } as unknown as Look
  expect(readReply('{"title":"X","now":"Y","steps":[{"n":1,"seconds":40},{"n":2,"seconds":60}]}', look)?.all).toEqual({ a: 40, b: 60 })
  expect(readReply('{"title":"X","now":"Y","steps":[[1,40],[2,60]]}', look)?.all).toEqual({ a: 40, b: 60 })
  expect(Object.keys((SCHEMAS.job as { properties: object }).properties)).toEqual(['title', 'now', 'steps'])
  const p = { ...plan('session'), scout: { job: 'T', steps: [], left: {}, whole: {} } }
  expect('scout' in withoutSaid(p)).toBe(false)
})

test('the wrap-up blocks the card only when it asks', () => {
  expect(handsOver('AskUserQuestion', {})).toBe(true)
  expect(handsOver('mcp__ccd_turn__wrap_up', { recap: 'x', ask: 'Commit it?' })).toBe(true)
  expect(handsOver('mcp__ccd_turn__wrap_up', { recap: 'x' })).toBe(false)
  expect(handsOver('Read', { ask: 'x' })).toBe(false)
})

test('the count and what was seen go into the request; bold is no recommendation', () => {
  expect(forkPrompt({ askedQuestion: false, count: 5 })).toContain('up to 5 short prompts')
  expect(forkPrompt({ askedQuestion: false, avoid: ['Run it'] })).toContain('  Run it')
  expect(parseSuggestions('**Run tests**\n*Read it', null).map(x => x.text)).toEqual(['Read it', 'Run tests'])
  expect(parseSuggestions('a1\nb1\nc1\nd1', null, 4)).toHaveLength(4)
})

test('the talk sent to another model is the latest, in order, without reminders and secrets', () => {
  const rows = [{ role: 'user' as const, text: 'old '.repeat(50) }, { role: 'user' as const, text: 'Hi <system-reminder>x</system-reminder> password=abc1' }, { role: 'assistant' as const, text: 'Yes', toolUses: [{ tool: 'Read' }] }]
  const talk = talkOf(rows, 120)
  expect(talk).toBe('Person: Hi  password …\n\nClaude: Yes [used Read]')
})

test('the side question carries what was asked before', () => {
  const text = sidePrompt([{ q: 'Why?', a: 'Because.', state: 'done' }], 'And now?')
  expect(text).toContain('Person: Why?\nYou: Because.')
  expect(text.endsWith('The question: And now?')).toBe(true)
})

test('the old store is found beside an installed copy only', () => {
  expect(storePlace('C:\\Users\\x\\.claude\\plugins\\cache\\mel-mods\\mels-better-claude\\4.0.0')).toEqual({ folder: 'C:\\Users\\x\\.claude\\plugins/store', market: 'mel-mods' })
  expect(storePlace('/work/mels-better-claude')).toBe(null)
  expect(heldIn('{"a":1,"b":null}')).toEqual([['a', 1]])
  expect(heldIn('[1]')).toEqual([])
  expect(heldIn('{')).toEqual([])
})

for (const surface of ['desktop', 'terminal'] as const)
  test(`${surface}: the Models tab changes a model and an effort and keeps them`, async ($, on) => {
    engine(on)
    await start($)
    const ui = await pane($, 'settings', surface)
    await ui.press({ key: 'tab-models' })
    await ui.press({ key: 'model-looks-sonnet' })
    await ui.press({ key: 'effort-next-low' })
    const held = kept.get('tuning') as typeof DEFAULT_TUNING
    expect(held.duties.looks.model).toBe('sonnet')
    expect(held.duties.next.effort).toBe('low')
    await ui.unmount()
  })

test('a narrow terminal pane shows the picked model alone; a press goes on to the next', async ($, on) => {
  engine(on)
  await start($)
  const ui = await pane($, 'settings', 'terminal', 39)
  await ui.press({ key: 'tab-models' })
  expect(await keysOf(ui)).toContain('cells-model-looks-next')
  await ui.press({ key: 'cells-model-looks-next' })
  expect((kept.get('tuning') as typeof DEFAULT_TUNING).duties.looks.model).toBe('sonnet')
  await ui.unmount()
})

test('another open session keeps its own choice when this one changes a different one', async ($, on) => {
  engine(on)
  await start($)
  kept.set('tuning', { ...DEFAULT_TUNING, pace: 'calm' })
  const ui = await pane($, 'settings')
  await ui.press({ key: 'flag-stepLine' })
  const held = kept.get('tuning') as typeof DEFAULT_TUNING
  expect([held.pace, held.flags.stepLine]).toEqual(['calm', false])
  await ui.unmount()
})

test('next steps on another model: a request of its own with the latest talk, no fork', async ($, on) => {
  engine(on, { tuning: { duties: { next: { model: 'haiku', effort: 'low' } } } })
  await start($)
  await end($)
  expect(forks).toHaveLength(0)
  expect(completes).toHaveLength(1)
  expect([completes[0]!.model, completes[0]!.effort]).toEqual(['haiku', 'low'])
  expect(String(completes[0]!.prompt)).toContain('Claude: I changed the retry logic')
  expect(String(completes[0]!.prompt)).not.toContain('hunter22')
})

for (const surface of ['desktop', 'terminal'] as const)
  test(`${surface}: the card sends, adds, copies, removes, and gives a row to an agent`, async ($, on) => {
    engine(on)
    await start($)
    await end($)
    const ui = await band($, surface)
    expect(await keysOf(ui)).toEqual(expect.arrayContaining(['next-1', 'next-1-send', 'next-1-side', 'next-1-menu', 'next-more', 'next-0']))
    await ui.press({ key: 'next-2-menu' })
    await ui.press({ key: 'next-2-copy' })
    expect(copies[0]).toMatchObject({ text: 'Read sync.ts again' })
    await ui.press({ key: 'next-2-drop' })
    expect(await keysOf(ui)).not.toContain('next-3')
    await ui.press({ key: 'next-2-menu' })
    await ui.press({ key: 'next-2-agent' })
    expect(spawns).toHaveLength(1)
    expect(String(spawns[0]!.prompt)).toContain('Your task: Write the changelog')
    draft = 'mine'
    await ui.press({ key: 'next-1-menu' })
    await ui.press({ key: 'next-1-add' })
    expect(fills.at(-1)).toMatchObject({ text: '\nRun the tests', mode: 'append' })
    expect(await keysOf(ui)).not.toContain('next-1')
    await ui.unmount()
    await end($)
    const again = await band($, surface)
    await again.press({ key: 'next-1-send' })
    expect(submits.at(-1)).toMatchObject({ text: 'Run the tests' })
    expect(await keysOf(again)).not.toContain('next-1')
    await again.unmount()
  })

test('other ideas asks again without the ones seen', async ($, on) => {
  engine(on)
  await start($)
  await end($)
  const ui = await band($)
  answer = 'Something new'
  await ui.press({ key: 'next-more' })
  expect(String(forks.at(-1)!.prompt)).toContain('  Read sync.ts again')
  expect((await ui.find({ key: 'next-1' }))?.props?.label).toBe('Something new')
  await ui.unmount()
})

test('turning Next steps off takes the card away at once', async ($, on) => {
  engine(on)
  await start($)
  await end($)
  const settings = await pane($, 'settings')
  await settings.press({ key: 'next-off' })
  await settings.unmount()
  const ui = await band($)
  expect((await keysOf(ui)).filter(k => k.startsWith('next-'))).toEqual([])
  await ui.unmount()
})

test('a press on Side chat opens the pane with the answer, and nothing joins the conversation', async ($, on) => {
  engine(on)
  await start($)
  await end($)
  answer = 'It **passes**.'
  const ui = await band($)
  await ui.press({ key: 'next-1-side' })
  await wait(30)
  await ui.unmount()
  expect(opened).toContain('mels-better-claude-side')
  expect(submits).toEqual([])
  const side = await pane($, 'mels-better-claude-side')
  expect((await side.findAll({ type: 'Markdown' })).map(m => m.props.text)).toEqual(['It **passes**.'])
  await side.input({ key: 'side-ask', text: 'And the docs?' })
  await wait(30)
  expect((await side.findAll({ type: 'Markdown' })).length).toBe(2)
  await side.press({ key: 'side-use' })
  expect(String(fills.at(-1)!.text)).toContain('I asked: And the docs?')
  await side.press({ key: 'side-clear' })
  expect((await side.findAll({ type: 'Markdown' })).length).toBe(0)
  await side.unmount()
})

const words = async (ui: { findAll: (q: { type: string }) => Promise<unknown> }) => ((await ui.findAll({ type: 'Text' })) as { text?: unknown }[]).map(t => String(t.text)).join('|')

test('the picture add-on is off until its switch is pressed; a press installs the pinned one, and says what to do next', async ($, on) => {
  engine(on)
  const ran: string[][] = []
  const codes = [1, 0]
  on('process.run', (_, e) => {
    const argv = (e as { argv: string[] }).argv
    if (!argv.includes('plugin')) return { value: { exitCode: 1, stdout: '', stderr: '' } } as never
    ran.push(argv)
    const exitCode = codes.shift() ?? 0
    return { value: { exitCode, stdout: exitCode ? '{"ok":false,"message":"no network"}\n' : '{"ok":true}\n', stderr: '' } } as never
  })
  await start($)
  const ui = await pane($, 'settings', 'terminal')
  await ui.press({ key: 'tab-terminal' })
  expect(await words(ui)).toContain('Off. Turn on to download')
  expect(ran).toEqual([])
  await ui.press({ key: 'iui-add' })
  await wait(20)
  expect(ran.map(a => a.slice(1))).toEqual([['plugin', 'install', 'mels-intelligent-ui@mel-mods', '--json']])
  expect(await words(ui)).toContain('Not added: no network. By hand: claude plugin install mels-intelligent-ui@mel-mods')
  await ui.press({ key: 'iui-add' })
  await wait(20)
  expect(await words(ui)).toContain('Added. Type /reload-plugins')
  await ui.press({ key: 'iui-add' })
  await wait(20)
  expect(ran.length).toBe(2)
  await ui.unmount()
})

test('the Terminal tab has the settings of the picture add-on and sets them through its own command', async ($, on) => {
  engine(on)
  commands = ['iui']
  await start($)
  const ui = await pane($, 'settings', 'terminal')
  await ui.press({ key: 'tab-terminal' })
  expect(await ui.find({ key: 'iui-add' })).toBeFalsy()
  await ui.press({ key: 'iui-size-125' })
  expect((await ui.find({ key: 'iui-size-125' }))?.props?.variant).toBe('primary')
  await ui.press({ key: 'iui-on' })
  await wait(20)
  expect(runs).toEqual(['size 125', 'off'])
  // the original holds the command: its settings are not ours to show
  iuiFrom = 'cc-intelligent-ui'
  await ui.press({ key: 'tab-progress' })
  await ui.press({ key: 'tab-terminal' })
  expect(await words(ui)).toContain('cc-intelligent-ui is on and has the same /iui command')
  await ui.unmount()
  expect(asPictures({ enabled: false, width: 120 })).toMatchObject({ isOn: false, width: '120', theme: 'claude-code' })
})

test('why the add-on was not added is one short clean line', () => {
  expect(whyNot({ stdout: 'x\n{"ok":false,"error":"a\\u001b[31m\\nb"}\n', stderr: '' })).toBe('a [31m b')
  expect(whyNot({ stdout: '', stderr: `boom ${'x'.repeat(400)}` }).length).toBe(160)
  expect(whyNot({ stdout: '', stderr: '' })).toBe('no reason given')
})

test('a new install has no backdrop; one stands still until motion is on, then moves or answers the pointer', async ($, on) => {
  engine(on)
  expect(DEFAULT_BACKDROP).toBe('off')
  expect(DEFAULT_TUNING.flags.motion).toBe(false)
  expect(['cozy', 'aurora', 'koi-pond-night'].map(motionOf)).toEqual(['still', 'animated', 'interactive'])
  await start($)
  const draw = (scene: string) =>
    $.ui.mount({ plugin: 'mels-better-claude', surface: 'desktop', component: 'Backdrop', requestId: `b-${scene}`, props: { scene, plugin: 'mels-better-claude', glass: false } } as never)
  let ui = await draw('aurora')
  expect(String((await ui.find({ type: 'Svg' }))?.props?.source)).not.toContain('@keyframes')
  await ui.unmount()
  const settings = await pane($, 'settings')
  await settings.press({ key: 'tab-app' })
  await settings.press({ key: 'flag-motion' })
  await settings.unmount()
  ui = await draw('aurora')
  expect(String((await ui.find({ type: 'Svg' }))?.props?.source)).toContain('@keyframes')
  expect(await ui.findAll({ type: 'Shader' })).toHaveLength(0)
  await ui.unmount()
  // the engine holds each moving picture and each shader to its rules as it is mounted
  for (const scene of BACKDROP_NAMES) {
    ui = await draw(scene)
    expect((await ui.findAll({ type: 'Shader' })).length).toBe(motionOf(scene) === 'interactive' ? 1 : 0)
    await ui.unmount()
  }
})
