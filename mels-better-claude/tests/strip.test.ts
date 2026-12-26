import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

// What the engine answers beneath the mod, so a session can start: every call the mod makes on `$` at session.start
// is answered `{ value }`, an event by its own result.
const ROOT = '/mods/mels-better-claude'
function engine(on: On, now = 1_000_000) {
  mock.env(on, {})
  mock.store(on)
  const clock = mock.clock(on, { now })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('config.list', () => ({ value: [] }))
  // a marketplace install, so a build that still checks for updates would reach for the network
  on('fs.read', (_, e) => ({
    value: String((e as { path: string }).path).endsWith('installed_plugins.json')
      ? JSON.stringify({ plugins: { 'mels-better-claude@m': [{ installPath: ROOT }] } })
      : '{"version":"2.0.0"}',
  }))
  on('session.id', () => ({ value: 's1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return clock
}

test('no network on session start', { timeoutMs: 60_000 }, async ($, on) => {
  const clock = engine(on)
  const calls: unknown[] = []
  on('http.fetch', (_, e) => {
    calls.push(e)
    return { value: { ok: false, status: 500, text: '', headers: {} } } as never
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  // seven hours, in half hours: the mod's one-second timer lets an advance run only so many waits
  for (let i = 0; i < 14; i++) await clock.advance(30 * 60 * 1000)
  expect(calls.length).toBe(0)
})

test('no system prompt section', async ($, on) => {
  engine(on)
  on('prompt.compose', () => ({ sections: [] }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const composed = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['desktop'], tools: [], outputStyle: null, traits: [] })
  const ids = composed.sections.map((s: { id: string }) => s.id)
  expect(ids.filter((id: string) => id.startsWith('plan-progress') || id.startsWith('mels-better-claude'))).toEqual([])
})

test('edits are never denied', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {} }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (let i = 0; i < 5; i++) {
    const r = await $.tool.call({ tool: 'Edit', file_path: '/x', old_string: 'a', new_string: 'b' })
    expect((r as { deny?: unknown }).deny).toBeUndefined()
    expect((r as { context?: unknown }).context).toBeUndefined()
  }
})
