// The finer choices (tuning.ts) as this session holds them: read at the start, changed by the settings window.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { DEFAULT_TUNING, asTuning } from './tuning'
import type { Duty } from './tuning'
import type { Tuning } from '../types'

const TUNING = 'tuning'
const tuning = atom({ plugin: 'mels-better-claude', key: 'tuning' } as const, null as Tuning | null)

// what the code outside a drawing goes by
let live: Tuning = DEFAULT_TUNING
export const tuned = (): Tuning => live

// in a drawing: a change of a choice then draws it again
export async function readTuning($: EngineInterface): Promise<Tuning> {
  return (await read($, tuning)) ?? live
}

async function stored($: EngineInterface): Promise<unknown> {
  return Promise.resolve()
    .then(() => $.store.get(TUNING))
    .catch(() => undefined)
}

export async function loadTuning($: EngineInterface) {
  // the session's own first: a reload of the mod finds it there even when the store cannot keep it
  const next = asTuning((await read($, tuning)) ?? (await stored($)))
  live = next
  await update($, tuning, () => next)
}

export type Change = Partial<Pick<Tuning, 'pace' | 'nextCount' | 'rowCount'>> & { flags?: Partial<Tuning['flags']>; duties?: Partial<Record<Duty, Partial<Tuning['duties'][Duty]>>> }
export function changed(t: Tuning, c: Change): Tuning {
  const duties = { ...t.duties }
  for (const [k, v] of Object.entries(c.duties ?? {}) as [Duty, Partial<Tuning['duties'][Duty]>][]) duties[k] = { ...duties[k], ...v }
  return { ...t, ...c, flags: { ...t.flags, ...c.flags }, duties }
}
export async function setTuning($: EngineInterface, c: Change) {
  live = changed(live, c)
  const now = live
  await update($, tuning, () => now)
  // laid over what the store holds by now, so a choice made in another open session is not taken back
  const held = await stored($)
  const next = held === undefined ? now : changed(asTuning(held), c)
  await Promise.resolve()
    .then(() => $.store.set(TUNING, next))
    .catch(() => {})
}
