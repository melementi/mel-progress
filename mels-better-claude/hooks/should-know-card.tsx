// "You should know" on the desktop: when a turn is looked at, the one fork that looks, the note above the prompt and the
// pane that explains it. The prompts and the reading of replies are in should-know.ts; register.tsx only wires the hooks.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { ask } from './ask'
import { draftSuggestion } from './next-card'
import { openSide } from './side-chat'
import { tuned } from './tuned'
import { asTopics, cleanPage, explainPrompt, isDue, isRepeat, lookPrompt, newWatch, parseNote, surfacesAllow, withTopic } from './should-know'
import type { Watch } from './should-know'
import { UPDATE_PLAN_TOOL, WRAP_UP_TOOL } from './tasklist'
import type { KnowNote, KnowPage } from '../types'

export const KNOW_PANE = 'mels-better-claude-know'
const SEEN = 'knowSeen'
const KNOWN = 'knowKnown'

const knowNote = atom({ plugin: 'mels-better-claude', key: 'knowNote' } as const, null as KnowNote | null)
const knowPage = atom({ plugin: 'mels-better-claude', key: 'knowPage' } as const, null as KnowPage | null)

type Drawing = Parameters<EngineInterface['ui']['resolve']>[0]

// bookkeeping of the session itself, and the calls that hand the floor to the person: no work to look at
const NOT_WORK = new Set([UPDATE_PLAN_TOOL, WRAP_UP_TOOL, 'AskUserQuestion', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'ToolSearch'])

let watch: Watch | null = null
let isLooking = false
let lastLookAt = -Infinity
// moves on when the person starts a turn or the session changes: a look that comes back later is dropped
let round = 0

export function resetKnow() {
  watch = null
  isLooking = false
  round++
}

export async function startWatch($: EngineInterface, isByPerson: boolean) {
  watch = newWatch(await $.clock.now())
  if (!isByPerson) return
  round++
  // the look still out is dropped by its round, and would leave this set for good
  isLooking = false
  if ((await read($, knowNote)) !== null) await update($, knowNote, () => null)
}

async function topics($: EngineInterface, key: string): Promise<string[]> {
  return asTopics(
    await Promise.resolve()
      .then(() => $.store.get(key))
      .catch(() => undefined),
  )
}
async function keepTopic($: EngineInterface, key: string, text: string) {
  const held = await topics($, key)
  await Promise.resolve()
    .then(() => $.store.set(key, withTopic(held, text)))
    .catch(() => {})
}

// one call of the main thread's own; at the turn's end `tool` is absent
export async function watchTurn($: EngineInterface, isOn: boolean, tool?: string) {
  const now = await $.clock.now()
  // a reload of the mod in the middle of a turn hears no turn.start
  const w = (watch ??= newWatch(now))
  if (tool !== undefined && !NOT_WORK.has(tool)) w.calls++
  if (!isOn || isLooking || !isDue(w, now, lastLookAt, tool === undefined)) return
  // taken before the first wait, so calls that run side by side start one look
  isLooking = true
  const mine = round
  const surfaces = await Promise.resolve().then(() => $.session.surfaces()).catch(() => [])
  if (mine !== round) return
  if (!surfacesAllow(surfaces)) return void (isLooking = false)
  w.looks++
  w.callsAtLook = w.calls
  lastLookAt = now
  // off the call's own path: nothing waits for it
  $.clock.after(1, () =>
    look($, w, mine)
      .catch((err: unknown) => $.ui.log(`you should know: ${String(err)}`, { to: 'debug' }))
      .finally(() => {
        if (mine === round) isLooking = false
      }),
  )
}

async function look($: EngineInterface, w: Watch, mine: number) {
  const session = await $.session.id().catch(() => '')
  const [seen, known] = [await topics($, SEEN), await topics($, KNOWN)]
  const reply = await ask($, 'know', lookPrompt(seen, known))
  if (!reply.isAnswered) return
  const note = parseNote(reply.text)
  if (!note || isRepeat(note.text, [...seen, ...known])) return
  if (mine !== round || (await $.session.id().catch(() => '')) !== session) return
  w.isNoted = true
  await update($, knowNote, () => note)
  await keepTopic($, SEEN, note.text)
}

async function away($: EngineInterface) {
  await update($, knowNote, () => null)
}

async function learnMore($: EngineInterface, note: KnowNote) {
  await update($, knowPage, () => ({ note: note.text, body: '', state: 'loading' as const }))
  await away($)
  await $.ui.open({ id: KNOW_PANE, title: note.tag, focus: true, closeOnEscape: true })
  const reply = await ask($, 'know', explainPrompt(note.text)).catch(() => null)
  const body = reply?.isAnswered ? cleanPage(reply.text) : ''
  // another note was opened meanwhile: the pane is its
  await update($, knowPage, held => (held?.note !== note.text ? held : { ...held, body, state: body === '' ? ('failed' as const) : ('ready' as const) }))
}

// the note as the band draws it, or null: only on the app surfaces, the terminal has Claude Code's own
export async function renderNote($: EngineInterface, e: Drawing, isOn: boolean) {
  const note = await read($, knowNote)
  if (!note || !isOn || e.surface === 'terminal') return null
  const { Box, Button, Text } = $.ui.resolve(e)
  const fail = (err: unknown) => void $.ui.log(`you should know: ${String(err)}`)
  return (
    <Box key="know" flexDirection="column" gap={1}>
      <Text wrap="wrap">
        <Text bold color={note.tag === 'Heads up' ? 'warning' : 'suggestion'}>{note.tag}</Text>
        {`  ${note.text}`}
      </Text>
      <Box flexDirection="row" gap={1}>
        <Button key="know-more" label="Learn more" onPress={() => void learnMore($, note).catch(fail)} />
        {tuned().flags.sideChat ? <Button key="know-side" label="Ask in side chat" onPress={() => void openSide($, `Tell me more about this: ${note.text}`).catch(fail)} /> : null}
        <Button key="know-known" plain dimColor label="Knew this" onPress={() => void keepTopic($, KNOWN, note.text).then(() => away($)).catch(fail)} />
        <Button key="know-away" plain dimColor label="Dismiss" onPress={() => void away($).catch(fail)} />
      </Box>
    </Box>
  )
}

async function askInChat($: EngineInterface, note: string) {
  if (!(await draftSuggestion($, `About your note "${note}": `))) await $.ui.toast('Send or clear the message box first')
}

export async function renderKnowPane($: EngineInterface, e: Drawing) {
  const page = await read($, knowPage)
  const { Box, Button, Markdown, Text } = $.ui.resolve(e)
  if (!page) return <Text dimColor>No note is open.</Text>
  return (
    <Box flexDirection="column" gap={1}>
      <Text dimColor wrap="wrap">{page.note}</Text>
      {page.state === 'ready' ? <Markdown text={page.body} /> : <Text dimColor>{page.state === 'loading' ? 'Writing the explanation…' : 'The explanation did not come through. You can ask in the chat instead.'}</Text>}
      {page.state === 'loading' ? null : (
        <Box flexDirection="row">
          <Button key="know-ask" label="Ask in chat" onPress={() => void askInChat($, page.note).catch(() => {})} />
        </Box>
      )}
    </Box>
  )
}
