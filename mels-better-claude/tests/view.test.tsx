import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { BACKDROP_NAMES, backdropNamed, backdropSvg } from '../hooks/backdrops'
import { DEFAULT_VIEW, PRESETS, answerSection, asView, foldable, hidesResult, hidesUse, presetOf } from '../hooks/view'

type Surface = 'terminal' | 'desktop'
let saved: Record<string, unknown> = {}
let configured: { key: string; value: unknown }[] = []

function engine(on: On, stored: Record<string, unknown> = {}, surfaces: string[] = ['terminal']) {
  saved = { ...stored }
  configured = []
  on('store.get', (_, e) => ({ value: saved[(e as { key: string }).key] }) as never)
  on('store.set', (_, e) => {
    saved[(e as { key: string }).key] = (e as { value: unknown }).value
    return { value: { isSet: true } } as never
  })
  mock.env(on, {})
  mock.clock(on, { now: 1_000_000 })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('tool.list', () => ({ value: [] as never }))
  on('config.list', () => ({
    value: [
      { key: 'theme', label: 'Theme', kind: 'choice', value: 'dark', options: ['auto', 'dark', 'light'], isLocked: false, provider: { kind: 'engine' } },
      { key: 'reduceMotion', label: 'Reduce motion', kind: 'boolean', value: false, isLocked: false, provider: { kind: 'engine' } },
      { key: 'recap', label: 'Session recap', kind: 'boolean', value: true, isLocked: true, provider: { kind: 'engine' } },
      { key: 'permissionMode', label: 'Default permission mode', kind: 'choice', value: 'auto', options: ['default', 'auto'], isLocked: false, provider: { kind: 'engine' } },
    ] as never,
  }))
  on('config.set', (_, e) => {
    configured.push({ key: e.key, value: e.value })
    return { value: e.value } as never
  })
  on('session.id', () => ({ value: 's1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: surfaces as never }))
  on('agent.list', () => ({ value: [] as never }))
  on('command.list', () => ({ value: [] as never }))
  on('prompt.compose', () => ({ sections: [{ id: 'lean_body', text: 'core', scope: 'shared' }] }) as never)
  on('ui.render', (_, e) => ({ type: 'Text', props: {}, children: [`core:${e.component}`] }) as never)
}
// what a person who chose Clean for the terminal and a picture has in the store
const CHOSEN = { terminal: PRESETS.clean, app: PRESETS.full, backdrop: 'dither-dunes-night' }
const start = ($: Engine, surface: Surface = 'terminal') => $.session.start({ cwd: '/', surface, isInteractive: true })
const draw = async ($: Engine, surface: Surface, component: string, props: Record<string, unknown>, requestId = 'r1') => {
  const ui = await $.ui.mount({ plugin: 'mels-better-claude', surface, component, requestId, props, viewport: { columns: 120, rows: 40, isFullscreen: true } } as never)
  const all = (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join('|')
  await ui.unmount()
  return all
}
const call = (over: Record<string, unknown> = {}) => ({ tool_use_id: 't', tool: 'Bash', input: {}, isRunning: false, isErrored: false, isInterrupted: false, isExpanded: false, ...over })
const pane = ($: Engine, surface: Surface) =>
  $.ui.mount({ plugin: 'mels-better-claude', surface, component: 'Pane', requestId: 'settings', props: { title: 'Progress', isFocused: true, bodyColumns: 100, placement: 'dock' }, viewport: { columns: 120, rows: 40, isFullscreen: true } } as never)

test('the pure rules', () => {
  const { clean, balanced, full } = PRESETS
  const row = { tool: 'Bash', isErrored: false }
  expect(hidesUse(clean, row)).toBe(true)
  expect(hidesUse(clean, { ...row, isExpanded: true })).toBe(false)
  expect(hidesUse(clean, { ...row, isInterrupted: true })).toBe(false)
  expect(hidesUse(clean, { ...row, tool: 'AskUserQuestion' })).toBe(false)
  expect(hidesUse(clean, { ...row, isErrored: true })).toBe(true)
  expect(hidesUse({ ...clean, failed: true }, { ...row, isErrored: true })).toBe(false)
  expect(hidesUse(balanced, row)).toBe(false)
  expect(hidesResult(balanced, row)).toBe(true)
  expect(hidesResult(balanced, { ...row, isErrored: true })).toBe(false)
  expect(hidesResult(full, row)).toBe(false)
  expect(presetOf(clean)).toBe('clean')
  expect(presetOf({ ...clean, bars: false })).toBe(null)
  expect(asView({ terminal: { tools: 'odd', bars: false, time: 'x' }, app: 3, backdrop: 'odd' })).toEqual({ terminal: { ...full, bars: false }, app: full, backdrop: 'off' })
  expect(asView(undefined)).toEqual(DEFAULT_VIEW)
  expect(answerSection(full, false)).toBe(null)
})

test('notes fold only when the turn has an answer, and never the answer', () => {
  const drawn = new Map([['a', 'Looking.'], ['b', 'The result is 4.'], ['c', 'Done.']])
  expect(foldable(drawn, new Set(['Looking.']), 'The result is 4.')).toEqual(['a'])
  expect(foldable(drawn, new Set(['Looking.']), '')).toEqual([])
  expect(foldable(drawn, new Set(['Done.']), 'All set. Done.')).toEqual([])
})

test('a new install hides nothing and sets no picture', async ($, on) => {
  engine(on)
  let themes = 0
  on('theme.set', () => (themes++, { value: { isDrawn: true, requestId: 'x' } }) as never)
  await start($)
  expect(await draw($, 'terminal', 'ToolUse', call())).toContain('core:ToolUse')
  expect(await draw($, 'terminal', 'ToolUse', call({ isErrored: true }))).toContain('core:ToolUse')
  expect(themes).toBe(0)
})

test('a group with a failed call shows while Failed calls is on', async ($, on) => {
  engine(on, { view: { ...CHOSEN, terminal: { ...PRESETS.clean, failed: true } } })
  await start($)
  const group = (isErrored: boolean) => draw($, 'terminal', 'ToolGroup', { calls: [{ ...call({ isErrored }) }], isActive: false, isExpanded: false })
  expect(await group(true)).toContain('core:ToolGroup')
  expect(await group(false)).toBe('')
  expect(await draw($, 'terminal', 'ToolGroup', { calls: [{ ...call({ isInterrupted: true }) }], isActive: false, isExpanded: false })).toContain('core:ToolGroup')
})

test('Clean hides calls in the terminal, the desktop shows them', async ($, on) => {
  engine(on, { view: CHOSEN })
  await start($)
  expect(await draw($, 'terminal', 'ToolUse', call())).toBe('')
  expect(await draw($, 'terminal', 'ToolUse', call({ isExpanded: true }))).toContain('core:ToolUse')
  expect(await draw($, 'terminal', 'ToolUse', call({ tool: 'AskUserQuestion' }))).toContain('core:ToolUse')
  expect(await draw($, 'terminal', 'ToolGroup', { calls: [], isActive: false, isExpanded: false })).toBe('')
  expect(await draw($, 'terminal', 'TurnDuration', { word: 'Baked', durationMs: 3000 })).toBe('')
  expect(await draw($, 'desktop', 'ToolUse', call())).toContain('core:ToolUse')
})

test('the terminal gets the answer-length section, the desktop none', async ($, on) => {
  engine(on, { view: CHOSEN })
  await start($)
  const compose = async (surfaces: string[], traits: string[] = []) => (await $.prompt.compose({ model: 'm', promptModel: 'm', tools: [], outputStyle: null, surfaces, traits } as never)).sections.map(s => s.id)
  expect(await compose(['terminal', 'mobile'])).toEqual(['lean_body', 'mels-better-claude:answer-length'])
  expect(await compose(['desktop'])).toEqual(['lean_body'])
  expect(await compose([])).toEqual(['lean_body'])
  expect(await compose(['terminal'], ['teammate'])).toEqual(['lean_body'])
})

for (const surface of ['terminal', 'desktop'] as Surface[]) {
  test(`${surface}: the window's tabs change one profile and keep it`, async ($, on) => {
    engine(on, { view: CHOSEN })
    await start($, surface)
    const ui = await pane($, surface)
    await ui.press({ key: 'tab-terminal' })
    await ui.press({ key: 'terminal-tools-compact' })
    await ui.press({ key: 'terminal-time' })
    expect(saved.view).toEqual({ terminal: { ...PRESETS.clean, tools: 'compact', time: true }, app: PRESETS.full, backdrop: 'dither-dunes-night' })
    await ui.press({ key: 'terminal-preset-clean' })
    expect(saved.view).toEqual(CHOSEN)
    await ui.press({ key: 'tab-app' })
    await ui.press({ key: 'app-preset-balanced' })
    expect(saved.view).toEqual({ terminal: PRESETS.clean, app: PRESETS.balanced, backdrop: 'dither-dunes-night' })
    expect((await ui.findAll({ type: 'Button' })).map(b => String(b.key))).not.toContain('app-welcome')
    await ui.unmount()
  })
}

test('the Claude Code tab offers display settings alone, never a locked or a permission row', async ($, on) => {
  engine(on, { view: CHOSEN })
  await start($)
  const ui = await pane($, 'terminal')
  await ui.press({ key: 'tab-claude' })
  const keys = (await ui.findAll({ type: 'Button' })).map(b => String(b.key)).filter(k => k.startsWith('claude-'))
  expect(keys).toEqual(['claude-theme-next', 'claude-reduceMotion'])
  await ui.press({ key: 'claude-theme-next' })
  await ui.press({ key: 'claude-reduceMotion' })
  expect(configured).toEqual([{ key: 'theme', value: 'light' }, { key: 'reduceMotion', value: true }])
  await ui.unmount()
})

test('/progress-settings <tab> opens that tab', async ($, on) => {
  engine(on)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  await start($)
  await $.command.run({ command: 'progress-settings', args: 'desktop' } as never)
  const ui = await pane($, 'terminal')
  expect((await ui.findAll({ type: 'Button' })).map(b => String(b.key))).toContain('app-preset-full')
  await ui.unmount()
})

test('a store that kept the old Dunes default keeps its picture; an odd one shows none', () => {
  expect(asView({ backdrop: 'dunes' }).backdrop).toBe('dither-dunes-night')
  expect(asView({ backdrop: 'night-dunes' }).backdrop).toBe('dither-dunes-night')
  expect(asView({ backdrop: 'constructor' }).backdrop).toBe('off')
})

test('every backdrop is still, fits the desktop, and holds nothing the engine refuses', () => {
  expect(BACKDROP_NAMES).toHaveLength(39)
  for (const name of BACKDROP_NAMES) {
    const svg = backdropSvg(name)
    expect(svg).not.toMatch(/animation|@keyframes|transition|<animate|<image|data:|@import/)
    // the desktop writes a still scene out again and drops one past 131072 characters; a browser's own writing of each of
    // these was measured under 125000
    expect(svg.length).toBeLessThan(118_000)
  }
})

test('the backdrop is set at session start, drawn on the desktop, and chosen from the list', async ($, on) => {
  engine(on, { view: CHOSEN })
  const themes: unknown[] = []
  on('theme.set', (_, e) => {
    themes.push(e)
    return { value: { isDrawn: true, requestId: 'x' } } as never
  })
  on('theme.clear', () => {
    themes.push('clear')
    return { value: { isDrawn: false, reason: '' } } as never
  })
  await start($, 'desktop')
  expect(themes.length).toBe(1)
  expect(JSON.stringify(themes[0])).toContain('dither-dunes-night')
  // the engine holds a Backdrop's answer to its own rules, so each picture is mounted
  for (const name of BACKDROP_NAMES) {
    const drawn = await $.ui.mount({ plugin: 'mels-better-claude', surface: 'desktop', component: 'Backdrop', requestId: `b-${name}`, props: { scene: name, plugin: 'mels-better-claude', glass: false } } as never)
    expect((await drawn.findAll({ type: 'Svg' })).map(x => String(x.props.alt))).toEqual([backdropNamed(name)?.about])
    await drawn.unmount()
  }
  const ui = await pane($, 'desktop')
  await ui.press({ key: 'tab-app' })
  await ui.press({ key: 'app-backdrop-open' })
  await ui.press({ key: 'backdrop-koi-pond-use' })
  expect((saved.view as { backdrop: string }).backdrop).toBe('koi-pond')
  expect(JSON.stringify(themes.at(-1))).toContain('"overrideColorScheme":"light"')
  await ui.press({ key: 'backdrop-aurora-use' })
  expect(JSON.stringify(themes.at(-1))).toContain('"overrideColorScheme":"dark"')
  expect((await ui.findAll({ type: 'Button' })).filter(b => String(b.props.label).includes('In use')).map(b => String(b.key))).toEqual(['backdrop-aurora-use'])
  await ui.press({ key: 'backdrop-off-use' })
  expect((saved.view as { backdrop: string }).backdrop).toBe('off')
  expect(themes.at(-1)).toBe('clear')
  await ui.unmount()
})

test('a session with the backdrop off sets and clears no theme', async ($, on) => {
  engine(on, { view: { backdrop: 'off' } })
  let count = 0
  on('theme.set', () => (count++, { value: { isDrawn: true, requestId: 'x' } }) as never)
  on('theme.clear', () => (count++, { value: { isDrawn: false, reason: '' } }) as never)
  await start($, 'desktop')
  expect(count).toBe(0)
})

test('a narrow terminal pane shortens the tabs and never cuts a title', async ($, on) => {
  engine(on)
  await start($)
  const mount = (bodyColumns: number) =>
    $.ui.mount({ plugin: 'mels-better-claude', surface: 'terminal', component: 'Pane', requestId: 'settings', props: { title: 'Progress', isFocused: true, bodyColumns, placement: 'dock' }, viewport: { columns: 120, rows: 40, isFullscreen: true } } as never)
  const labels = async (ui: Awaited<ReturnType<typeof mount>>) => (await ui.findAll({ type: 'Button' })).filter(b => String(b.key).startsWith('tab-')).map(b => String(b.props.label))
  const wide = await mount(66)
  expect(await labels(wide)).toEqual(['Progress', 'Models', 'Terminal', 'Desktop', 'Claude Code'])
  await wide.unmount()
  const narrow = await mount(39)
  expect(await labels(narrow)).toEqual(['Bars', 'AI', 'CLI', 'App', 'Claude'])
  await narrow.unmount()
})
