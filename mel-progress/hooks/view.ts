import { DEFAULT_BACKDROP, asBackdrop } from './backdrops'
import type { ViewPrefs, ViewProfile } from '../types'

// The display profiles: what the terminal and the app surfaces (desktop, VS Code, mobile) each show. Pure values, so the
// settings window, the render hooks (view-hooks.tsx) and the tests read one source. Hiding is drawing only: the stored
// conversation, permission dialogs and what the model reads are never touched, and ctrl+o still shows every row.

export type Preset = 'clean' | 'balanced' | 'full'

export const PRESETS: Record<Preset, ViewProfile> = {
  clean: { tools: 'hidden', failed: false, notes: false, notices: false, answers: 'short', time: false, welcome: false, tips: false, status: true, bars: true, agents: true, speed: false, sudo: true },
  balanced: { tools: 'compact', failed: true, notes: true, notices: true, answers: 'short', time: true, welcome: false, tips: false, status: true, bars: true, agents: true, speed: true, sudo: true },
  full: { tools: 'full', failed: true, notes: true, notices: true, answers: 'normal', time: true, welcome: true, tips: true, status: true, bars: true, agents: true, speed: true, sudo: true },
}

// nothing is hidden from a person who has not asked for it: a new install shows every call and failure
export const DEFAULT_VIEW: ViewPrefs = { terminal: PRESETS.full, app: PRESETS.full, backdrop: DEFAULT_BACKDROP }

const TOOLS = ['full', 'compact', 'hidden']
const ANSWERS = ['normal', 'short', 'brief']

function asProfile(value: unknown, base: ViewProfile): ViewProfile {
  const held = (value !== null && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const out: Record<string, unknown> = { ...base }
  for (const key of Object.keys(base)) if (typeof held[key] === 'boolean' && typeof out[key] === 'boolean') out[key] = held[key]
  if (TOOLS.includes(held.tools as string)) out.tools = held.tools
  if (ANSWERS.includes(held.answers as string)) out.answers = held.answers
  return out as ViewProfile
}

// a stored value of any age or shape: a missing or odd field takes its default
export function asView(value: unknown): ViewPrefs {
  const held = (value !== null && typeof value === 'object' ? value : {}) as Record<string, unknown>
  return { terminal: asProfile(held.terminal, DEFAULT_VIEW.terminal), app: asProfile(held.app, DEFAULT_VIEW.app), backdrop: asBackdrop(held.backdrop) }
}

export const profileKey = (surface: string): 'terminal' | 'app' => (surface === 'terminal' ? 'terminal' : 'app')

export function presetOf(p: ViewProfile): Preset | null {
  for (const name of Object.keys(PRESETS) as Preset[])
    if ((Object.keys(p) as (keyof ViewProfile)[]).every(k => p[k] === PRESETS[name][k])) return name
  return null
}

// rows that are part of the conversation itself, or whose row is the thing the person asked to see: never hidden
const KEPT = new Set(['AskUserQuestion', 'ExitPlanMode', 'Artifact', 'SendUserFile', 'SendUserMessage', 'mcp__easel__chart', 'mcp__visualize__show_widget'])
export const isKeptTool = (tool: string) => KEPT.has(tool)

type Row = { tool: string; isErrored: boolean; isExpanded?: boolean; isInterrupted?: boolean }

export function hidesUse(p: ViewProfile, row: Row): boolean {
  if (p.tools !== 'hidden' || row.isExpanded || row.isInterrupted || isKeptTool(row.tool)) return false
  return !(row.isErrored && p.failed)
}

export function hidesResult(p: ViewProfile, row: Row): boolean {
  if (p.tools === 'full' || row.isExpanded || isKeptTool(row.tool)) return false
  return !(row.isErrored && p.failed)
}

// The messages to fold once a turn has its answer: those drawn this turn whose text a step wrote on its way (`notes`)
// and the answer does not hold. A turn that ended with no answer text folds nothing: its notes are all there is to read
export function foldable(drawn: ReadonlyMap<string, string>, notes: ReadonlySet<string>, answer: string): string[] {
  if (answer.trim() === '') return []
  return [...drawn].filter(([, text]) => notes.has(text.trim()) && !answer.includes(text.trim())).map(([id]) => id)
}

const LENGTH: Record<'short' | 'brief', string> = {
  short:
    'Limit each final answer to about 80 words: the result first, in plain sentences or at most five one-line bullets. No headers, no tables, no nested bullets.',
  brief: 'Limit each final answer to one to three plain sentences: the result, then only what the person must do or decide.',
}

// The section the profile adds to the system prompt; null adds none. It says whom it is for, since a subagent's prompt
// may be composed for the same surface and its report must stay complete
export function answerSection(p: ViewProfile, isTerminal: boolean): string | null {
  if (p.answers === 'normal') return null
  return [
    '# Answer length on this screen',
    `The person reads this conversation in ${isTerminal ? 'a terminal' : 'an app'} set to show ${p.answers === 'brief' ? 'very short' : 'short'} answers. This applies to messages written to the person, not to a report one agent writes for another, and not to files, code, commits or documents.`,
    LENGTH[p.answers],
    'The limit takes precedence over other guidance on length and format, and it covers questions, explanations and work reports alike: "explain X" gets the short version. Lift it only when the person asks for more in words such as "in detail", "in full", "step by step" or "list all".',
    ...(p.tools === 'hidden' ? ['Tool calls and their output are hidden on this screen, so do not refer to output as if it were visible: state the part that matters.'] : []),
    'Always state failures, risks, anything skipped or unverified, and questions that need an answer, even when that takes more room.',
  ].join('\n')
}
