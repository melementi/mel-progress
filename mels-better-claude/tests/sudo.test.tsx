import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { leftText, sudoFigure, sudoPlaces, timerEnd } from '../hooks/sudo'

const NOW = 1_000_000_000
let clock: ReturnType<typeof mock.clock>
let grant: number | null = null
let end: number | null = null
let runs: string[] = []

function engine(on: On, hasTool = true) {
  grant = null
  end = null
  runs = []
  mock.env(on, { HOME: '/home/x' })
  on('fs.read', (_, e) => {
    if (!hasTool || (e as { path: string }).path !== '/home/x/.claude/mels-better-claude.json') throw new Error('ENOENT')
    return { value: JSON.stringify({ sudo: { grant: '/etc/sudoers.d/temp', timer: 'temp-end.timer' } }) } as never
  })
  mock.store(on)
  clock = mock.clock(on, { now: NOW })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('tool.list', () => ({ value: [] as never }))
  on('config.list', () => ({ value: [] }))
  on('session.id', () => ({ value: 's1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: ['terminal'] as never }))
  on('agent.list', () => ({ value: [] as never }))
  on('command.list', () => ({ value: [] as never }))
  on('theme.set', () => ({ value: { isDrawn: false, reason: '' } }) as never)
  on('fs.exists', () => ({ value: false }) as never)
  on('fs.stat', () => {
    if (grant === null) throw new Error('ENOENT')
    return { value: { kind: 'file', size: 41, mtimeMs: grant, isLink: false, version: 1 } } as never
  })
  on('process.run', (_, e) => {
    const argv = (e as unknown as { argv: string[] }).argv
    if (argv[0] === 'systemctl') runs.push(argv.join(' '))
    return { value: { exitCode: 0, stdout: JSON.stringify(end === null ? [] : [{ unit: 'temp-end.timer', next: end * 1000 }]), stderr: '' } } as never
  })
}
type Slot = 'SessionMode' | 'PromptHint'
// the terminal's figure is in the footer row, the desktop's on the hint line under the message box
const footer = async ($: Engine, surface: 'terminal' | 'desktop', component: Slot = surface === 'desktop' ? 'PromptHint' : 'SessionMode') => {
  const props = component === 'SessionMode' ? { modes: [] } : { isDraft: false, isWorking: false, hint: '' }
  const ui = await $.ui.mount({ plugin: 'mels-better-claude', surface, component, props, viewport: { columns: 120, rows: 40, isFullscreen: true } } as never)
  const hit = (await ui.findAll({ type: 'Text' })).find(t => String(t.text ?? '').startsWith('sudo'))
  await ui.unmount()
  return hit ? `${String(hit.text)}|${String(hit.props.color ?? 'dim')}` : null
}

test('the words', () => {
  expect(leftText(84 * 60_000 + 30_000)).toBe('1h 24m')
  expect(leftText(24 * 60_000 + 59_000)).toBe('24m')
  expect(leftText(42_000)).toBe('42s')
  expect(leftText(-5)).toBe('0s')
  expect(timerEnd('[{"unit":"temp-end.timer","next":1797898497605364}]', 'temp-end.timer')).toBe(1797898497605.364)
  expect(timerEnd('[]', 'x')).toBe(null)
  expect(timerEnd('no', 'x')).toBe(null)
  expect(sudoFigure(null)).toBe(null)
  // a timer's name is an argument of a command: no option and no path gets there
  for (const timer of ['--help.timer', 'a b.timer', '../x.timer', 'x.service', 5]) expect(sudoPlaces(JSON.stringify({ sudo: { grant: '/x', timer } }))).toBe(null)
  for (const bad of ['', 'null', '[]', '{"sudo":5}']) expect(sudoPlaces(bad)).toBe(null)
})

test('off, granted with its countdown, granted again, revoked, on both surfaces; never runs sudo', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.advance(6000)
  expect(await footer($, 'terminal')).toBe('sudo off|dim')
  grant = NOW + 6000
  end = NOW + 6000 + 30 * 60_000
  await clock.advance(6000)
  expect(await footer($, 'terminal')).toBe('sudo 29m|warning')
  expect(await footer($, 'desktop')).toBe('sudo 29m|warning')
  // each surface has it in one place only
  expect(await footer($, 'desktop', 'SessionMode')).toBe(null)
  expect(await footer($, 'terminal', 'PromptHint')).toBe(null)
  await clock.advance(10 * 60_000)
  expect(await footer($, 'desktop')).toBe('sudo 19m|warning')
  grant += 1000
  end += 60 * 60_000
  await clock.advance(6000)
  expect(await footer($, 'desktop')).toBe('sudo 1h 19m|warning')
  grant = null
  await clock.advance(6000)
  expect(await footer($, 'desktop')).toBe('sudo off|dim')
  expect(runs.every(r => r.startsWith('systemctl list-timers'))).toBe(true)
})

test('a grant with no timer is red, once seen twice', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  grant = NOW
  await clock.advance(12_000)
  expect(await footer($, 'terminal')).toBe('sudo on, no timer|error')
})

test('a computer without the file shows nothing and runs nothing', async ($, on) => {
  engine(on, false)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  grant = NOW
  await clock.advance(12_000)
  expect(await footer($, 'terminal')).toBe(null)
  expect(runs).toEqual([])
})
