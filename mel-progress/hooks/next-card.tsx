// The next-steps card: when to ask the model, the one fork that asks it, and the rows drawn under the bars.
// Pure suggestion logic is in next-steps.ts; register.tsx only wires the hooks.
import type { EngineInterface, RenderSurface } from 'claude-code'

import { askedQuestion, commandsList, forkPrompt, parseSuggestions } from './next-steps'
import type { Suggestion } from './next-steps'
import { WRAP_UP_TOOL } from './tasklist'

export type NextMode = 'off' | 'terminal' | 'everywhere'
export const NEXT_MODES: readonly NextMode[] = ['off', 'terminal', 'everywhere']
export const asNextMode = (v: unknown): NextMode => (NEXT_MODES.includes(v as NextMode) ? (v as NextMode) : 'off')

const COMMANDS_CAP = 6000
// a turn that ended on one of these hands the floor to the person already: no suggestion
const SKIP_TOOLS = new Set([WRAP_UP_TOOL, 'AskUserQuestion'])

// set while a fork is in flight (and from the moment a turn end is taken up), so a second turn end makes no second call
let isForking = false
let forkGen = 0
export const forkInFlight = () => isForking
export const resetFork = () => {
  forkGen++
  isForking = false
}

export function surfaceAllows(mode: NextMode, surfaces: readonly RenderSurface[]): boolean {
  if (mode === 'off') return false
  return mode === 'terminal' ? surfaces.includes('terminal') : surfaces.length > 0
}

export type FetchArgs = { answer: string; lastTool: string; mode: NextMode; minChars: number; withSkills: boolean }

// Up to three suggestions for the turn that just ended, or none (a gate, a fork that answers nothing, an error)
export async function fetchSuggestions($: EngineInterface, a: FetchArgs): Promise<Suggestion[]> {
  if (isForking) return []
  isForking = true
  const gen = forkGen
  try {
    if (a.mode === 'off' || SKIP_TOOLS.has(a.lastTool) || a.answer.trim().length < a.minChars) return []
    const surfaces = await Promise.resolve().then(() => $.session.surfaces()).catch(() => [] as RenderSurface[])
    if (!surfaceAllows(a.mode, surfaces)) return []
    const agents = await Promise.resolve().then(() => $.agent.list()).catch(() => [])
    if (agents.some(r => r.status === 'running' || r.status === 'waiting' || r.status === 'pending')) return []
    const names = await Promise.resolve()
      .then(() => $.command.list())
      .then(list => list.map(c => c.name))
      .catch(() => [] as string[])
    const result = await $.model.fork({
      prompt: forkPrompt({ askedQuestion: askedQuestion(a.answer), commands: a.withSkills && names.length > 0 ? commandsList(names, COMMANDS_CAP) : undefined }),
    })
    if (!result.isAnswered) return []
    return parseSuggestions(result.text, new Set(names))
  } catch {
    return []
  } finally {
    if (gen === forkGen) isForking = false
  }
}

// A press drafts the suggestion; it never submits. A box that already holds text is left alone, so a click cannot
// lose a draft. True when the box took it.
export async function draftSuggestion($: EngineInterface, text: string): Promise<boolean> {
  const box = await Promise.resolve().then(() => $.prompt.read()).catch(() => null)
  if (!box || box.text.trim() !== '') return false
  const filled = await $.prompt.fill({ text }).catch(() => null)
  return filled?.isFilled === true
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s)

// The card for the band: a dim head, one band Button per row (a bare digit in an empty box presses it), a dim dismiss.
// `columns` is the band's width; rows are cut to it so the card never runs past the bars on a narrow terminal.
export function renderCard($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0], items: readonly Suggestion[], columns: number, onPick: (text: string) => void, onDismiss: () => void) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const room = Math.max(8, columns - 6)
  return (
    <Box flexDirection="column">
      <Text dimColor wrap="truncate">{'✦ Next steps'}</Text>
      {items.map((s, i) => {
        const text = clip(s.text, s.isRecommended ? Math.max(8, room - 13) : room)
        return (
          <Button key={`next-${i + 1}`} plain hotkey={String(i + 1)} label={text} onPress={() => onPick(s.text)}>
            {text}
            {s.isRecommended ? <Text dimColor>{'  Recommended'}</Text> : null}
          </Button>
        )
      })}
      <Button key="next-0" plain dimColor hotkey="0" label="dismiss" onPress={onDismiss} />
    </Box>
  )
}
