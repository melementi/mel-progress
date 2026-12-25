// The settings of Intelligent UI (cc-intelligent-ui by razorback16, MIT), which this mod installs beside itself and which
// draws answers as pictures in terminals that can show them. It is a plugin of its own, updated from its own repository:
// nothing of it is copied here. Its choices are read from its store file and changed through its own /iui command.
import type { EngineInterface } from 'claude-code'

import { heldIn, storePlace } from './move-in'

const PLUGIN = 'cc-intelligent-ui'
export type Pictures = { isOn: boolean; theme: string; size: number; width: string; height: string; editor: string; grid: boolean; select: boolean; updates: boolean }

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
    updates: held.updates !== false,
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

// null where the plugin is not there or turned off
export async function readPictures($: EngineInterface): Promise<Pictures | null> {
  const list = await Promise.resolve().then(() => $.command.list()).catch(() => [])
  if (!list.some(c => c.name === 'iui')) return null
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
