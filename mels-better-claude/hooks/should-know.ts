// "You should know" for the desktop app, apart from how it is asked for or drawn: no engine import, so a plugin test can
// read it. Claude Code's own mod of that name shows its notes in the terminal only; this one covers the app.
import { sanitize } from './next-steps'
import type { KnowNote } from '../types'

// A turn is looked at once it has done this much and run this long, and once more at its end when it went on for long
// after the first look and that look found nothing
export const FIRST_CALLS = 8
export const FIRST_MS = 60_000
export const MORE_CALLS = 12
// looks are requests over the whole conversation: never two this close together, whatever the turns do
export const BETWEEN_MS = 180_000
export const KEEP_TOPICS = 30
const NOTE_CHARS = 320

export type Watch = { calls: number; beganAt: number; looks: number; callsAtLook: number; isNoted: boolean }
export const newWatch = (now: number): Watch => ({ calls: 0, beganAt: now, looks: 0, callsAtLook: 0, isNoted: false })

export function isDue(w: Watch, now: number, lastLookAt: number, isEnd: boolean): boolean {
  if (w.isNoted || now - lastLookAt < BETWEEN_MS) return false
  if (w.looks === 0) return w.calls >= FIRST_CALLS && now - w.beganAt >= FIRST_MS
  return isEnd && w.looks === 1 && w.calls - w.callsAtLook >= MORE_CALLS
}

// the terminal has Claude Code's own notes, so a session with one attached is left to them
export const surfacesAllow = (surfaces: readonly string[]) => surfaces.includes('desktop') && !surfaces.includes('terminal')

const listed = (topics: readonly string[]) => topics.map(t => `- ${t}`)

export function lookPrompt(seen: readonly string[], known: readonly string[]): string {
  return [
    'Step out of the task for this one message. You are now a second pair of eyes for the person, reading the conversation above. Do not use any tools, do not continue the task, and answer straight away without deliberating.',
    '',
    'Decide whether there is ONE thing the person would be glad to be told now and is likely to miss: they are busy, switch between sessions, and may not have read the text between tool calls.',
    'Worth a note:',
    '- a decision Claude made by itself that has a cost, a risk or an alternative the person would want a say in;',
    '- a result that may be wrong, partial or unverified while it reads as finished;',
    '- a side effect or something left behind (a changed setting, a stopped service, a file, a cost, a deadline);',
    '- a fact about how something works that the person seems not to know and that matters for what they decide next.',
    'Not worth a note: what the person asked for or decided, what Claude already told them plainly or asked them, progress reports, routine detail, trivia, praise, and anything you are not sure is true from the conversation itself.',
    'The bar is high and most of the time nothing clears it. When in doubt, answer exactly NONE.',
    '',
    'Otherwise answer with exactly these two lines and nothing else:',
    'tag: Heads up (about the work in this session) or You should know (about how something works)',
    'note: one or two short sentences, at most 35 words, in everyday words and in the language the person writes in. Say what it is and why it matters to them. No code names or jargon they have not used, no question, and never a password, token or key.',
    ...(seen.length > 0 ? ['', 'Already shown to the person, so do not repeat these or a variation of them:', ...listed(seen)] : []),
    ...(known.length > 0 ? ['', 'The person said they already know these, so avoid them and their subjects:', ...listed(known)] : []),
  ].join('\n')
}

export function explainPrompt(note: string): string {
  return [
    'Step out of the task for this one message. Do not use any tools, do not continue the task, and answer straight away without deliberating.',
    '',
    'The person was shown this note about the conversation above and asked to learn more:',
    `"${note}"`,
    '',
    'Explain it to someone smart who has lost track of the details, in the language the person writes in. Output only the explanation, as Markdown:',
    '- a short title in bold;',
    '- three to five short bullets: what happened or how it works, why it matters here, and what the person can do or check, if anything;',
    '- everyday words, any needed term explained in passing, at most 130 words.',
    'State only what the conversation supports, and say what is uncertain. Never show a password, token or key.',
  ].join('\n')
}

export function parseNote(reply: string): KnowNote | null {
  const lines = reply.split('\n').map(l => l.replace(/^[\s>*_`-]+/, '').trim())
  const field = (name: string) => {
    const line = lines.find(l => l.toLowerCase().startsWith(`${name}:`) || l.toLowerCase().startsWith(`${name}**:`) || l.toLowerCase().startsWith(`${name}:**`))
    return line === undefined ? '' : sanitize(line.slice(line.indexOf(':') + 1)).replace(/^[\s*_]+|[\s*_]+$/g, '')
  }
  const text = field('note')
  if (text === '' || /^none\b\W*$/i.test(text) || text.length > NOTE_CHARS) return null
  return { tag: /^heads/i.test(field('tag')) ? 'Heads up' : 'You should know', text }
}

// the explanation keeps its line breaks; everything else unseen goes
// a link shows where it goes instead of only its words
export const cleanPage = (reply: string) =>
  reply
    .split('\n')
    .map(line => sanitize(line).replace(/!?\[([^\][]{0,300})\]\(([^()\s]{0,500})[^()]{0,300}\)/g, '$1 (`$2`)'))
    // what that leaves (brackets inside brackets, a link by reference) must not become one either
    .map(line => line.replace(/\](?=[([])/g, '] ').replace(/^(\s{0,3}\[[^\]]{1,200}\]):/, '$1 :'))
    .join('\n')
    .trim()

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export const isRepeat = (text: string, topics: readonly string[]) => topics.some(t => norm(t) === norm(text))

export const asTopics = (v: unknown): string[] => (Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string').slice(-KEEP_TOPICS) : [])
export const withTopic = (topics: readonly string[], text: string) => [...topics.filter(t => t !== text), text].slice(-KEEP_TOPICS)
