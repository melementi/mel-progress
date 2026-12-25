// Next-steps suggestions, apart from how they are fetched or drawn: no engine import, so a plugin test can read it.

export type Suggestion = { text: string; isRecommended: boolean }

const MAX_SUGGESTIONS = 3

// ESC sequences, control characters, zero-width / bidi / invisible format characters, and tag characters
const ESC_SEQ = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[@-Z\\-_])/g
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0d\ufeff\uffa0\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu

export function sanitize(text: string): string {
  return text.replace(ESC_SEQ, '').replace(HIDDEN, '')
}

export function askedQuestion(answer: string): boolean {
  const lines = answer.split('\n').map((l) => l.trim()).filter(Boolean)
  return (lines[lines.length - 1] ?? '').endsWith('?')
}

// "/a /b /c", cut on a whole entry so the list never ends mid-name
export function commandsList(names: readonly string[], cap = 6000): string {
  let out = ''
  for (const n of names) {
    const entry = `/${n}`
    const next = out ? `${out} ${entry}` : entry
    if (next.length > cap) break
    out = next
  }
  return out
}

export function forkPrompt(args: { askedQuestion: boolean; commands?: string }): string {
  const lines = [
    'Do not use any tools. Answer immediately and briefly, with no deliberation.',
    'Output only the suggestion lines (or NONE), no preface or commentary.',
    '',
    'Suggest what the user might type next, as up to 3 short prompts, one per line, no numbering or quotes.',
    '- Name the real file, test, error or decision from this conversation; nothing generic.',
    args.askedQuestion
      ? '- Your last message above asked the user a question: the suggestions are the likely answers to it.'
      : '- Suggest the natural next step toward the user\'s goal, based on your last message above.',
    '- Nothing destructive or outward-facing (deleting, pushing, deploying, sending) unless the conversation points there.',
    '- Put * at the start of the one you recommend most; it is listed first.',
    '- Most turns need no suggestion. If nothing useful stands out, answer exactly NONE.',
  ]
  if (args.commands) {
    lines.push("- You may suggest one of the session's slash commands, only from this list: " + args.commands)
  }
  return lines.join('\n')
}

export function parseSuggestions(reply: string, commands: ReadonlySet<string> | null): Suggestion[] {
  const seen = new Set<string>()
  const items: Suggestion[] = []
  for (const raw of reply.split('\n')) {
    let line = raw.trim()
    if (!line) continue
    let flagged = false
    for (;;) {
      const m = line.match(/^(?:(\*)|[-•]|\d+[.)])\s*/)
      if (!m || !m[0]) break
      if (m[1]) flagged = true
      line = line.slice(m[0].length)
    }
    line = line.replace(/\s*\(recommended\)\s*$/i, '')
    line = sanitize(line).trim()
    if (line.endsWith(':')) continue
    if (!line || /^none\.?$/i.test(line)) continue
    // `!` would open the shell and `#` a note in the message box, and the card shows no more than this much of a line
    if (/^[!#]/.test(line) || line.length > 300) continue
    if (line.startsWith('/') && commands) {
      const name = line.slice(1).split(/\s/)[0] ?? ''
      if (!commands.has(name)) continue
    }
    if (seen.has(line)) continue
    seen.add(line)
    items.push({ text: line, isRecommended: flagged })
    if (items.length === MAX_SUGGESTIONS) break
  }
  if (items.length === 0) return []
  const first = Math.max(0, items.findIndex((s) => s.isRecommended))
  const chosen = items.splice(first, 1)[0]!
  return [{ text: chosen.text, isRecommended: true }, ...items.map((s) => ({ text: s.text, isRecommended: false }))]
}
