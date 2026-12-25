// The side chat: a pane with questions about the conversation that never join it. Each is one request without tools
// (ask.ts), written out as it comes. The app's own side chat cannot be opened by a mod, so this is one of our own.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { askAloud } from './ask'
import { cleanPage } from './should-know'
import type { SideTurn } from '../types'

export const SIDE_PANE = 'mels-better-claude-side'
const TURNS_KEPT = 20
// earlier turns go along with a new question, the latest of them
const TURNS_SENT = 6
// the pane is drawn anew this often at most while an answer is written
const DRAW_MS = 250

const turns = atom({ plugin: 'mels-better-claude', key: 'sideChat' } as const, [] as SideTurn[])

type Drawing = Parameters<EngineInterface['ui']['resolve']>[0]

// what is typed and not yet sent: the desktop builds the pane anew at a redraw, and the field with it
let typed = ''
let writing: AbortController | null = null

export function sidePrompt(before: readonly SideTurn[], q: string): string {
  const said = before.filter(t => t.state === 'done').slice(-TURNS_SENT)
  return [
    'Step out of the task for this one message. The person opened a side chat to ask about the conversation above without disturbing it. You have no tools here: answer from the conversation and what you know, and say so when that is not enough. Do not continue the task and do not claim to have done anything.',
    'Answer in the language of the question, the answer first, in short plain Markdown; go longer only when asked to.',
    ...(said.length > 0 ? ['', 'The side chat so far:', ...said.map(t => `Person: ${t.q}\nYou: ${t.a}`)] : []),
    '',
    `The question: ${q}`,
  ].join('\n')
}

async function last($: EngineInterface, change: Partial<SideTurn>) {
  await update($, turns, list => list.map((t, i) => (i === list.length - 1 ? { ...t, ...change } : t)))
}

export function stopSide() {
  writing?.abort()
  writing = null
}
// after a reload of the mod nothing writes any more: what was being written then stays as it was
export async function settleSide($: EngineInterface) {
  if ((await read($, turns)).some(t => t.state === 'writing')) await update($, turns, list => list.map(t => (t.state === 'writing' ? { ...t, state: 'failed' as const } : t)))
}

export function resetSide() {
  stopSide()
  typed = ''
}

export async function askSide($: EngineInterface, question: string) {
  const q = question.trim()
  if (q === '') return
  // one at a time: a new question takes the place of the answer still being written
  stopSide()
  const mine = (writing = new AbortController())
  typed = ''
  const before = await read($, turns)
  await update($, turns, list => [...list.map(t => (t.state === 'writing' ? { ...t, state: 'failed' as const } : t)), { q, a: '', state: 'writing' as const }].slice(-TURNS_KEPT))
  let drawnAt = 0
  const isMine = () => writing === mine
  try {
    const r = await askAloud($, 'chat', sidePrompt(before, q), async text => {
      const now = await $.clock.now()
      if (!isMine() || now - drawnAt < DRAW_MS) return
      drawnAt = now
      await last($, { a: cleanPage(text) })
    }, mine.signal)
    if (!isMine()) return
    await last($, r.isAnswered ? { a: cleanPage(r.text), state: 'done' } : { a: `No answer came (${r.reason}).`, state: 'failed' })
  } catch (err) {
    if (isMine()) await last($, { a: `This could not be asked: ${err instanceof Error ? err.message : String(err)}`, state: 'failed' })
  } finally {
    if (isMine()) writing = null
  }
}

export async function openSide($: EngineInterface, question = '') {
  await $.ui.open({ id: SIDE_PANE, title: 'Side chat', focus: true, closeOnEscape: true })
  if (question.trim() !== '') await askSide($, question)
}

async function toChat($: EngineInterface, t: SideTurn) {
  const text = `From a side chat. I asked: ${t.q}\n\nThe answer was:\n${t.a}\n\n`
  const box = await $.prompt.read().catch(() => null)
  const filled = await $.prompt.fill(box && box.text.trim() !== '' ? { text: `\n${text}`, mode: 'append' } : { text }).catch(() => null)
  if (filled?.isFilled !== true) await $.ui.toast('The message box did not take it')
}

export async function renderSide($: EngineInterface, e: Drawing) {
  const list = await read($, turns)
  const { Box, Button, Input, Markdown, Text } = $.ui.resolve(e)
  const fail = (err: unknown) => void $.ui.log(`side chat: ${String(err)}`, { to: 'debug' })
  const latest = list.at(-1)
  const isWriting = latest?.state === 'writing'
  return (
    <Box flexDirection="column" gap={1}>
      {list.length === 0 ? <Text dimColor wrap="wrap">Ask about this conversation. Nothing here reaches it, and no tool runs.</Text> : null}
      {list.map((t, i) => (
        <Box key={`side-${i}`} flexDirection="column">
          <Text bold wrap="wrap">{t.q}</Text>
          {t.a === '' ? <Text dimColor>{t.state === 'writing' ? 'Thinking…' : 'Stopped'}</Text> : t.state === 'failed' ? <Text color="warning" wrap="wrap">{t.a}</Text> : <Markdown text={t.a} />}
        </Box>
      ))}
      <Input key="side-ask" rows={2} autoFocus placeholder={list.length === 0 ? 'Ask a question' : 'Ask another'} submitLabel="ask" value={typed} onInput={v => void (typed = v)} onSubmit={v => void askSide($, v).catch(fail)} />
      {latest ? (
        <Box flexDirection="row" gap={1}>
          {isWriting ? <Button key="side-stop" label="Stop" onPress={() => {
            stopSide()
            return last($, { state: latest.a === '' ? 'failed' : 'done' })
          }} /> : null}
          {latest.state === 'done' && latest.a !== '' ? <Button key="side-use" label="Put in the message box" onPress={() => toChat($, latest)} /> : null}
          <Button key="side-clear" plain dimColor label="Clear" onPress={() => {
            resetSide()
            return update($, turns, () => [])
          }} />
        </Box>
      ) : null}
    </Box>
  )
}
