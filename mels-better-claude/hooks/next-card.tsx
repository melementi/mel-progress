// The next-steps card: when to ask the model, the one fork that asks it, and the rows drawn under the bars.
// Pure suggestion logic is in next-steps.ts; register.tsx only wires the hooks.
import type { EngineInterface, RenderSurface } from 'claude-code'

import { ask, recentTalk } from './ask'
import { askedQuestion, commandsList, forkPrompt, parseSuggestions } from './next-steps'
import type { Suggestion } from './next-steps'
import { sendText } from './prompt-buttons'
import { openSide } from './side-chat'
import { WRAP_UP_TOOL } from './tasklist'
import { tuned } from './tuned'

export type NextMode = 'off' | 'terminal' | 'everywhere'
export const NEXT_MODES: readonly NextMode[] = ['off', 'terminal', 'everywhere']
export const asNextMode = (v: unknown): NextMode => (NEXT_MODES.includes(v as NextMode) ? (v as NextMode) : 'off')

const COMMANDS_CAP = 6000
// whether a call hands the floor to the person already, so a turn that ended on it gets no suggestion: a question, or a
// wrap-up that asks one (the app then shows a next-step box of its own; without a question it shows none)
export const handsOver = (tool: string, input: Record<string, unknown>) => tool === 'AskUserQuestion' || (tool === WRAP_UP_TOOL && typeof input.ask === 'string' && input.ask.trim() !== '')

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

export type FetchArgs = { answer: string; isHandedOver: boolean; mode: NextMode; minChars: number; withSkills: boolean; avoid?: readonly string[] }

