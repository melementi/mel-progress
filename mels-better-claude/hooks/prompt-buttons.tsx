// Send and voice buttons beside the prompt. The terminal draws them as Client modules (send-client.tsx,
// voice-client.tsx) that post a press to ui.message, on the terminal and the desktop.
import type { EngineInterface } from 'claude-code'

type Resolve = Parameters<EngineInterface['ui']['resolve']>[0]

// columns a cell needs: one button, then both with a blank between
export const ONE_W = 5
export const BOTH_W = 9

// true when the session has the `voice` command; false when it has none, undefined when the list could not be read
export async function hasVoiceCommand($: EngineInterface): Promise<boolean | undefined> {
  try {
    return (await $.command.list()).some(c => c.name === 'voice')
  } catch {
    return undefined
  }
}

// how long before a missing voice command is looked for again
export const VOICE_RECHECK_MS = 60_000

// the draft back in the box after a failed send: an empty box takes it as it was; if the person typed something new
// meanwhile, the old draft goes after it on a new line, so neither is lost
async function restoreDraft($: EngineInterface, text: string) {
  const now = await $.prompt.read().catch(() => null)
  if (now === null || now.text === '') await $.prompt.fill({ text, mode: 'replace' }).catch(() => {})
  else await $.prompt.fill({ text: `${now.text}\n${text}`, mode: 'replace' }).catch(() => {})
}

// read the box, empty it, then send it. Not Enter: a draft that starts with a known /command runs that command, and
// @file mentions and pasted images are not expanded (the engine does not for a plugin's prompt). Any failure, a throw
// or a dropped prompt (a Stop, a blocking hook, a limit), puts the draft back and says so in a toast.
// a second press while the first still holds the draft (a double click) would send it twice; the box is empty after that
let isTaking = false
export async function pressSend($: EngineInterface) {
  if (isTaking) return
  isTaking = true
  const taken = await takeDraft($).finally(() => (isTaking = false))
  if (taken) await sendDraft($, taken)
}

type Draft = { text: string; command: string | null; args: string }
async function takeDraft($: EngineInterface): Promise<Draft | null> {
  const { text } = await $.prompt.read()
  if (!text.trim()) return null
  // a command only when the first word looks like one (/name, no second slash); "/etc/hosts is wrong" is plain text
  const slash = /^(\/[A-Za-z0-9][\w:.-]*)(?:\s+([\s\S]*))?$/.exec(text.trim())
  const name = slash ? slash[1]!.slice(1) : ''
  const isCommand = slash !== null && (await Promise.resolve().then(() => $.command.list()).catch(() => [])).some(c => c.name === name)
  // command-like but not one this session has: leave the box as it is. Other text is submitted as text (the engine's host
  // check may still refuse a text that begins with /; that comes back as the toast below and the draft returns)
  if (slash !== null && !isCommand) {
    await Promise.resolve($.ui.toast('Message not sent: no such command here. Your draft stays in the box.')).catch(() => {})
    return null
  }
  // a box that could not be emptied (a dialog is up) keeps its draft, and sending it too would send it twice
  if ((await $.prompt.fill({ text: '', mode: 'replace' }))?.isFilled === false) return null
  return { text, command: isCommand ? name : null, args: (slash?.[2] ?? '').trim() }
}

// one text as the person's own message, or as the command it names; why it was not sent, '' once it was
export async function sendText($: EngineInterface, text: string, command: string | null, args: string): Promise<string> {
  let why = ''
  try {
    if (command !== null) await $.command.run({ command, args })
    else {
      const r = await $.prompt.submit({ text, asUser: true })
      if (r && 'drop' in r && r.drop !== undefined) why = String(r.drop) || 'dropped'
    }
  } catch (err) {
    why = err instanceof Error ? err.message : String(err)
    $.ui.log(`prompt button: ${why}`)
  }
  return why
}

async function sendDraft($: EngineInterface, { text, command, args }: Draft) {
  const why = await sendText($, text, command, args)
  if (why === '') return
  await restoreDraft($, text)
  await Promise.resolve($.ui.toast(`Message not sent: ${why.slice(0, 60)}. Your draft is back in the box.`)).catch(() => {})
}

// run /voice as if typed; a refusal shows as a toast, and nothing is ever sent as text
export async function pressVoice($: EngineInterface) {
  try {
    await $.command.run({ command: 'voice' })
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    await $.ui.toast(`Voice did not start: ${why}`)
  }
}

// `footer` is the columns the footer's own figures take left of its ⚙: the buttons float on that row and go before them.
// the cell for BesidePrompt, or null when the buttons do not fit (the hook then passes the draw on)
export function renderButtons($: EngineInterface, e: Resolve, maxColumns: number, isVoiceShown: boolean, footer = 0) {
  if (maxColumns < ONE_W) return null
  const withVoice = isVoiceShown && maxColumns >= BOTH_W
  const els = $.ui.resolve(e)
  if (!('Client' in els)) return null
  const { Box, Client } = els
  return (
    <Box width={0} height={1}>
      <Box position="absolute" top={-1} right={ONE_W + footer}>
        <Box flexDirection="row" gap={1}>
          {withVoice ? <Client key="voice" module="./voice-client.tsx" width={3} height={1} /> : null}
          <Client key="send" module="./send-client.tsx" width={3} height={1} />
        </Box>
      </Box>
    </Box>
  )
}
