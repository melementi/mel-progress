import { expect, test } from 'claude-code/testing'

import { askedQuestion, commandsList, forkPrompt, parseSuggestions, sanitize } from '../hooks/next-steps'

test('parseSuggestions: NONE and empty give nothing', () => {
  expect(parseSuggestions('NONE', null)).toEqual([])
  expect(parseSuggestions(' none \n', null)).toEqual([])
  expect(parseSuggestions('', null)).toEqual([])
  expect(parseSuggestions('   \n  ', null)).toEqual([])
})

test('parseSuggestions: at most 3, first recommended when none flagged', () => {
  const r = parseSuggestions('a\nb\nc\nd\ne', null)
  expect(r.map((s) => s.text)).toEqual(['a', 'b', 'c'])
  expect(r.map((s) => s.isRecommended)).toEqual([true, false, false])
})

test('parseSuggestions: exact duplicates dropped', () => {
  expect(parseSuggestions('run tests\nrun tests\nfix lint', null).map((s) => s.text)).toEqual(['run tests', 'fix lint'])
})

test('parseSuggestions: * item moves first and is the only recommended', () => {
  const r = parseSuggestions('a\n* b\nc', null)
  expect(r).toEqual([
    { text: 'b', isRecommended: true },
    { text: 'a', isRecommended: false },
    { text: 'c', isRecommended: false },
  ])
  const two = parseSuggestions('* a\n* b', null)
  expect(two.filter((s) => s.isRecommended)).toHaveLength(1)
  expect(two[0]?.text).toBe('a')
})

test('parseSuggestions: slash commands need the session to have them', () => {
  const set = new Set(['bar'])
  expect(parseSuggestions('/foo x\nplain', set).map((s) => s.text)).toEqual(['plain'])
  expect(parseSuggestions('/bar x\nplain', set).map((s) => s.text)).toEqual(['/bar x', 'plain'])
  expect(parseSuggestions('/foo x', null).map((s) => s.text)).toEqual(['/foo x'])
})

test('sanitize: strips escapes, hidden, bidi and tag characters, keeps normal unicode', () => {
  expect(sanitize('\x1b[31mred\x1b[0m')).toBe('red')
  expect(sanitize('a\u200bb')).toBe('ab')
  expect(sanitize('a\u202eb')).toBe('ab')
  expect(sanitize('a\u{E0041}b')).toBe('ab')
  expect(sanitize('café — 日本語 🎙')).toBe('café — 日本語 🎙')
})

test('commandsList: cuts at the cap on a whole entry', () => {
  expect(commandsList(['a', 'bb', 'ccc'])).toBe('/a /bb /ccc')
  const out = commandsList(['aaaa', 'bbbb', 'cccc'], 11)
  expect(out).toBe('/aaaa /bbbb')
  expect(commandsList([])).toBe('')
})

test('askedQuestion: last non-empty line ends with ?', () => {
  expect(askedQuestion('Done.\nShall I continue?\n\n')).toBe(true)
  expect(askedQuestion('Is it? Yes.')).toBe(false)
  expect(askedQuestion('')).toBe(false)
})

test('sanitize keeps joiners, variation selectors and RTL text', () => {
  for (const t of ['👨\u200d👩\u200d👧', '❤\ufe0f', '1\ufe0f\u20e3', 'می\u200cخواهم']) expect(sanitize(t)).toBe(t)
  expect(sanitize('a\u{E0100}b')).toBe('ab')
  expect(sanitize('a\u2066b\u2069')).toBe('ab')
})

test('parseSuggestions strips list markers and drops prefaces', () => {
  expect(parseSuggestions('- a\n• b\n1. c', null).map((s) => s.text)).toEqual(['a', 'b', 'c'])
  expect(parseSuggestions('1) a\n2) b', null).map((s) => s.text)).toEqual(['a', 'b'])
  const r = parseSuggestions('Here are some ideas:\n- a\n* - b', null)
  expect(r.map((s) => s.text)).toEqual(['b', 'a'])
  expect(r[0]?.isRecommended).toBe(true)
})

test('forkPrompt: lean, no embedded answer, commands only when given', () => {
  const p = forkPrompt({ askedQuestion: false })
  expect(p).toContain('NONE')
  expect(p).toContain('no preface or commentary')
  expect(p).toContain('last message above')
  expect(p).not.toContain('/deploy')
  expect(forkPrompt({ askedQuestion: false, commands: '/deploy /lint' })).toContain('/deploy /lint')
  expect(forkPrompt({ askedQuestion: true })).toContain('likely answers')
})
