import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, TurnStepResult } from 'claude-code'

import { backdropNamed, backdropSvg, liveScene } from './backdrops'
import { overShader } from './moving'
import { readTuning } from './tuned'
import { answerSection, asView, foldable, hidesResult, hidesUse, profileKey } from './view'
import type { BackdropName, ViewPrefs, ViewProfile } from '../types'

// The hooks that apply the display profiles (view.ts) to the conversation, and the profiles' own keeping.

const VIEW = 'view'
const FOLDED_KEPT = 400

const view = atom({ plugin: 'mels-better-claude', key: 'view' } as const, null as ViewPrefs | null)
const folded = atom({ plugin: 'mels-better-claude', key: 'folded' } as const, [] as string[])
// the ctrl+o transcript is on screen: folded notes show there too
const expanded = atom({ plugin: 'mels-better-claude', key: 'expanded' } as const, false)

// the stored profiles, read once: the logo and other rows are drawn before the session starts
let stored: Promise<ViewPrefs> | null = null
function readStored($: EngineInterface): Promise<ViewPrefs> {
  return (stored ??= Promise.resolve()
    .then(() => $.store.get(VIEW))
    .catch(() => undefined)
    .then(asView))
}

// the store was filled anew under the mod (move-in.ts): what was read of it before says nothing
export const forgetStored = () => void (stored = null)

export async function profileOf($: EngineInterface, surface: string): Promise<ViewProfile> {
  return ((await read($, view)) ?? (await readStored($)))[profileKey(surface)]
}

export async function loadView($: EngineInterface) {
  // the session's own first: a reload of the mod finds it there even when the store cannot keep it
  if ((await read($, view)) !== null) return
  const kept = await readStored($)
  await update($, view, () => kept)
}

export async function backdropOf($: EngineInterface): Promise<BackdropName> {
  return ((await read($, view)) ?? (await readStored($))).backdrop
}

// The theme lasts as long as the mod stays loaded, so each session start sets it. Off sets nothing there: a clear would
// take another mod's theme with it
export async function showBackdrop($: EngineInterface) {
  const name = await backdropOf($)
  // the picture is dark or light whatever the person's mode, so the app's text follows it
  const picture = backdropNamed(name)
  if (picture) await $.theme.set({ backdrop: { scene: name, glass: picture.glass }, overrideColorScheme: picture.window })
}

// the one change laid over what the store holds by now, so a choice made in another open session is not taken back
async function keep($: EngineInterface, whole: ViewPrefs, change: (held: ViewPrefs) => ViewPrefs) {
  await Promise.resolve()
    .then(async () => {
      const held = await $.store.get(VIEW).catch(() => undefined)
      await $.store.set(VIEW, held === undefined ? whole : change(asView(held)))
    })
    .catch(() => {})
}

export async function setBackdrop($: EngineInterface, name: BackdropName) {
  const kept = await readStored($)
  let next = kept
  await update($, view, held => (next = { ...(held ?? kept), backdrop: name }))
  // a /clear or a /resume wipes the session's own copy: what is read then is the choice made now, not the one at load
  stored = Promise.resolve(next)
  await keep($, next, held => ({ ...held, backdrop: name }))
  // the person asked for none, so the session's theme goes
  if (name === 'off') await $.theme.clear()
  else await showBackdrop($)
}

export async function setProfile($: EngineInterface, key: 'terminal' | 'app', change: Partial<ViewProfile>) {
  const kept = await readStored($)
  let next = kept
  await update($, view, held => {
    const all = held ?? kept
    next = { ...all, [key]: { ...all[key], ...change } }
    return next
  })
  if (change.tips !== undefined) $.ui.invalidate('ui.offer')
  // a /clear or a /resume wipes the session's own copy: what is read then is the choice made now, not the one at load
  stored = Promise.resolve(next)
  await keep($, next, held => ({ ...held, [key]: { ...held[key], ...change } }))
}

// the profile of the surface that leads the session: the terminal under the REPL, else the first app attached
export async function leading($: EngineInterface): Promise<{ profile: ViewProfile; isTerminal: boolean } | null> {
  const first = (await Promise.resolve().then(() => $.session.surfaces()).catch(() => []))[0]
  return first === undefined ? null : { profile: await profileOf($, first), isTerminal: first === 'terminal' }
}

// this turn's step texts written on the way to the answer, and the messages drawn meanwhile (row id to text)
const notes = new Set<string>()
const drawn = new Map<string, string>()

// The main thread's turn, called from register.tsx's own turn hooks (an event takes one hook without a matcher)
export function startNotes() {
  notes.clear()
  drawn.clear()
}

