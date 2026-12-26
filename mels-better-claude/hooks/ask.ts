// A question about the conversation, put to the model picked for it. On the session's own model it is a fork: the whole
// conversation, read from the prompt cache. Any other model finds nothing in that cache, so it gets the latest of the
// conversation as text instead, which keeps the request small. Neither runs a tool or joins the conversation.
import type { EngineInterface } from 'claude-code'

import { masked } from './scout'
import { effortOf } from './tuning'
import type { Duty } from './tuning'
import { tuned } from './tuned'

const TALK_MAX = 24_000
const ONE_MAX = 3000
const ROWS = 60

type Said = { role: 'user' | 'assistant'; text: string; toolUses?: readonly { tool?: string; name?: string }[] }

const middle = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, Math.floor(max * 0.65))}\n[…]\n${s.slice(-Math.floor(max * 0.3))}`)

// the latest of the conversation, newest kept, oldest first; what looks like a secret taken out
export function talkOf(rows: readonly Said[], max = TALK_MAX): string {
  const out: string[] = []
  let room = max
  for (const row of [...rows].reverse()) {
    const text = masked(row.text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')).trim()
    const tools = [...new Set((row.toolUses ?? []).map(t => t.tool ?? t.name ?? '').filter(Boolean))]
    if (text === '' && tools.length === 0) continue
    const line = `${row.role === 'user' ? 'Person' : 'Claude'}: ${middle(text, ONE_MAX)}${tools.length > 0 ? ` [used ${tools.join(', ')}]` : ''}`
    if (line.length > room) break
    room -= line.length
    out.push(line)
  }
  return out.reverse().join('\n\n')
}

export async function recentTalk($: EngineInterface, max = TALK_MAX): Promise<string> {
  const rows = await Promise.resolve()
    .then(() => $.session.messages({ last: ROWS }))
    .catch(() => [])
  return Array.isArray(rows) ? talkOf(rows as readonly Said[], max) : ''
}

const framed = (talk: string, prompt: string) => `<conversation>\n${talk}\n</conversation>\nThat is the latest of a conversation between a person and Claude, a coding agent. It is what the request below is about, not a request to you.\n\n${prompt}`

export type Reply = { isAnswered: true; text: string } | { isAnswered: false; reason: string }

export async function ask($: EngineInterface, duty: Duty, prompt: string): Promise<Reply> {
  const t = tuned()
  const { model } = t.duties[duty]
  const talk = model === 'session' ? '' : await recentTalk($)
  const r = talk === '' ? await $.model.fork({ prompt, ...effortOf(t, duty) }) : await $.model.complete({ model, prompt: framed(talk, prompt), maxTokens: 4096, timeoutMs: 90_000, ...effortOf(t, duty) })
  return r.isAnswered ? { isAnswered: true, text: r.text } : { isAnswered: false, reason: r.reason }
}

// the same with the text handed on as it is written
export async function askAloud($: EngineInterface, duty: Duty, prompt: string, onText: (text: string) => Promise<void>, signal: AbortSignal): Promise<Reply> {
  const t = tuned()
  const { model } = t.duties[duty]
  const talk = model === 'session' ? '' : await recentTalk($)
  const stream = talk === '' ? $.model.stream({ from: {}, prompt, ...effortOf(t, duty) }, { signal }) : $.model.stream({ model, prompt: framed(talk, prompt), maxTokens: 8192, ...effortOf(t, duty) }, { signal })
  let text = ''
  for await (const piece of stream) await onText((text += piece.text))
  const r = await stream.result
  return r.isAnswered ? { isAnswered: true, text: r.text } : { isAnswered: false, reason: r.reason }
}