// Up to three suggestions for the turn that just ended, or none (a gate, a fork that answers nothing, an error)
export async function fetchSuggestions($: EngineInterface, a: FetchArgs): Promise<Suggestion[]> {
  if (isForking) return []
  isForking = true
  const gen = forkGen
  try {
    if (a.mode === 'off' || a.isHandedOver || a.answer.trim().length < a.minChars) return []
    const surfaces = await Promise.resolve().then(() => $.session.surfaces()).catch(() => [] as RenderSurface[])
    if (!surfaceAllows(a.mode, surfaces)) return []
    // other ideas are asked for by hand, whatever still runs
    const agents = a.avoid ? [] : await Promise.resolve().then(() => $.agent.list()).catch(() => [])
    if (agents.some(r => r.status === 'running' || r.status === 'waiting' || r.status === 'pending')) return []
    const names = await Promise.resolve()
      .then(() => $.command.list())
      .then(list => list.map(c => c.name))
      .catch(() => [] as string[])
    const count = tuned().nextCount
    const result = await ask($, 'next', forkPrompt({ askedQuestion: askedQuestion(a.answer), commands: a.withSkills && names.length > 0 ? commandsList(names, COMMANDS_CAP) : undefined, count, avoid: a.avoid }))
    if (!result.isAnswered) return []
    return parseSuggestions(result.text, new Set(a.withSkills ? names : []), count)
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

// the text after what the box holds already, on a line of its own; true when the box took it
async function appendSuggestion($: EngineInterface, text: string): Promise<boolean> {
  const box = await Promise.resolve().then(() => $.prompt.read()).catch(() => null)
  const filled = await $.prompt.fill(box && box.text.trim() !== '' ? { text: `\n${text}`, mode: 'append' } : { text }).catch(() => null)
  return filled?.isFilled === true
}


// an agent of its own in the background: it knows nothing of the conversation, so the latest of it goes along
async function giveToAgent($: EngineInterface, text: string): Promise<string> {
  const { model } = tuned().duties.agent
  const talk = await recentTalk($, 12_000)
  const prompt = [
    ...(talk ? ['<conversation>', talk, '</conversation>', 'That is the latest of the conversation this task comes from, for context only.', ''] : []),
    `Your task: ${text}`,
    '',
    'Another agent may be at work in the same folder: keep to this task and leave unrelated files alone. Do not commit, push, publish or delete anything unless the task says so. End with a short report of what you did or found.',
  ].join('\n')
  const started = await $.agent.spawn({ prompt, description: text.slice(0, 60), ...(model === 'session' ? {} : { model }) })
  return 'deny' in started && started.deny !== undefined ? String(started.deny) : ''
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s)

// what the card needs of its state: put away whole, one suggestion taken out, one row's actions shown, other ideas asked for
export type CardActions = { away: () => Promise<unknown>; drop: (text: string) => Promise<unknown>; toggle: (text: string) => Promise<unknown>; more: () => Promise<unknown> }
export type Card = { items: readonly Suggestion[]; open?: string; isBusy?: boolean }

type Press = { surface: RenderSurface }

// The card for the band: a head with its own two buttons, then a row per suggestion. Pressing the words (or their digit in
// an empty box) drafts them; the buttons beside do more with it. `columns` is the band's width; rows are cut to it so the
// card never runs past the bars on a narrow terminal
export function renderCard($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0], card: Card, columns: number, act: CardActions) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const { nextActions: hasActions, sideChat: hasSide } = tuned().flags
  const isTerminal = e.surface === 'terminal'
  const isWide = columns >= 80
  const toast = (text: string) => Promise.resolve($.ui.toast(text)).catch(() => {})
  const draft = async (text: string) => {
    if (await draftSuggestion($, text)) await act.away()
    else await toast('The message box holds a draft already. "Add to box" under ⋯ puts this after it.')
  }
  // the words are a model's, shaped by whatever it read, so none goes out that the row does not show whole, and a command
  // goes to the box, where the person runs it
  const isShown = (text: string) => card.open === text || !clipped.has(text)
  const showFirst = async (text: string) => {
    await act.toggle(text)
    await toast('This one is longer than its row. Read it whole, then press again.')
  }
  const send = async (text: string) => {
    if (!isShown(text)) return showFirst(text)
    if (text.startsWith('/')) {
      if (!(await draftSuggestion($, text))) return void (await toast('The message box holds a draft already'))
      await act.away()
      return void (await toast('The command is in the box: press Enter to run it'))
    }
    const why = await sendText($, text, null, '')
    if (why === '') await act.away()
    else await toast(`Not sent: ${why.slice(0, 80)}`)
  }
  const aside = async (text: string) => {
    await openSide($, text)
  }
  const add = async (text: string) => {
    if (await appendSuggestion($, text)) await act.away()
    else await toast('The message box did not take it')
  }
  const agent = async (text: string) => {
    if (!isShown(text)) return showFirst(text)
    const why = await giveToAgent($, text).catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
    if (why === '') await act.drop(text)
    await toast(why === '' ? 'An agent is on it. Its report comes in its own pane.' : `No agent started: ${why.slice(0, 80)}`)
  }
  const copy = async (text: string, press: Press) => {
    const r = await $.ui.copy({ text, surface: press.surface })
    await toast(r.isCopied ? 'Copied' : 'This screen did not take the copy')
  }
  // the terminal's are words alone, so a row of them stays one line
  const look = isTerminal ? { plain: true as const, dimColor: true } : {}
  // the two used most stand on the row where there is room for them, the others behind ⋯
  const quick = (s: Suggestion, i: number) => [
    <Button key={`next-${i + 1}-send`} {...look} label="Send" onPress={() => send(s.text)} />,
    ...(hasSide ? [<Button key={`next-${i + 1}-side`} {...look} label="Side chat" onPress={() => aside(s.text)} />] : []),
  ]
  const quickW = isWide && hasActions ? (hasSide ? 18 : 6) : 0
  const room = Math.max(8, columns - 6 - (hasActions ? 4 + quickW : 0))
  const rowText = (s: Suggestion) => clip(s.text, s.isRecommended ? Math.max(8, room - 13) : room)
  const clipped = new Set(card.items.filter(s => rowText(s) !== s.text).map(s => s.text))
  return (
    <Box key="next" flexDirection="column">
      <Box flexDirection="row" alignItems="center" gap={1}>
        <Text dimColor wrap="truncate">{'✦ Next steps'}</Text>
        <Box flexGrow={1} />
        {hasActions ? <Button key="next-more" plain dimColor label={card.isBusy ? 'Thinking…' : '↻ Other ideas'} onPress={() => act.more()} /> : null}
      </Box>
      {card.items.map((s, i) => {
        const text = rowText(s)
        const isOpen = hasActions && card.open === s.text
        const mark = s.isRecommended ? <Text dimColor>{'  Recommended'}</Text> : null
        return (
          <Box key={`next-row-${i + 1}`} flexDirection="column">
            <Box flexDirection="row" alignItems="center" gap={1}>
              <Box flexGrow={1} flexShrink={1} flexDirection="row" alignItems="center">
                <Button key={`next-${i + 1}`} plain hotkey={String(i + 1)} label={text} onPress={() => draft(s.text)}>
                  {text}
                  {isTerminal ? mark : null}
                </Button>
                {/* the desktop draws a Button's label alone, so the mark stands beside it there */}
                {isTerminal ? null : mark}
              </Box>
              {hasActions && isWide ? quick(s, i) : null}
              {hasActions ? <Button key={`next-${i + 1}-menu`} plain dimColor label={isOpen ? '⌃' : '⋯'} onPress={() => act.toggle(s.text)} /> : null}
            </Box>
            {isOpen && text !== s.text ? (
              <Box marginLeft={3}>
                <Text wrap="wrap">{s.text}</Text>
              </Box>
            ) : null}
            {isOpen ? (
              <Box flexDirection="row" flexWrap="wrap" gap={1} marginLeft={3}>
                {isWide ? null : quick(s, i)}
                <Button key={`next-${i + 1}-add`} {...look} label="Add to box" onPress={() => add(s.text)} />
                <Button key={`next-${i + 1}-agent`} {...look} label="Give to an agent" onPress={() => agent(s.text)} />
                <Button key={`next-${i + 1}-copy`} {...look} label="Copy" onPress={press => copy(s.text, press)} />
                <Button key={`next-${i + 1}-drop`} {...look} label="Remove" onPress={() => act.drop(s.text)} />
              </Box>
            ) : null}
          </Box>
        )
      })}
      <Button key="next-0" plain dimColor hotkey="0" label="dismiss" onPress={() => act.away()} />
    </Box>
  )
}