// a step that calls tools was on its way; the last one, with none, is the answer
export function noteStep(blocks: ReadonlyMap<number, string>, result: TurnStepResult) {
  if (result.toolUses.length > 0) for (const text of blocks.values()) if (text.trim() !== '') notes.add(text.trim())
}

export async function foldNotes($: EngineInterface, answer: string) {
  const gone = foldable(drawn, notes, answer)
  if (gone.length === 0) return
  const list = [...new Set([...(await read($, folded)), ...gone])].slice(-FOLDED_KEPT)
  // kept with the conversation, so a resumed one folds the same rows
  await $.state.set({ plugin: 'mels-better-claude', key: 'folded' } as const, list, { lasts: 'transcript' })
}

export function registerView(on: On) {
  let isExpandedNow = false

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if (!hidesUse(await profileOf($, e.surface), e.props)) return next(e)
    return $.ui.resolve(e).Box({})
  })

  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    if (!hidesResult(await profileOf($, e.surface), e.props)) return next(e)
    return $.ui.resolve(e).Box({})
  })

  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    const p = await profileOf($, e.surface)
    // an interrupted call is never hidden, nor is a group that holds more than calls
    const isNews = e.props.isCallsOnly === false || e.props.calls?.some(c => c.isInterrupted || (p.failed && c.isErrored))
    if (p.tools !== 'hidden' || e.props.isExpanded || isNews) return next(e)
    return $.ui.resolve(e).Box({})
  })

  on('ui.render', { component: 'TurnDuration' }, async ($, e, next) => {
    const p = await profileOf($, e.surface)
    // a line that says what the turn still waits on is news, not chrome
    if (p.time || e.props.isExpanded || e.props.waitingFor) return next(e)
    return $.ui.resolve(e).Box({})
  })

  on('ui.render', { component: 'InfoNotice' }, async ($, e, next) => ((await profileOf($, e.surface)).welcome ? next(e) : $.ui.resolve(e).Box({})))

  on('ui.render', { component: 'Welcome' }, async ($, e, next) => ((await profileOf($, e.surface)).welcome || !e.props.isLive ? next(e) : $.ui.resolve(e).Box({})))

  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => ((await profileOf($, e.surface)).status ? next(e) : $.ui.resolve(e).Box({})))

  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    // the terminal's own prompts say whether the ctrl+o transcript is up. A drawing hook may not write state, so the
    // change is written just after
    if (e.surface === 'terminal' && e.props.origin.kind === 'composer' && e.props.isExpanded !== isExpandedNow) {
      isExpandedNow = e.props.isExpanded
      const value = isExpandedNow
      $.clock.after(1, () => update($, expanded, () => value).then(() => {}, () => {}))
    }
    const p = await profileOf($, e.surface)
    if (p.notices || e.props.isExpanded || e.props.origin.kind !== 'task-notification') return next(e)
    return $.ui.resolve(e).Box({})
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    drawn.set(e.requestId, e.props.text)
    const p = await profileOf($, e.surface)
    if (p.notes || (e.surface === 'terminal' && (await read($, expanded)))) return next(e)
    if (!(await read($, folded)).includes(e.requestId)) return next(e)
    return $.ui.resolve(e).Box({})
  })

  on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
    const picture = backdropNamed(e.props.scene)
    if ((e.surface !== 'desktop' && e.surface !== 'mobile') || e.props.plugin !== 'mels-better-claude' || !picture) return next(e)
    const { Shader, Svg } = $.ui.resolve(e)
    if (!(await readTuning($)).flags.motion) return <Svg source={backdropSvg(e.props.scene)} alt={picture.about} />
    return overShader(Shader, liveScene(e.props.scene), <Svg isInteractive source={backdropSvg(e.props.scene, true)} alt={picture.about} />)
  })

  on('ui.tip', async ($, e, next) => {
    const lead = await leading($)
    return lead && !lead.profile.tips ? { id: null } : next(e)
  })

  // the terminal's own upsell and hint toasts; the engine's guess at the next prompt has a setting of its own
  on('ui.offer', async ($, e, next) => (e.kind === 'suggestion' || (await profileOf($, 'terminal')).tips ? next(e) : { isShown: false }))

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    const first = e.surfaces[0]
    if (first === undefined || e.traits.includes('teammate') || e.traits.includes('print')) return composed
    const text = answerSection(await profileOf($, first), first === 'terminal')
    return text === null ? composed : { sections: [...composed.sections, { id: 'mels-better-claude:answer-length', text, scope: 'session' as const }] }
  })
}
