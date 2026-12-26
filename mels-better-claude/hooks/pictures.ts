// An optional add-on that draws answers as pictures in terminals that can show them: mels-intelligent-ui, our fork of
// Intelligent UI by razorback16 (MIT). It is a plugin of its own, in its own repository, at the commit the marketplace pins:
// nothing of it is copied here and this mod runs without it. The switch adds it with Claude Code's own `claude plugin`
// command; its choices are read from its store file and changed through its own /iui command.
import type { EngineInterface } from 'claude-code'

import { heldIn, storePlace } from './move-in'

export const PLUGIN = 'mels-intelligent-ui'
export type Pictures = { isOn: boolean; theme: string; size: number; width: string; height: string; editor: string; grid: boolean; select: boolean }

const word = (v: unknown, or: string) => (typeof v === 'string' || typeof v === 'number' ? String(v) : or)
export function asPictures(held: Record<string, unknown>): Pictures {
  return {
    isOn: held.enabled !== false,
    theme: word(held['theme-name'], 'claude-code'),
    size: typeof held.size === 'number' ? held.size : 100,
    width: word(held.width, 'full'),
    height: word(held.height, 'half'),
    editor: word(held.editor, 'auto'),
    grid: held.grid !== false,
    select: held.select !== false,
  }
}

// what was changed here and may not be in its file yet: /iui waits until the session is idle
let changed: Partial<Pictures> = {}

async function storeText($: EngineInterface): Promise<string> {
  const place = storePlace($.plugin.root)
  if (!place) return ''
  const names = (await $.fs.list(place.folder)).map(f => f.name).filter(n => n.startsWith(`${PLUGIN}_`) && n.endsWith('.json'))
  const name = names.find(n => n.startsWith(`${PLUGIN}_${place.market}-`)) ?? names[0]
  return name ? $.fs.read(`${place.folder}/${name}`) : ''
}

// the add-on as this session has it: `other` where another plugin (the original, say) holds /iui, null where none does
export async function readPictures($: EngineInterface): Promise<Pictures | { other: string } | null> {
  const list = await Promise.resolve().then(() => $.command.list()).catch(() => [])
  const mine = list.find(c => c.name === 'iui')
  if (!mine) return null
  if (mine.plugin !== undefined && mine.plugin.split('@')[0] !== PLUGIN) return { other: mine.plugin }
  const text = await storeText($).catch(() => '')
  return { ...asPictures(Object.fromEntries(heldIn(text))), ...changed }
}

export async function setPictures($: EngineInterface, args: string, change: Partial<Pictures>, redraw: () => Promise<unknown>) {
  changed = { ...changed, ...change }
  await redraw()
  // not waited for: it runs once Claude is idle
  void Promise.resolve()
    .then(() => $.command.run({ command: 'iui', args }))
    .catch((err: unknown) => void $.ui.toast(`Pictures: ${err instanceof Error ? err.message : String(err)}`))
    // from here its file says how it stands, whether the command took it or not; a later press keeps its own
    .then(async () => {
      // with no file to read, what was picked here is all there is to go by
      if ((await storeText($).catch(() => '')) === '') return
      changed = Object.fromEntries(Object.entries(changed).filter(([k, v]) => (change as Record<string, unknown>)[k] !== v))
      await redraw()
    })
    .catch(() => {})
}

// ---- Adding it

export type Adding = { step: 'none' | 'busy' | 'added' } | { step: 'failed'; why: string }
let adding: Adding = { step: 'none' }
export const addingNow = () => adding

export function addOnId($: EngineInterface): string {
  return `${PLUGIN}@${storePlace($.plugin.root)?.market || 'mel-mods'}`
}

// what `claude plugin ... --json` says went wrong, on one short line
export function whyNot(r: { stdout: string; stderr: string }): string {
  const last = r.stdout.trim().split('\n').at(-1) ?? ''
  const said = Object.fromEntries(heldIn(last))
  const text = [said.message, said.error, r.stderr, r.stdout].find((t): t is string => typeof t === 'string' && t.trim() !== '') ?? 'no reason given'
  return text.replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 160)
}

// Only ever after a press. It installs the add-on at the pinned commit; one that is there but turned off is turned on again
export async function addPictures($: EngineInterface, redraw: () => Promise<unknown>) {
  if (adding.step === 'busy' || adding.step === 'added') return
  adding = { step: 'busy' }
  await redraw()
  const id = addOnId($)
  // the program this session runs, so it is added where this session reads its plugins
  const claude = (await $.env.get('CLAUDE_CODE_EXECPATH').catch(() => undefined)) || 'claude'
  try {
    const r = await $.process.run([claude, 'plugin', 'install', id, '--json'], { timeoutMs: 300_000 })
    adding = r.exitCode === 0 ? { step: 'added' } : { step: 'failed', why: whyNot(r) }
  } catch (err) {
    adding = { step: 'failed', why: whyNot({ stdout: '', stderr: err instanceof Error ? err.message : String(err) }) }
  }
  await redraw()
}
