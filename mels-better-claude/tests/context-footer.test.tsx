import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { cacheFigure } from '../hooks/cache-figure'

type Test$ = Engine
type Surface = 'terminal' | 'desktop' | 'vscode' | 'mobile'
type Row = Record<string, unknown>

const PANE = 'mels-better-claude-context'
let opened: { id: string; title?: string }[] = []
let logs: string[] = []
let usage: { tokens?: number; window: number; percent?: number } = { window: 200000 }
let usageCalls: unknown[] = []
let limit: number | undefined
let promptCache: unknown
let clock: ReturnType<typeof mock.clock>
let configRows: Row[] = []

function engine(on: On) {
  opened = []
  logs = []
  usageCalls = []
  limit = undefined
  promptCache = undefined
  configRows = []
  usage = { window: 200000 }
  mock.env(on, {})
  mock.store(on)
  clock = mock.clock(on, { now: 1_000_000 })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('tool.list', () => ({ value: [{ name: 'Read' }] as never }))
  on('config.list', () => ({ value: configRows as never }))
  on('session.id', () => ({ value: 's1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('agent.list', () => ({ value: [] as never }))
  on('session.usage', (_, e) => {
    usageCalls.push(e)
    const isFull = JSON.stringify(e).includes('breakdown')
    return { value: { context: isFull && limit !== undefined ? { ...usage, breakdown: { rawMaxTokens: limit } } : usage, promptCache } } as never
  })
  on('session.measure', () => ({ changed: [] }) as never)
  on('ui.open', (_, e) => {
    opened.push({ id: e.id, title: e.title })
    return { value: { isPlaced: true } } as never
  })
  on('ui.log', (_, e) => {
    logs.push(String((e as { message?: string }).message ?? JSON.stringify(e)))
    return { value: undefined } as never
  })
}
const start = ($: Test$, surface: Surface = 'desktop') => $.session.start({ cwd: '/', surface, isInteractive: true })
const measure = ($: Test$, context: { tokens?: number; window: number; percent?: number }) =>
  $.session.measure({ context, rateLimits: [] } as never)
const footer = ($: Test$, surface: Surface, isFullscreen = true) =>
  $.ui.mount({ plugin: 'mels-better-claude', surface, component: 'SessionMode', props: { modes: [] }, viewport: { columns: 120, rows: 40, isFullscreen } } as never)
async function texts(ui: Awaited<ReturnType<typeof footer>>) {
  const text = (await ui.findAll({ type: 'Text' })).map(t => String(t.text ?? ''))
  const labels = (await ui.findAll({ type: 'Button' })).map(b => String(b.props?.label ?? ''))
  return [...text, ...labels]
}
// the Buttons a footer draws, by key and label
async function buttons(ui: Awaited<ReturnType<typeof footer>>) {
  return (await ui.findAll({ type: 'Button' })).map(b => String(b.key ?? b.props?.label ?? ''))
}
const widths = async (ui: Awaited<ReturnType<typeof footer>>) =>
  (await ui.findAll({ type: 'Svg' })).map(s => [s.props.width, s.props.height])
const chip = async (ui: Awaited<ReturnType<typeof footer>>) => (await ui.findAll({ type: 'Button' })).find(b => b.key === 'context-figure')

test('the desktop footer draws one chip: tokens against the window', async ($, on) => {
  engine(on)
  await start($)
  await measure($, { tokens: 100000, window: 200000, percent: 50 })
  const ui = await footer($, 'desktop')
  expect((await chip(ui))?.props?.label).toBe('100k / 200k')
  expect(await buttons(ui)).toEqual(['context-figure', 'settings'])
  // the speed label and the gear are still there: the tree was accepted
  expect((await texts(ui)).join('|')).toContain('tok/s')
  expect(logs.filter(l => /skipped|refused|declined/i.test(l))).toEqual([])
})

// the desktop draws this row as text and chips: a picture is dropped, and a blank Button shows as an empty grey chip
test('the desktop footer holds no picture and no blank button', async ($, on) => {
  engine(on)
  await start($)
  for (const context of [{ tokens: 142000, window: 200000, percent: 71 }, { tokens: 142000, window: 0 }, { window: 200000 }]) {
    await measure($, context)
    const ui = await footer($, 'desktop')
    expect(await widths(ui)).toEqual([])
    for (const b of await ui.findAll({ type: 'Button' })) expect(String(b.props?.label ?? '').trim()).not.toBe('')
    await ui.unmount()
  }
})

test('the mark and the dimming follow the threshold', async ($, on) => {
  engine(on)
  await start($)
  const at = async (percent: number) => {
    await measure($, { tokens: percent * 2000, window: 200000, percent })
    const c = await chip(await footer($, 'desktop'))
    return [c?.props?.label, c?.props?.dimColor === true]
  }
  expect(await at(69)).toEqual(['138k / 200k', true])
  expect(await at(70)).toEqual(['▲ 140k / 200k', false])
  expect(await at(89)).toEqual(['▲ 178k / 200k', false])
  expect(await at(90)).toEqual(['⚠\uFE0E 180k / 200k', false])
})

for (const [surface, isFullscreen] of [['terminal', true], ['terminal', false], ['vscode', true], ['mobile', true]] as const) {
  test(`${surface} (fullscreen ${isFullscreen}) draws nothing new`, async ($, on) => {
    engine(on)
    await start($, surface)
    await measure($, { tokens: 142000, window: 200000, percent: 71 })
    const ui = await footer($, surface, isFullscreen)
    expect((await texts(ui)).join('|')).not.toContain('%')
    expect((await texts(ui)).join('|')).not.toContain('142k')
    expect(await widths(ui)).toEqual([])
    expect((await buttons(ui)).join('|')).not.toMatch(/context/i)
  })
}

test('contextShown off: the desktop footer draws no figure', async ($, on) => {
  engine(on)
  await start($)
  await measure($, { tokens: 142000, window: 200000, percent: 71 })
  const settings = await $.ui.mount({ plugin: 'mels-better-claude', surface: 'desktop', component: 'Pane', requestId: 'settings', props: { title: 'Progress', isFocused: true, bodyColumns: 63, placement: 'dock' }, viewport: { columns: 120, rows: 40, isFullscreen: true } } as never)
  await settings.press({ key: 'context' })
  await settings.unmount()
  const ui = await footer($, 'desktop')
  expect((await texts(ui)).join('|')).not.toContain('142k')
  expect(await widths(ui)).toEqual([])
  expect((await texts(ui)).join('|')).toContain('tok/s')
  // and back on
  const again = await $.ui.mount({ plugin: 'mels-better-claude', surface: 'desktop', component: 'Pane', requestId: 'settings', props: { title: 'Progress', isFocused: true, bodyColumns: 63, placement: 'dock' }, viewport: { columns: 120, rows: 40, isFullscreen: true } } as never)
  await again.press({ key: 'context' })
  await again.unmount()
  expect((await texts(await footer($, 'desktop'))).join('|')).toContain('142k')
})

test('the settings window has a Context bar row, on by default', async ($, on) => {
  engine(on)
  await start($)
  const settings = await $.ui.mount({ plugin: 'mels-better-claude', surface: 'desktop', component: 'Pane', requestId: 'settings', props: { title: 'Progress', isFocused: true, bodyColumns: 63, placement: 'dock' }, viewport: { columns: 120, rows: 40, isFullscreen: true } } as never)
  const all = (await settings.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join('|')
  expect(all).toContain('Context bar')
  expect(all).toContain('Show how full the context window is in the footer')
  const svg = (await settings.findAll({ type: 'Svg' })).map(s => String(s.props.alt))
  expect(svg.some(a => /Context bar: On/.test(a))).toBe(true)
  await settings.unmount()
})

test('window unknown: tokens only', async ($, on) => {
  engine(on)
  await start($)
  await measure($, { tokens: 142000, window: 0 })
  const ui = await footer($, 'desktop')
  expect(await widths(ui)).toEqual([])
  expect((await texts(ui)).join('|')).toContain('142k')
  expect((await texts(ui)).join('|')).not.toContain('%')
})

test('nothing read yet: no figure, no crash', async ($, on) => {
  engine(on)
  await start($)
  const ui = await footer($, 'desktop')
  expect((await texts(ui)).join('|')).toContain('tok/s')
  expect((await texts(ui)).join('|')).not.toContain('%')
})

test('session start reads the plain usage, without a breakdown', async ($, on) => {
  engine(on)
  usage = { tokens: 100000, window: 200000, percent: 50 }
  await start($)
  const ui = await footer($, 'desktop')
  expect((await texts(ui)).join('|')).toContain('100k')
  expect(usageCalls.length).toBeGreaterThan(0)
  for (const c of usageCalls) expect(JSON.stringify(c)).not.toContain('breakdown')
})

test('pressing the figure opens the context pane', async ($, on) => {
  engine(on)
  await start($)
  await measure($, { tokens: 142000, window: 200000, percent: 71 })
  const ui = await footer($, 'desktop')
  await ui.press({ key: 'context-figure' })
  expect(opened.at(-1)).toEqual({ id: PANE, title: 'Context' })
})

test('the terminal settings window has no Context bar row; the desktop one has', async ($, on) => {
  engine(on)
  await start($)
  const mount = (surface: Surface) =>
    $.ui.mount({ plugin: 'mels-better-claude', surface, component: 'Pane', requestId: 'settings', props: { title: 'Progress', isFocused: true, bodyColumns: 63, placement: 'dock' }, viewport: { columns: 120, rows: 40, isFullscreen: true } } as never)
  const term = await mount('terminal')
  expect((await term.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join('|')).not.toContain('Context bar')
  expect((await term.findAll({ type: 'Button' })).map(b => String(b.key))).not.toContain('context')
  await term.unmount()
  const desk = await mount('desktop')
  expect((await desk.findAll({ type: 'Text' })).map(t => String(t.text ?? '')).join('|')).toContain('Context bar')
  await desk.unmount()
})

test('the figure is measured against the auto-compact window, and follows a change of it', async ($, on) => {
  engine(on)
  usage = { tokens: 424000, window: 1_000_000, percent: 42 }
  limit = 600_000
  await start($)
  // the first draw asks for the limit; the tick reads it
  const first = await footer($, 'desktop')
  await first.unmount()
  await clock.advance(1100)
  let ui = await footer($, 'desktop')
  expect((await chip(ui))?.props?.label).toBe('▲ 424k / 600k')
  await ui.unmount()
  limit = 848_000
  // between turns it is looked at once a minute
  await clock.advance(91_000)
  ui = await footer($, 'desktop')
  expect((await chip(ui))?.props?.label).toBe('424k / 848k')
  const asked = usageCalls.filter(c => JSON.stringify(c).includes('breakdown'))
  expect(asked.length).toBeLessThan(4)
  expect(JSON.stringify(asked)).not.toContain('full')
})

test('a terminal session never asks for the breakdown', async ($, on) => {
  engine(on)
  limit = 600_000
  await start($, 'terminal')
  await footer($, 'terminal')
  await clock.advance(40_000)
  for (const c of usageCalls) expect(JSON.stringify(c)).not.toContain('breakdown')
})

const cached = (minutes: number | null, ttl: '5m' | '1h' = '1h') => ({ isWarm: minutes !== null, ttl, ...(minutes === null ? {} : { expiresAt: 1_000_000 + minutes * 60_000 }) })

test('the prompt cache figure is worded and coloured as the status line', () => {
  const at = (minutes: number | null, ttl: '5m' | '1h' = '1h') => cacheFigure(cached(minutes, ttl), 1_000_000)
  expect(cacheFigure(undefined, 1_000_000)).toBe(null)
  expect(at(47.9)).toEqual({ text: '● 47m', color: 'success' })
  expect(at(10)).toEqual({ text: '● 10m', color: 'warning' })
  expect(at(1.5)).toEqual({ text: '● 1m', color: 'error' })
  expect(at(0.7)).toEqual({ text: '● 50s', color: 'error' })
  expect(at(4, '5m')).toEqual({ text: '● 4m', color: 'success' })
  expect(at(2, '5m')).toEqual({ text: '● 2m', color: 'error' })
  expect(at(0)).toEqual({ text: '○ cold' })
  expect(at(null)).toEqual({ text: '○ cold' })
})

test('the desktop footer shows the prompt cache and counts it down; the terminal does not; its switch hides it', async ($, on) => {
  engine(on)
  await start($)
  const shown = async (surface: Surface) => {
    const ui = await footer($, surface)
    const hit = (await ui.findAll({ type: 'Text' })).find(t => /^[●○]/.test(String(t.text ?? '')))
    await ui.unmount()
    return hit ? `${String(hit.text)}|${String(hit.props.color ?? 'dim')}` : null
  }
  expect(await shown('desktop')).toBe(null)
  const measured = async (minutes: number) => {
    promptCache = cached(minutes)
    await $.session.measure({ context: { window: 200000 }, rateLimits: [], promptCache } as never)
  }
  await measured(10.2)
  expect(await shown('desktop')).toBe('● 10m|success')
  expect(await shown('terminal')).toBe(null)
  await clock.advance(15_000)
  expect(await shown('desktop')).toBe('● 9m|warning')
  // a request starts it again; then it runs out with nothing measured
  await measured(0.5)
  expect(await shown('desktop')).toBe('● 20s|error')
  await clock.advance(16_000)
  expect(await shown('desktop')).toBe('○ cold|dim')
  const pane = await $.ui.mount({ plugin: 'mels-better-claude', surface: 'desktop', component: 'Pane', requestId: 'settings', props: { title: 'Settings' }, viewport: { columns: 100, rows: 40 } } as never)
  await pane.press({ key: 'flag-cache' })
  await pane.unmount()
  expect(await shown('desktop')).toBe(null)
})
