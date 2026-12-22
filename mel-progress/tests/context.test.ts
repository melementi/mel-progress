import type { AgentInfo } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { formatTokens } from '../hooks/rows'
import { ctxAgentRows, ctxFigure, ctxLevel, ctxMainLine } from '../hooks/context'

test('ctxLevel thresholds: normal < 70, amber 70-89, red >= 90', () => {
  expect(ctxLevel(0)).toBe('normal')
  expect(ctxLevel(69)).toBe('normal')
  expect(ctxLevel(70)).toBe('amber')
  expect(ctxLevel(89)).toBe('amber')
  expect(ctxLevel(90)).toBe('red')
  expect(ctxLevel(100)).toBe('red')
})

test('formatTokens: as is, whole k, one-decimal M', () => {
  expect(formatTokens(950)).toBe('950')
  expect(formatTokens(142_300)).toBe('142k')
  expect(formatTokens(1_200_000)).toBe('1.2M')
})

test('ctxFigure: window and tokens known', () => {
  expect(ctxFigure({ tokens: 142000, window: 200000, percent: 71 })).toEqual({ hasBar: true, fill: 71, text: '142k', level: 'amber' })
  expect(ctxFigure({ tokens: 100000, window: 200000, percent: 50 })).toEqual({ hasBar: true, fill: 50, text: '100k', level: 'normal' })
})

test('ctxFigure: percent absent is computed and clamped', () => {
  expect(ctxFigure({ tokens: 100000, window: 200000 })).toEqual({ hasBar: true, fill: 50, text: '100k', level: 'normal' })
  expect(ctxFigure({ tokens: 300000, window: 200000 }).fill).toBe(100)
})

test('the auto-compact window is the measure, not the model window', () => {
  const r = { tokens: 424000, window: 1_000_000, percent: 42, limit: 600000 }
  expect(ctxFigure(r)).toEqual({ hasBar: true, fill: 71, text: '424k', level: 'amber' })
  expect(ctxMainLine(r)).toBe('424k / 600k (71%)')
  // a limit past the model's window does not count, and a limit alone is enough for a bar
  expect(ctxFigure({ tokens: 142000, window: 200000, percent: 71, limit: 600000 }).fill).toBe(71)
  expect(ctxFigure({ tokens: 300000, limit: 600000 }).fill).toBe(50)
})

test('ctxFigure: window unknown shows tokens only, no bar', () => {
  const f = ctxFigure({ tokens: 142000 })
  expect(f.hasBar).toBe(false)
  expect(f.text).toBe('142k')
})

test('ctxFigure: window known, no tokens: empty bar, no figure', () => {
  const f = ctxFigure({ window: 200000 })
  expect(f.hasBar).toBe(true)
  expect(f.fill).toBe(0)
  expect(f.text).toBe('')
})

test('ctxFigure: neither', () => {
  const f = ctxFigure({})
  expect(f.hasBar).toBe(false)
  expect(f.text).toBe('')
})

const agent = (id: string, more: Partial<AgentInfo> = {}) =>
  ({ id, description: 'desc ' + id, type: 'general-purpose', status: 'running', tokenCount: 0, ...more }) as AgentInfo

test('ctxAgentRows: live agents only, name fallback, share', () => {
  const rows = ctxAgentRows([
    agent('a', { name: 'alpha', tokenCount: 142000, contextWindowSize: 200000 }),
    agent('b', { status: 'completed' }),
    agent('c', { status: 'waiting', tokenCount: 950 }),
    agent('d', { status: 'failed' }),
    agent('e', { status: 'killed' }),
  ])
  expect(rows.map((r) => r.id)).toEqual(['a', 'c'])
  expect(rows[0]).toEqual({ id: 'a', name: 'alpha', tokens: '142k', share: '71%', level: 'amber' })
  expect(rows[1]?.name).toBe('desc c')
  expect(rows[1]?.tokens).toBe('950')
  expect(rows[1]?.share).toBe('')
  expect(rows[1]?.level).toBe('normal')
})

test('ctxMainLine', () => {
  expect(ctxMainLine({ tokens: 142000, window: 200000, percent: 71 })).toBe('142k / 200k (71%)')
  expect(ctxMainLine({ tokens: 142000 })).toBe('142k')
  expect(ctxMainLine({ window: 200000 })).toBe('—')
  expect(ctxMainLine({})).toBe('—')
})

test('ctxAgentRows lists idle agents too (teammates between turns hold context)', () => {
  const rows = ctxAgentRows([agent('i', { status: 'idle' as AgentInfo['status'], tokenCount: 5000 })])
  expect(rows.map((r) => r.id)).toEqual(['i'])
})

test('formatTokens never reads 1000k: from 999_500 up it is the M form', () => {
  expect(formatTokens(999_499)).toBe('999k')
  expect(formatTokens(999_500)).toBe('1M')
  expect(formatTokens(999_999)).toBe('1M')
})

test('non-finite or negative tokens and window are absent', () => {
  expect(ctxFigure({ tokens: Number.NaN, window: 200000 })).toEqual({ hasBar: true, fill: 0, text: '', level: 'normal' })
  expect(ctxFigure({ tokens: -5, window: 200000 }).text).toBe('')
  expect(ctxFigure({ tokens: 1000, window: Number.POSITIVE_INFINITY }).hasBar).toBe(false)
  expect(ctxFigure({ tokens: 1000, window: -1 }).text).toBe('1k')
  expect(ctxMainLine({ tokens: Number.NaN, window: 200000 })).toBe('—')
  expect(ctxMainLine({ tokens: 142000, window: Number.NaN })).toBe('142k')
  const rows = ctxAgentRows([agent('n', { tokenCount: Number.NaN, contextWindowSize: 200000 }), agent('m', { tokenCount: 1000, contextWindowSize: Number.POSITIVE_INFINITY })])
  expect(rows[0]).toMatchObject({ tokens: '—', share: '' })
  expect(rows[1]).toMatchObject({ tokens: '1k', share: '' })
})
