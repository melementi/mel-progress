import { atom, read, update } from 'claude-code'
import type { AgentStatus, EngineInterface, Register, SessionPromptCache, TurnStepChunk, TurnUsage } from 'claude-code'

import { agentCommand, agentNumbers, agentsText, openAgentPane, renderAgentPane, AGENT_PANE } from './agent-pane'
import { isTeammate, nameOf, reconcileAgents, recordLoop, recordMessage, recordSpawn, recordList, recordStepUsage, recordToolEnd, recordToolStart, recordTurnEnd, runFields, seedDetails, takeSettled } from './agents'
import { AGENTS_ID, SESSION_ID, TASKS_ID, UPDATE_PLAN_TOOL, WRAP_UP_TOOL, finishTaskList, fromTaskTools, fromUpdatePlan, str } from './tasklist'
import type { UpdatePlanInput } from './tasklist'
import { VOICE_RECHECK_MS, hasVoiceCommand, pressSend, pressVoice, renderButtons } from './prompt-buttons'
import { renderContextPane } from './context-pane'
import { asNextMode, fetchSuggestions, forkInFlight, handsOver, renderCard, resetFork } from './next-card'
import type { NextMode } from './next-card'
import { KNOW_PANE, renderKnowPane, renderNote, resetKnow, startWatch, watchTurn } from './should-know-card'
import { SIDE_PANE, openSide, renderSide, resetSide, settleSide } from './side-chat'
import { DUTIES, EFFORTS, MODELS, PACES, COUNTS, ROW_COUNTS, effortOf, paceFactor } from './tuning'
import type { Duty, Flag } from './tuning'
import { loadTuning, readTuning, setTuning, tuned } from './tuned'
import { moveIn } from './move-in'
import { addOnId, addPictures, addingNow, readPictures, setPictures } from './pictures'
import type { Pictures } from './pictures'
import { MODEL_COLOR, MODEL_WORD, familyOf, modelName, sharedFamily } from './models'
import type { ModelFamily } from './models'
import { ctxAgentRows, ctxChip, ctxFigure } from './context'
import type { CtxAgentRow, CtxReading } from './context'
import { readSudo, sudoFigure, tickSudo } from './sudo'
import { cacheFigure } from './cache-figure'
import { SEP, elapsed, lookOf, rowTail, rowText, teamText } from './rows'
import type { Look } from './rows'
import type { Suggestion } from './next-steps'
import { BACKDROP_NAMES, backdropNamed, backdropTitle, motionOf } from './backdrops'
import { PRESETS, presetOf } from './view'
import type { Preset } from './view'
import { TEXT_MAX, asKnown, getKnown, setKnown, withPast } from './history'
import { agentShare, heldAt, isTimed, learnt, leftText, ownOf, progressOf, setPaused, shortLeft, stampWork, steadyLeft, titleKey, titlesOf } from './progress'
import type { Progress, Share } from './progress'
import { FAILS_MAX, LOOKS_MAX, LOOKS_OPEN, LOOK_GAP_MS, QUIET, REST_MS, SCHEMAS, SETTLE_MS, beatMs, clearNotes, currentKey, forgetNotes, heardAt, itemsOf, jobTitle, lookAt, masked, noteBrief, noteCall, noteWords, nowText, readReply, withSaid, withoutSaid } from './scout'
import type { Item as ScoutItem, Look as ScoutLook } from './scout'
import { leading, backdropOf, forgetStored, foldNotes, loadView, noteStep, profileOf, registerView, setBackdrop, setProfile, showBackdrop, startNotes } from './view-hooks'
import type { AgentRun, BackdropName, CacheFigure, Past, Plan, PlanStage, PlanState, PlanStep, Prefs, SettingsTab, Speed, StepStatus, ViewProfile } from '../types'

const plans = atom({ plugin: 'mels-better-claude', key: 'plans' } as const, [])
const MAX_BARS = 3
// a space as wide as a digit, so '  0%' and '100%' take the same room
const FIGURE_SPACE = String.fromCharCode(0x2007)
const isOpen = atom({ plugin: 'mels-better-claude', key: 'isOpen' } as const, true)
const tick = atom({ plugin: 'mels-better-claude', key: 'tick' } as const, 0)
// the settings window's tab
const settingsTab = atom({ plugin: 'mels-better-claude', key: 'settingsTab' } as const, 'progress' as SettingsTab)
const speed = atom({ plugin: 'mels-better-claude', key: 'speed' } as const, { rate: null, isLive: false } as Speed)
// the settings window's choices as the session holds them (null until the session starts)
const prefs = atom({ plugin: 'mels-better-claude', key: 'prefs' } as const, null as Prefs | null)
// the session's context as the engine last read it (hooks/context.ts draws it); null before a first read
const context = atom({ plugin: 'mels-better-claude', key: 'context' } as const, null as CtxReading | null)
const cache = atom({ plugin: 'mels-better-claude', key: 'cache' } as const, null as CacheFigure | null)
// the live agents' context rows as last read (the Context pane draws them); written only when one moved
const ctxAgents = atom({ plugin: 'mels-better-claude', key: 'ctxAgents' } as const, [] as CtxAgentRow[])
// the next-steps card on show (the suggestions of the turn that just ended); null when none is up
const nextSteps = atom({ plugin: 'mels-better-claude', key: 'nextSteps' } as const, null as { items: Suggestion[]; turnId?: string; open?: string; isBusy?: boolean } | null)
const STRIP_H = 16
const STRIP_GAP = 2
// rows of strips per bar, the "+N more" row included: the band above the prompt has room for about 300 px
const stripBudget = (bars: number) => {
  const most = tuned().rowCount
  return bars >= 3 ? Math.min(3, most) : bars === 2 ? Math.max(3, most - 1) : most
}
const FOLD_MS = 5000 // finished strips stay this long, failed ones stay until the bar closes

// one lightness for every state (OKLCH L .55, hues of the desktop's violet, amber, red and green), so no state
// shouts louder than another, and white on each reads at 4.5:1 or better
const STATE_COLOR: Record<PlanState, string> = { running: '#7858CA', needs_input: '#AD6400', error: '#C5353E', done: '#18883A' }
const INK = '#FFFFFF'

// the Omarchy theme in use, read from its colors.toml: a running bar takes its accent, the terminal track its
// background and foreground, and its mode says light or dark. Null anywhere else, where the defaults above stay
type Omarchy = { accent: string; background: number[]; foreground: number[]; isLight: boolean }
let omarchy: Omarchy | null = null
const stateColor = (s: PlanState) => (s === 'running' && omarchy ? omarchy.accent : STATE_COLOR[s])

// the main loop's model as last read ('' before a first read): the colour of the session's own bars (hooks/models.ts)
const mainModel = atom({ plugin: 'mels-better-claude', key: 'mainModel' } as const, '')
let sessionModel = ''
// a bar's model family: the one its agents share on the mod's own Agents bar, else the model it was worked on with
const planFamily = (p: Plan): ModelFamily | null =>
  !tuned().flags.modelColors ? null : (p.id === AGENTS ? sharedFamily((p.agents ?? []).map(a => a.model)) : null) ?? familyOf(p.model ?? sessionModel)
// a bar at work or finished wears its model's colour; one that waits or failed the state's, which its icon names too
function planColor(p: Plan): string {
  const f = p.state === 'running' || p.state === 'done' ? planFamily(p) : null
  return f ? MODEL_COLOR[f] : stateColor(p.state)
}
// the same as a word on the terminal's own background
function planWord(p: Plan): string {
  const f = p.state === 'running' || p.state === 'done' ? planFamily(p) : null
  if (f) return MODEL_WORD[isLight ? 'light' : 'dark'][f]
  return omarchy ? stateColor(p.state) : scheme().word[p.state === 'needs_input' ? 'waiting' : p.state]
}

function parseOmarchy(toml: string): Omarchy | null {
  const color = (key: string) => new RegExp(`^\\s*${key}\\s*=\\s*["'](#[0-9a-fA-F]{6})["']`, 'm').exec(toml)?.[1]?.toLowerCase()
  const accent = color('accent')
  if (!accent) return null
  const background = hex(color('background') ?? '#1b1b1b')
  const foreground = hex(color('foreground') ?? '#e0e0e0')
  const mode = /^\s*mode\s*=\s*["'](light|dark)["']/m.exec(toml)?.[1]
  return { accent, background, foreground, isLight: mode ? mode === 'light' : luminance(background) > 0.5 }
}

const luminance = (c: number[]) => (0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0)) / 255

// WCAG 2.x contrast, measured on the 4-bit colour the engine paints a Raster cell in
const q17 = (c: number[]) => c.map(v => Math.round(v / 17) * 17)
const relLum = (c: number[]) => {
  const l = q17(c).map(v => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * (l[0] ?? 0) + 0.7152 * (l[1] ?? 0) + 0.0722 * (l[2] ?? 0)
}
const contrast = (a: number[], b: number[]) => (Math.max(relLum(a), relLum(b)) + 0.05) / (Math.min(relLum(a), relLum(b)) + 0.05)
// text over a theme's colours: the first candidate that reads at AA (4.5:1) on bg, else the one that reads best. The
// theme's own colours are never changed; the text only picks among them
function readable(bg: number[], ...candidates: number[][]): number[] {
  const ok = candidates.find(c => contrast(c, bg) >= 4.5)
  return ok ?? candidates.reduce((a, b) => (contrast(b, bg) > contrast(a, bg) ? b : a))
}
// text on a pill: white, else the theme's background, else its foreground (a yellow or a pastel accent)
const inkOn = (c: number[]) => (omarchy ? readable(c, [255, 255, 255], omarchy.background, omarchy.foreground) : [255, 255, 255])
// a word in a colour of its own on a strip: that colour, else it mixed toward the theme's text, else the text
const wordOn = (bg: number[], c: number[]) =>
  omarchy ? readable(bg, c, mix(c, omarchy.foreground, 0.3), mix(c, omarchy.foreground, 0.6), omarchy.foreground) : c
// the model and the time: the theme's text dimmed toward the strip as far as AA allows
const dimOn = (bg: number[], c: number[]) =>
  omarchy ? readable(bg, mix(omarchy.foreground, bg, 0.4), mix(omarchy.foreground, bg, 0.25), omarchy.foreground) : c
const STATE_GLYPH: Record<PlanState, string> = { running: '●', needs_input: '?', error: '!', done: '✓' }
const TRACK_H = 22
const NARROW = 360

const isFinished = (s: StepStatus) => s === 'done' || s === 'skipped'

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

// a whole plan sent to a finished bar: another task when it has another title or leaves out a step the last one
// finished. One that keeps the title and every finished step is the plan grown after it finished ("also commit it"),
// (an approved plan revised). The same plan sent again with no statuses (at most its
// first step active), bringing no step the bar did not have, is a new run of it ("deploy again", the plan approved a
// second time): carried over, it would be finished from the start, its time counting the first run and the gap. A
// later step sent active, or any sent done, is a redo of that step and carries over
function isNextTask(prev: Plan, title: string, stages: PlanStage[]): boolean {
  if (prev.state !== 'done') return false
  // a title is stored cut at 80, and a plan-mode one without its markdown, links and list marker, cut after that: the
  // same title resent either way, with them or without, is still the same plan
  const sentAs = [str(title, 80), str(clean(title), 80)]
  const keptAs = [prev.title, clean(prev.title)]
  if (title && !sentAs.some(a => keptAs.some(b => same(a, b)))) return true
  const key = (st: PlanStep) => st.title.trim().toLowerCase()
  const steps = stages.flatMap(s => s.steps)
  const sent = new Set(steps.map(key))
  const finished = prev.stages.flatMap(s => s.steps).filter(st => isFinished(st.status))
  if (finished.length === 0 || finished.some(st => !sent.has(key(st)))) return true
  const left = new Map<string, number>()
  for (const st of prev.stages.flatMap(s => s.steps)) left.set(key(st), (left.get(key(st)) ?? 0) + 1)
  const isGrown = steps.some(st => {
    const n = left.get(key(st)) ?? 0
    left.set(key(st), n - 1)
    return n <= 0
  })
  return !isGrown && steps.length > 0 && steps.every((st, i) => st.status === 'pending' || (st.status === 'active' && i === 0))
}
// what the next task under a finished bar's id keeps of the last one's strips: only agents still at work (a failed
// strip of the last task would otherwise stay under the new one for good); the fold starts over. A teammate resting
// between its turns stays too, and with nothing at work beside it, it folds away when its batch did
function afresh(prev: Plan): Pick<Plan, 'agents' | 'agentsDoneAt' | 'isFolded'> {
  const agents = keepStrips(prev.agents ?? [], a => a.state === 'running' || a.state === 'waiting' || resting.has(a.id))
  const isOver = agents.length > 0 && agents.every(a => a.state === 'done' || a.state === 'error')
  return { agents, agentsDoneAt: isOver ? (prev.agentsDoneAt ?? null) : null, isFolded: false }
}
// the strips that stay, in order: one whose parent strip goes moves up under its nearest ancestor that stays, or to
// the top, never drawn under a row that is no longer there
function keepStrips(agents: readonly AgentRun[], isKept: (a: AgentRun) => boolean): AgentRun[] {
  // the depth a child of the latest strip at each depth goes to: under it, or where it stood when it goes itself
  const childAt: number[] = []
  return agents.flatMap(a => {
    const depth = a.depth > 0 ? (childAt[a.depth - 1] ?? 0) : 0
    const keep = isKept(a)
    childAt.length = a.depth
    childAt[a.depth] = keep ? depth + 1 : depth
    return keep ? [depth === a.depth ? a : { ...a, depth }] : []
  })
}

// a resent plan keeps what is finished: a step sent as pending under a title that was done stays done
// a title used twice: each finished step carries over to one resent step of that title, in order
function carryDone(stages: PlanStage[], before: PlanStage[]): PlanStage[] {
  const finished = new Map<string, PlanStep[]>()
  for (const st of before.flatMap(s => s.steps).filter(st => isFinished(st.status))) {
    const key = st.title.trim().toLowerCase()
    finished.set(key, [...(finished.get(key) ?? []), st])
  }
  return stages.map(s => ({
    ...s,
    steps: s.steps.map(st => {
      const queue = finished.get(st.title.trim().toLowerCase())
      const was = queue?.[0]
      if (!queue || !was || !(st.status === 'pending' || st.status === was.status)) return st
      queue.shift()
      return { ...st, status: was.status, doneAt: was.doneAt }
    }),
  }))
}

// with nothing in progress, the first open step is the current one
function pointAt(stages: PlanStage[]): PlanStage[] {
  const steps = stages.flatMap(s => s.steps)
  if (steps.some(st => st.status === 'active' || st.status === 'error')) return stages
  const first = steps.find(st => st.status === 'pending')
  return stages.map(s => ({ ...s, steps: s.steps.map(st => (st === first ? { ...st, status: 'active' as const } : st)) }))
}

// the bar an approved plan-mode plan lands on; a revised plan updates it instead of opening a second one
const PLAN_ID = 'plan'

const clean = (s: string) =>
  s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/^\s*(\d+[.)]|[-*+]|\[[ xX]\])\s+/, '')
    .replace(/^(\d+[.)]|\[[ xX]\])\s+/, '')
    .trim()

function parsePlan(markdown: string, now: number): Plan | null {
  let title = ''
  const headed: PlanStage[] = []
  const heads: { level: number; isNumbered: boolean }[] = []
  const items: { depth: number; text: string; status: StepStatus }[] = []
  let fence = ''
  for (const line of markdown.split(/\r?\n/)) {
    // a code block's shell comments and diff lines only look like headings and list items
    // a backtick run closed on its own line is inline code, not a fence (a backtick fence's info string has no backtick)
    const f = line.match(/^\s*(`{3,})([^`]*)$/) ?? line.match(/^\s*(~{3,})(.*)$/)
    const mark = f?.[1] ?? ''
    if (fence) {
      if (mark[0] === fence[0] && mark.length >= fence.length && !f?.[2]?.trim()) fence = ''
      continue
    }
    if (mark) {
      fence = mark
      continue
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/)
    if (h) {
      // capped: a heading may become a step (120), the title 80, which isNextTask compares
      const text = str(clean(h[2] ?? ''))
      if (h[1] === '#' && !title) title = str(text, 80)
      else {
        headed.push({ name: text, steps: [] })
        heads.push({ level: (h[1] ?? '').length, isNumbered: /^(\d+[.):]|step\s+\d+[.):]?)\s/i.test(h[2] ?? '') })
      }
      continue
    }
    const li = line.match(/^(\s*)(\d+[.)]|[-*+])\s+(.*)$/)
    if (!li) continue
    const depth = Math.floor((li[1] ?? '').replace(/\t/g, '  ').length / 2)
    const text = str(clean(li[3] ?? ''))
    if (!text) continue
    // a ticked box is a step the plan already counts as done
    const status: StepStatus = /^\[[xX]\]\s/.test(li[3] ?? '') ? 'done' : 'pending'
    items.push({ depth, text, status })
    const stage = headed[headed.length - 1]
    if (!stage) continue
    const step = stage.steps[stage.steps.length - 1]
    if (depth === 0 || !step) stage.steps.push({ title: text, status, substeps: [] })
    else step.substeps.push({ title: text, status })
  }
  // steps written as numbered headings with prose under them ("### 1. Add X" under "## Implementation") have no list
  // and would be dropped as empty stages: when most of a section's numbered headings are such ones, they all become
  // that section's steps, their list items its substeps; deepest first, and a top level with no section gets "Steps".
  // Numbered sections that mostly carry lists ("1. Context" in prose, then "2. Changes" with a list) stay stages
  const folded = new Set<number>()
  const root: PlanStage = { name: 'Steps', steps: [] }
  let rootAt = -1
  for (let level = 4; level >= 1; level--) {
    for (let p = -1; p < headed.length; p++) {
      if (p >= 0 && (heads[p]?.level ?? 0) >= level) continue
      const kids: number[] = []
      for (let i = p + 1; i < headed.length && (heads[i]?.level ?? 0) >= level; i++) if (heads[i]?.level === level && heads[i]?.isNumbered && !folded.has(i)) kids.push(i)
      if (kids.filter(i => headed[i]?.steps.length === 0).length * 2 <= kids.length) continue
      if (p < 0 && rootAt < 0) rootAt = kids[0] ?? -1
      const into = headed[p] ?? root
      for (const i of kids) {
        const kid = headed[i]
        if (!kid) continue
        into.steps.push({ title: kid.name, status: 'pending', substeps: kid.steps.map(s => ({ title: s.title, status: s.status })) })
        folded.add(i)
      }
    }
  }
  let stages = headed.flatMap((s, i) => (i === rootAt ? [root] : folded.has(i) ? [] : [s])).filter(s => s.steps.length > 0)
  if (stages.length === 0) {
    if (items.some(i => i.depth > 0)) {
      for (const item of items) {
        const stage = stages[stages.length - 1]
        if (item.depth === 0 || !stage) stages.push({ name: item.text, steps: [] })
        else stage.steps.push({ title: item.text, status: item.status, substeps: [] })
      }
      stages = stages.map(s => (s.steps.length ? s : { ...s, steps: [{ title: s.name, status: 'pending', substeps: [] }] }))
    } else if (items.length > 0) {
      stages = [{ name: 'Tasks', steps: items.map(i => ({ title: i.text, status: i.status, substeps: [] })) }]
    }
  }
  if (stages.length === 0) return null

  return { id: PLAN_ID, title: title || 'Plan', kind: stages.length === 1 ? 'todo' : 'plan', stages, state: 'running', note: null, startedAt: now }
}

// ---------- drawing ----------

type Where = { pos: number; total: number; stage: number; step: number; stageSize: number }

// pos counts the finished steps wherever they are; the current step is the active one, else the first still open
function where(p: Plan): Where {
  const steps = p.stages.flatMap((s, i) => s.steps.map((step, j) => ({ i, j, step })))
  const pos = p.state === 'done' ? steps.length : steps.filter(x => isFinished(x.step.status)).length
  const cur = p.state === 'done' ? undefined : (steps.find(x => x.step.status === 'active') ?? steps.find(x => !isFinished(x.step.status)))
  const stage = (cur ?? steps[steps.length - 1])?.i ?? 0

  return { pos, total: steps.length, stage, step: cur ? cur.j + 1 : (p.stages[stage]?.steps.length ?? 0), stageSize: p.stages[stage]?.steps.length ?? 0 }
}

// what the pill shows: the stage its place on the track falls in (the finished share), so its name never runs ahead
// of the pill or lags behind it when steps finish out of order; the step counts within that stage. where() names
// the step actually in progress
function atHead(p: Plan): Where {
  const w = where(p)
  if (p.state === 'done') return w
  let start = 0
  for (let i = 0; i < p.stages.length; i++) {
    const size = p.stages[i]?.steps.length ?? 0
    if (w.pos < start + size || i === p.stages.length - 1) return { ...w, stage: i, step: Math.max(1, Math.min(size, w.pos - start + 1)), stageSize: size }
    start += size
  }
  return w
}


const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
const mix = (a: number[], b: number[], m: number) => a.map((v, i) => Math.round(v + ((b[i] ?? 0) - v) * m))
const rgb = (c: number[]) => `rgb(${c.join(',')})`
// XML has no place for C0 controls (an ANSI colour code's ESC, a bell) or U+FFFE/U+FFFF, escaped or not: one in a
// title would leave the whole picture unparsable, drawn as a broken image
const esc = (s: string) =>
  s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)
const hash = (a: number, b: number, k: number) => {
  const x = Math.sin(a * 127.1 + b * 311.7 + k * 74.7) * 43758.5453
  return x - Math.floor(x)
}
const textWidth = (s: string, px = 6.7) => [...s].reduce((w, ch) => w + (/[　-鿿]/.test(ch) ? 12 : /[ilI.,:;'|!]/.test(ch) ? 3.4 : /[mwMWШЩЖМ]/.test(ch) ? 9.5 : px), 0)

// a closer guess at a label's width in the system UI face the desktop draws a picture's text in (Segoe UI, SF Pro):
// spaces, the middle dot and narrow letters count narrow, wide capitals wide. Measured against Segoe UI it lands
// within a few percent; the margin on top keeps a wider face (SF Pro) inside the pill. Drawn text is centred on its
// box, so what is left of the error splits evenly between the two sides. Korean and full-width letters are an em wide
// like Chinese, an emoji (past the basic plane, or a dingbat like ✅) wider still, and the joiners and accents that
// ride on a letter take no room; lowercase Cyrillic ш щ ж ю ы м ф count wide, near their capitals
const glyphW = (ch: string) =>
  /[\u0300-\u036F\u200B-\u200D\uFE00-\uFE0F]/.test(ch) ? 0
  : ch.length > 1 || /[\u2600-\u27BF]/.test(ch) ? 16.5
  : /[　-鿿가-힣\uFF01-\uFF60\uFFE0-\uFFE6]/.test(ch) ? 12
  : /[\s·.,:;'|!iljI]/.test(ch) ? 3.3
  : /[frt]/.test(ch) ? 4.4
  : /[MWШЩЖЮФ…]/.test(ch) ? 10.8
  : /[шщжю]/.test(ch) ? 10.4
  : /[mwМЫымф]/.test(ch) ? 9.6
  : /[0-9]/.test(ch) ? 6.6
  : /[A-ZА-ЯЁ]/.test(ch) ? 7.6
  : 6.3
const labelWidth = (s: string, size = 12, isBold = true) => (([...s].reduce((w, ch) => w + glyphW(ch), 0) * size) / 12) * (isBold ? 1 : 0.96) * 1.06
// a label cut to width, as labelWidth measures it, then given an ellipsis; at least three characters stay. It drops
// whole grapheme clusters, so an emoji is never split into a lone half (which shows as "�" and breaks the picture's
// encoding), and takes each one's width off as it goes, so a long label costs one pass and not one measure a letter
const fitLabel = (s: string, width: number, size = 12, isBold = true) => {
  if (labelWidth(s, size, isBold) <= width) return s
  const scale = (size / 12) * (isBold ? 1 : 0.96) * 1.06
  const parts = clusters(s).map(c => ({ c, w: [...c].reduce((sum, ch) => sum + glyphW(ch), 0) * scale }))
  let w = parts.reduce((sum, x) => sum + x.w, 0)
  let n = parts.length
  // the ellipsis takes its own room, so the cut label with it still fits
  const room = width - glyphW('…') * scale
  while (n > 3 && w > room) w -= parts[--n]?.w ?? 0
  return n === parts.length ? s : parts.slice(0, n).map(x => x.c).join('').trimEnd() + '…'
}
// the text without its last grapheme cluster, for the cuts measured with textWidth
const dropLast = (s: string) => clusters(s).slice(0, -1).join('')
// a strip's text (11.5 px, regular) cut so that it ends, ellipsis and all, within width. Measured both ways and the
// wider taken: textWidth reads Korean and full-width letters as Latin, labelWidth knows them
const stripW = (s: string) => Math.max(textWidth(s, 6.2), labelWidth(s, 11.5, false))
const fitStrip = (s: string, width: number) => {
  if (stripW(s) <= width) return s
  let cut = s
  while (cut.length > 4 && stripW(cut + '…') > width) cut = dropLast(cut)
  return cut.trimEnd() + '…'
}

const ICON_PATH: Partial<Record<PlanState, string>> = {
  needs_input: 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01',
  error: 'M18 6 6 18M6 6l12 12',
  done: 'M20 6 9 17l-5-5',
}

// how long each finished step took (from the previous finish, or the plan's start) and each finished stage
function stepTimes(p: Plan): { steps: Map<PlanStep, number>; stages: (number | undefined)[] } {
  const ends = p.stages.flatMap(s => s.steps).flatMap(st => (st.doneAt === undefined ? [] : [st.doneAt])).sort((a, b) => a - b)
  const startOf = (at: number) => Math.max(p.startedAt, ...ends.filter(t => t < at))
  const steps = new Map<PlanStep, number>()
  const stages = p.stages.map(s => {
    for (const st of s.steps) if (st.doneAt !== undefined) steps.set(st, st.doneAt - startOf(st.doneAt))
    const times = s.steps.map(st => st.doneAt)
    if (times.some(t => t === undefined)) return undefined
    const done = times as number[]
    return Math.max(...done) - Math.min(...done.map(startOf))
  })
  return { steps, stages }
}

// the 2 px dots of one look go into one path: a fraction of the markup of a rect each, and one node instead of thousands
function addDot(dots: Map<string, string>, cls: string, x: number, y: number) {
  dots.set(cls, `${dots.get(cls) ?? ''}M${x} ${y}h2v2h-2z`)
}

// the fill is a still grid of 2 px dots, 3 px apart in 7 rows, and brightness streams over it from the head towards
// the start the way it does on Claude Code's effort slider: a wave of a few brightness steps scrolls left one column
// per step, and every dot flickers on its own, stepping up and back down to the grid. It is all patterns and masks,
// so the picture is the same size at any width
const STREAM_COLS = 233 // the wave's pattern in columns, prime and long, so its loop does not show
const STREAM_SPEED = 20 // columns a second; a bar at rest (waiting, failed, done) streams at half that
const STREAM_LEVELS = [0.3, 0.37, 0.44, 0.51] // the grid's brightness at each step of the wave
const FLICKER_TILE = 173 // columns the flicker classes are dealt over, every dot in exactly one
const FLICKER_CLASSES = 24
const FLICKER_LIFTS = [0, 0.35, 0.6, 0.9]
// [share of the fill, opacity]: the grid fades in from nothing at the start to full at two thirds; the flicker fades in
// later and steeper, so it sparkles at the head and thins out on its way to the start
const STREAM_FADE: [number, number][] = [[0, 0], [0.67, 1], [1, 1]]
const FLICKER_FADE: [number, number][] = [[0, 0], [0.15, 0], [0.5, 0.45], [0.8, 0.9], [1, 1]]
// mixed better than hash for the few hundred values the stream takes: with it the wave comes out as it was measured
// against the slider
const streamHash = (a: number, b: number, k: number) => {
  let x = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(k, 1442695041)) | 0
  x = Math.imul(x ^ (x >>> 13), 1274126177)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}
// the wave: noise over STREAM_COLS columns (wrapping), smoothed to blobs a few columns wide and cut into steps. Drawn
// as one stroke per step through its runs of columns, the full height of the track
const STREAM_WAVE = (() => {
  const raw = Array.from({ length: STREAM_COLS }, (_, i) => streamHash(i, 0, 5))
  const smooth = raw.map((_, i) => {
    let sum = 0
    let weight = 0
    for (let d = -5; d <= 5; d++) {
      const k = Math.exp(-(d * d) / 12.5)
      sum += (raw[(i + d + STREAM_COLS) % STREAM_COLS] ?? 0) * k
      weight += k
    }
    return sum / weight
  })
  const lo = Math.min(...smooth)
  const hi = Math.max(...smooth)
  const steps = smooth.map(v => Math.min(STREAM_LEVELS.length - 1, Math.floor(((v - lo) / (hi - lo)) * STREAM_LEVELS.length)))
  const runs = STREAM_LEVELS.map((level, l) => {
    let d = ''
    let end = -1
    for (let i = 0; i < steps.length; ) {
      let j = i
      while (j < steps.length && steps[j] === steps[i]) j++
      if (steps[i] === l) {
        d += `${end < 0 ? `M${i * 3} ${TRACK_H / 2}` : `m${(i - end) * 3} 0`}h${(j - i) * 3}`
        end = j
      }
      i = j
    }
    return d ? `<path stroke-opacity="${level}" d="${d}"/>` : ''
  })
  return `<g stroke="#fff" stroke-width="${TRACK_H}">${runs.join('')}</g>`
})()
// the flicker: each class a pattern of its dots over the tile, and a timeline of lifts (a random walk over
// FLICKER_LIFTS, each held 50 to 300 ms, back at the grid now and then) of its own length and start. Every time in
// it is a whole number of the wave's 50 ms steps: a change anywhere in the picture redraws all of it, and on one beat
// the 24 classes and the wave redraw it 20 times a second instead of at nearly every frame (half the CPU)
const FLICKER_TICK = 0.05
const FLICKER = (() => {
  const of = Array.from({ length: 7 }, (_, r) => Array.from({ length: FLICKER_TILE }, (_, c) => Math.floor(streamHash(c, r, 302) * FLICKER_CLASSES)))
  return Array.from({ length: FLICKER_CLASSES }, (_, k) => {
    let d = ''
    let last: [number, number] | null = null
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < FLICKER_TILE; c++) {
        if (of[r]?.[c] !== k) continue
        d += `${last ? `m${c * 3 - last[0]} ${r * 3 - last[1]}` : `M${c * 3} ${r * 3}`}h2v2h-2z`
        last = [c * 3, r * 3]
      }
    }
    // in ticks; a frame that would hold the level it already has is left out
    const length = Math.round((2.3 + 2.4 * streamHash(k, 1, 11)) / FLICKER_TICK)
    const frames: string[] = []
    let level = 0
    let shown = -1
    for (let t = 0, i = 0; t < length - 1; i++) {
      if (level !== shown) frames.push(`${+((t / length) * 100).toFixed(3)}%{opacity:${FLICKER_LIFTS[level]}}`)
      shown = level
      t += Math.max(1, Math.round((0.07 + 0.23 * streamHash(k, i, 13)) / FLICKER_TICK))
      const u = streamHash(k, i, 15)
      level = u < 0.4 ? Math.max(0, level - 1) : u < 0.8 ? Math.min(3, level + 1) : 0
    }
    const css = `.q${k}{opacity:0;animation:q${k} ${(length * FLICKER_TICK).toFixed(2)}s step-end infinite;animation-delay:calc(var(--f) - ${(Math.round(streamHash(k, 2, 16) * length) * FLICKER_TICK).toFixed(2)}s)}@keyframes q${k}{${frames.join('')}}`
    return { d, css }
  })
})()
const FLICKER_CSS = FLICKER.map(f => f.css).join('')
// the twinkle option in /config (#23). Off, the fill stands still as reduce motion draws it, the flicker left out and
// the wave's bands kept where they start, and the strips' dots and the terminal fill hold their middle brightness; the
// clocks, the glides and the agents' status dots still move
let isTwinkling = true

// the engine refuses the whole band, every bar in it, when one picture's source passes 131072 characters. A plan of
// hundreds of steps would get there through its marks and their hover tips (a few pixels apart they only cover each
// other anyway), so past a share of that each is thinned. Stage boundaries go first, as they give the track its
// shape and name the stages; the step marks fill what is left, kept only so far apart along the track. Picking by
// index would line up with regular stage sizes and drop every stage at once
const MARKS_BUDGET = 40_000
const TIPS_BUDGET = 100_000
type Mark<T> = { x: number; isStage: boolean; item: T }
function thin<T>(marks: Mark<T>[], size: (item: T) => number, budget: number): T[] {
  const sizeOf = (m: Mark<T>) => size(m.item)
  if (marks.reduce((n, m) => n + sizeOf(m), 0) <= budget) return marks.map(m => m.item)
  const keep = new Set<Mark<T>>()
  let used = 0
  // every so many, spread evenly, of the marks that fit only in part
  const spread = (list: Mark<T>[], room: number) => {
    const every = Math.max(1, Math.ceil(list.reduce((n, m) => n + sizeOf(m), 0) / Math.max(1, room)))
    list.forEach((m, i) => {
      if (i % every !== 0 || used + sizeOf(m) > budget) return
      used += sizeOf(m)
      keep.add(m)
    })
  }
  spread(marks.filter(m => m.isStage), budget)
  const steps = marks.filter(m => !m.isStage)
  const room = budget - used
  const fits = steps.length === 0 ? 0 : Math.floor(room / (steps.reduce((n, m) => n + sizeOf(m), 0) / steps.length))
  const span = (marks.at(-1)?.x ?? 0) - (marks[0]?.x ?? 0)
  const gap = fits > 0 ? span / fits : Infinity
  let last = -Infinity
  for (const m of marks) {
    if (keep.has(m)) last = m.x
    else if (!m.isStage && m.x - last >= gap && used + sizeOf(m) <= budget) {
      used += sizeOf(m)
      keep.add(m)
      last = m.x
    }
  }
  return marks.filter(m => keep.has(m)).map(m => m.item)
}

// last drawn head position per plan, so a redraw glides from where the bar was; from and at are the glide that led
// there (from === x when it stood), so a redraw before it has run keeps it going instead of drawing it arrived
const lastHead = new Map<string, { W: number; x: number; from: number; at: number }>()
// where each bar's wave got to (cols, in columns) when it last changed speed (at): a bar coming to rest, or set going
// again, streams on from there at its new speed. Timed from the start at the new speed instead, the wave would jump to
// wherever that speed had brought it
const waveFrom = new Map<string, { start: number; speed: number; at: number; cols: number }>()

// the track draws in a sandboxed frame (for hover); its page must stay see-through in either theme
const SEE_THROUGH = '<style>:root,html,body{background:transparent!important;color-scheme:light dark;margin:0;overflow:hidden}svg{display:block}</style>'

// a clock that counts in the frame by itself, so the drawing never has to be redrawn each second (a redraw
// reloads the frame and everything in it blinks): each digit is a reel of its figures behind a one-line window,
// stepped by a CSS animation whose negative delay is the time already run. Plain SVG, since the host's frame
// drops foreignObject. {{T:start}} becomes those seconds on every draw (liveSource)
const CLOCK_W = 48 // "59m 59s"
const LINE = 16
const CLOCK_CSS = `.ckt{font-variant-numeric:tabular-nums}
.rs1{animation:r10 10s steps(10) var(--d) infinite}.rs10{animation:r6 60s steps(6) var(--d) infinite}
.cc{animation:cc 36000s linear var(--d) both}@keyframes cc{0%,.1666%{transform:translateX(-13.5px)}.1667%,1.6666%{transform:translateX(-3.25px)}1.6667%,9.9999%{transform:none}10%,99.9999%{transform:translateX(-4.25px)}100%{transform:translateX(-.75px)}}
.rm1{animation:r10 600s steps(10) var(--d) infinite}.rm10{animation:r10 6000s steps(10) var(--d) infinite}.rmm{animation:hm 60s steps(1,end) var(--d) both}
.rm6{animation:r6 3600s steps(6) var(--d) infinite}.rh1{animation:r10 36000s steps(10) var(--d) infinite}.rh10{animation:r10 360000s steps(10) var(--d) infinite}
.ph1{animation:ho 3600s steps(1,end) var(--d) both}.ph2{animation:hm 3600s steps(1,end) var(--d) both}
@keyframes r10{to{transform:translateY(-${LINE * 10}px)}}@keyframes r6{to{transform:translateY(-${LINE * 6}px)}}@keyframes hm{from{opacity:0}to{opacity:1}}@keyframes ho{from{opacity:1}to{opacity:0}}`

// x is the clock's left edge, top the window's top. Under an hour it reads "12m 05s", the minutes part hidden for
// the first minute; from an hour on "1h 05m", as elapsed() writes a finished time, up to 99h
function liveClock(x: number, top: number, start: number, cls: string, textCls: string, isCentered = false): string {
  const base = top + 12
  const reel = (cx: number, figures: string[], reelCls: string) =>
    `<g class="${reelCls}"><text class="${textCls} ckt" text-anchor="middle">${figures
      .map((f, i) => `<tspan x="${cx.toFixed(1)}" y="${base + i * LINE}">${f}</tspan>`)
      .join('')}</text></g>`
  const unit = (ux: number, label: string) => `<text x="${ux.toFixed(1)}" y="${base}" class="${textCls}">${label}</text>`
  const digits = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']
  const tens = ['', ...digits.slice(1)]
  const id = `ck${start}x${Math.round(x)}y${Math.round(top)}`
  const minutes =
    `<g class="ph1"><g class="rmm">${reel(x + 3.5, tens, 'rm10')}${reel(x + 10.5, digits, 'rm1')}${unit(x + 14, 'm')}</g>` +
    `${reel(x + 31, digits.slice(0, 6), 'rs10')}${reel(x + 38, digits, 'rs1')}${unit(x + 41.5, 's')}</g>`
  // "h" is narrower than "m", so the minutes sit 3 px nearer to it than the seconds sit to "m": the same space between
  // the parts, and the face's wide "m" ends about where the other face's "s" does
  const hours =
    `<g class="ph2">${reel(x + 3.5, tens, 'rh10')}${reel(x + 10.5, digits, 'rh1')}${unit(x + 14, 'h')}` +
    `${reel(x + 28, digits.slice(0, 6), 'rm6')}${reel(x + 35, digits, 'rm1')}${unit(x + 38.5, 'm')}</g>`
  // the window only has to hide the reels' other figures above and below; sideways it leaves room past the clock's
  // right edge for a wider face than Segoe UI (SF Pro), whose last letter would otherwise be cut
  return (
    `<style>.${id}{--d:-{{T:${start}}}s}</style><g class="${cls} ${id}"><clipPath id="${id}"><rect x="${(x - 2).toFixed(1)}" y="${top}" width="${CLOCK_W + 10}" height="${LINE}"/></clipPath>` +
    `<g clip-path="url(#${id})"${isCentered ? ' class="cc"' : ''}>${minutes}${hours}</g></g>`
  )
}

// the desktop rebuilds a strip's picture on every redraw of the band, another plugin's invalidate included, so a
// source reused from an earlier draw would restart its clocks at that draw's offset (issue #6): the offset is
// taken from now on every draw. To the millisecond: a glide is steepest at its start, where a tenth of a second
// is up to 40% of the way, so a picture rebuilt there at a rounded offset set the pill back and sent it on again
function liveSource(template: string, now: number): string {
  return template.replace(/\{\{T:(\d+)\}\}/g, (_, t: string) => Math.max(0, (now - Number(t)) / 1000).toFixed(3))
}

// SMIL runs whatever CSS says, so prefers-reduced-motion alone cannot stop a glide or a colour flow: an element that
// moves is drawn twice, the moving copy (class mv) hidden under reduced motion and a still one (sv), shown only then,
// in its place. draw gets the animation to put in the element and the class to give it
const withStill = (draw: (anim: string, cls: string) => string, anim: string) => (anim ? draw(anim, 'mv') + draw('', 'sv') : draw('', ''))
const classAttr = (cls: string) => (cls ? ` class="${cls}"` : '')
const STILL_CSS = '.sv{display:none}'
const STILL_REDUCED = '.mv{display:none}.sv{display:inline}'

// a bar is drawn three times: the track itself as a plain picture, cheap for the desktop to rebuild whenever anything
// redraws; the pill's clock, a plain picture too, that the desktop shows while the pointer is over the track; and a
// see-through layer on top for the checkpoint times. That layer needs an interactive frame, and the desktop rebuilds
// such frames on every redraw of the band; empty until hovered, the rebuild is invisible. The clock is no part of it:
// a frame built anew under a still pointer is not hovered until the pointer moves, so the clock went out on every
// redraw (the footer's figure, once a second while a response streams), where the desktop's own hover holds. All
// three at one width are reused until what they show of the plan changes
type Track = { base: string; overlay: string; clock: string }
// the desktop rebuilds the picture when anything near it redraws (the footer's figure, a strip), and a rebuilt glide
// would play again from the start, the pill jumping back to where it was. So the glide begins where its time has got
// to ({{T:moved}} becomes the seconds since the move on every draw, liveSource), and once it has run the bar is drawn
// standing at its place. A rebuild from the very same source starts that source's glide over, whatever its offset:
// the engine hands back its last answer when the desktop asks again with nothing the band read changed, which it does
// as the model starts to answer after a tool call, some .5 s after the move. So the glide is short and the standing
// picture is asked for before it ends: from PICTURE_STAND_MS on, with the pill all but there, a draw is standing,
// and the gliding source is current for as short a time as the desktop takes to draw the band again. The desktop
// shows a picture some .1 s after it is drawn and the standing one as late, so it lands about where the glide
// stands then: a step of 1-2% of the way, where at .2 s it was 5%
const PICTURE_GLIDE_MS = 300
const PICTURE_STAND_MS = 250
// a bar that glided is drawn once more as the glide ends, standing: with nothing else to redraw it (a finished bar, the
// turn over) the desktop would keep the gliding picture, and play it again from the old place whenever it rebuilds it.
// One timer at a time, when the first glide or morph still under way is over; a draw then queues the next. One due
// sooner than the timer waiting takes its place, else a later end queued first would hold the earlier picture on
let settleDue = 0
let settling: { cancel: () => void } | null = null
function settleBy($: EngineInterface, at: number, now: number) {
  if (at <= now || (settleDue > now && settleDue <= at)) return
  settleDue = at
  // the timer it takes the place of would only draw the band once more for nothing
  settling?.cancel()
  settling = $.clock.after(at - now, () => {
    settleDue = 0
    settling = null
    void update($, tick, n => n + 1).catch(() => {})
  })
}
// kept per bar id with what the track shows of the plan: $.state hands back a fresh copy on every read, so a plan
// object is never seen twice and could not key the drawings itself
const drawn = new Map<string, { sig: string; W: number; color: string; track: Track; glideUntil: number }>()
const trackSig = (p: Plan, now: number) => JSON.stringify([p.state, p.startedAt, p.endedAt, p.stages, shownProgress(p, now).frac, shownProgress(p, now).marks.map(m => Math.round(m * 100)), pillText(p, now)])

// how far each bar is, as last worked out: kept for PROGRESS_MS, so a redraw in between draws the same picture, and in
// whole percents. It never goes back while the bar's steps stay the same (a step running over its time would pull it)
const PROGRESS_MS = 5000
const sigs = new WeakMap<Plan, string>()
function sigOf(p: Plan): string {
  const known = sigs.get(p)
  if (known !== undefined) return known
  const atWork = (p.agents ?? []).filter(a => isLiveLook(lookOf(a)))
  const sig = JSON.stringify([p.state, p.startedAt, p.pausedAt ?? null, p.scout?.left ?? null, p.scout?.whole ?? null, p.stages.map(s => s.steps.map(st => [st.title, st.status])), atWork.map(a => [a.id, a.startedAt, a.told?.at ?? null])])
  sigs.set(p, sig)
  return sig
}
const progressed = new Map<string, { sig: string; list: string; key: string; at: number; value: Progress }>()
function shownProgress(p: Plan, now: number): Progress {
  const isBatch = p.id === AGENTS
  // a frame asks for the same bar object several times, thirty times a second
  const sig = sigOf(p)
  const held = progressed.get(p.id)
  if (held?.sig === sig && now - held.at < PROGRESS_MS && now >= held.at) return held.value
  // its place too: two steps may have the same words
  const key = isBatch ? '' : `${p.stages.flatMap(s => s.steps).filter(st => isFinished(st.status)).length} ${currentKey(p)}`
  // the batch's steps are its agents, put in another order as they end
  // a finished bar opened again starts below its 100 %
  const list = JSON.stringify([p.startedAt, p.state === 'done', isBatch ? titlesOf(p).sort() : titlesOf(p)])
  const raw = progressOf(p, now)
  const whole = (f: number) => Math.floor(f * 100) / 100
  const value = isTimed(p) || isBatch ? heldAt(raw, Math.max(whole(raw.frac), held?.list === list ? held.value.frac : 0)) : raw
  if (value.step) value.step = { ...value.step, frac: Math.max(whole(value.step.frac), held?.list === list && held.key === key ? (held.value.step?.frac ?? 0) : 0) }
  const isSame = held?.list === list
  value.left = steadyLeft(value.left, isSame ? held.value.left : null)
  // the last step ends with the bar
  const isLast = p.stages.flatMap(s => s.steps).filter(st => !isFinished(st.status)).length === 1
  if (value.step) value.step.left = isLast ? (value.left ?? 0) : Math.min(value.left ?? Infinity, steadyLeft(value.step.left, isSame && held.key === key ? (held.value.step?.left ?? null) : null) ?? 0)
  progressed.set(p.id, { sig, list, key, at: now, value })
  return value
}
// how far an agent is, kept and held the same way; one that failed stands where it was, a resting one has no share
const lanes = new Map<string, { sig: string; startedAt: number; at: number; value: Share | null }>()
function shownShare(a: AgentRun, now: number): Share | null {
  const look = lookOf(a)
  const sig = JSON.stringify([look, a.startedAt, a.told?.at ?? null])
  const held = lanes.get(a.id)
  if (held?.sig === sig && now - held.at < PROGRESS_MS && now >= held.at) return held.value
  const before = held?.startedAt === a.startedAt ? held.value : null
  const raw = look === 'error' ? (before ?? { frac: 0, left: 0 }) : agentShare(a, now)
  const value = raw && { left: steadyLeft(raw.left, before?.left ?? null) ?? 0, frac: Math.max(Math.floor(raw.frac * 100) / 100, before?.frac ?? 0) }
  lanes.set(a.id, { sig, startedAt: a.startedAt, at: now, value })
  return value
}
// the pill of a bar with a time to tell holds its share too, so the figure beside the title is left out there
const hasShareInPill = (p: Plan, now: number) => leftLabel(p, now) !== ''
// what a bar says of its time; only while it is at work or waits
const leftLabel = (p: Plan, now: number) => (p.state === 'running' || p.state === 'needs_input' ? leftText(shownProgress(p, now).left) : '')
// the words of the pill that rides at the head of a bar's fill: the time left and the share done ("~13m 41%"), the time it took once done.
// Where there is no time to tell (a plan's bar, a failed one) its place in the count. What is worked on has a line of its
// own under the bar, and that it waits for the person stands beside the title
function pillText(p: Plan, now: number): string {
  if (p.state === 'done') return p.endedAt ? elapsed(p.endedAt - p.startedAt) : 'Done'
  const w = atHead(p)
  if (hasShareInPill(p, now)) return `${leftLabel(p, now).replace(' left', '')} ${percent(p, now)}%`
  return `${Math.min(w.total, w.pos + (p.id === AGENTS ? 0 : 1))} of ${w.total}`
}
// a bar at work has a line of its own for the step being worked on, under the bar and over its agents
const hasSection = (p: Plan) => tuned().flags.stepLine && p.id !== AGENTS && (p.state === 'running' || p.state === 'needs_input') && currentKey(p) !== ''
// the counts beside a bar's title: "2 of 7 steps · 3 agents at work"
function countsText(p: Plan): string {
  const steps = p.stages.flatMap(s => s.steps)
  const all = p.agents ?? []
  const atWork = all.filter(a => isLiveLook(lookOf(a))).length
  if (p.id === AGENTS) return [all.some(a => lookOf(a) === 'done' || lookOf(a) === 'error') ? hiddenText(all) : '', atWork > 0 ? `${atWork} at work` : ''].filter(Boolean).join(' · ')
  return `${steps.filter(st => isFinished(st.status)).length} of ${plural(steps.length, 'step')}${atWork > 0 ? ` · ${plural(atWork, 'agent')} at work` : ''}`
}
const share = (f: number) => `${Math.min(100, Math.round(f * 100))}%`
// an agent as its row names it: Haiku's title once there is one; a teammate keeps the name it is spoken to by
const named = (a: AgentRun): AgentRun => (a.short ? { ...a, title: a.kind === 'teammate' ? `${a.title}: ${a.short}` : a.short } : a)

function trackSvg(p: Plan, W: number, now: number): Track {
  const cached = drawn.get(p.id)
  const sig = trackSig(p, now)
  const color = planColor(p)
  if (cached?.sig === sig && cached.W === W && cached.color === color && (cached.glideUntil === 0 || now < cached.glideUntil)) return cached.track
  const track = drawTrack(p, W, now)
  const glideUntil = track.base.includes('<animateTransform') ? (lastHead.get(p.id)?.at ?? now) + PICTURE_STAND_MS : 0
  drawn.set(p.id, { sig, W, color, track, glideUntil })
  return track
}

function drawTrack(p: Plan, W: number, now = 0): Track {
  const H = TRACK_H
  const w = atHead(p)
  const done = p.state === 'done'
  // the fill is exactly the share done: a fresh plan starts empty
  const { frac, marks: ends } = shownProgress(p, now)
  const fx = frac * W
  const key = p.id
  // a resize redraws at once: a head drawn at another width would glide in from the wrong place
  const last = lastHead.get(key)
  // drawn again on its way to the same place (an agent's event, any redraw), the glide goes on from where it began,
  // its begin offset putting the pill where its time has got to
  const isGliding = last?.W === W && Math.abs(last.x - fx) <= 0.5 && now < last.at + PICTURE_STAND_MS
  const from = isGliding ? last.from : last?.W === W ? last.x : fx
  const at = isGliding ? last.at : now
  lastHead.set(key, { W, x: fx, from, at })

  const acc = hex(planColor(p))
  const light = mix(acc, [255, 255, 255], 0.32)
  const ease = 'calcMode="spline" keyTimes="0;1" keySplines=".2 .8 .2 1"'
  const glide = Math.abs(from - fx) > 0.5

  // the stream (STREAM_WAVE, FLICKER) over the fill, drawn as far as the fill reaches during a glide back. Its fades run
  // along the fill; the wave's mask is a pattern longer than that, so its slide never uncovers the end
  const span = Math.max(fx, from)
  const speed = p.state === 'running' ? STREAM_SPEED : STREAM_SPEED / 2
  const was = waveFrom.get(key)
  const wave =
    was?.start !== p.startedAt ? { start: p.startedAt, speed, at: p.startedAt, cols: 0 }
    : was.speed === speed ? was
    : // a whole column: the wave's delay (cols / speed) then stays on the flicker's 50 ms beat, one redraw rate for both
      { start: p.startedAt, speed, at: now, cols: Math.round(was.cols + (Math.max(0, now - was.at) / 1000) * was.speed) % STREAM_COLS }
  waveFrom.set(key, wave)
  const fadeMask = (id: string, stops: [number, number][]) =>
    `<linearGradient id="${id}g" x1="0" x2="${fx.toFixed(1)}" gradientUnits="userSpaceOnUse">${stops.map(([at, o]) => `<stop offset="${at}" stop-color="#fff" stop-opacity="${o}"/>`).join('')}</linearGradient>` +
    `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#${id}g)"/></mask>`
  // without the twinkle the flicker goes as a whole: its dots get their resting opacity from its stylesheet alone, so
  // patterns left without it would draw every one of them bright
  const streamDefs =
    fadeMask('fade', STREAM_FADE) +
    (isTwinkling ? fadeMask('kfade', FLICKER_FADE) : '') +
    `<pattern id="dg" width="3" height="3" y="1" patternUnits="userSpaceOnUse"><rect width="2" height="2" fill="${rgb(light)}"/></pattern>` +
    `<pattern id="wp" width="${STREAM_COLS * 3}" height="${H}" patternUnits="userSpaceOnUse">${STREAM_WAVE}</pattern>` +
    `<mask id="wave" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect class="wm" width="${(span + STREAM_COLS * 3 + 3).toFixed(1)}" height="${H}" fill="url(#wp)"/></mask>` +
    (isTwinkling ? FLICKER.map((f, k) => `<pattern id="fp${k}" width="${FLICKER_TILE * 3}" height="21" y="1" patternUnits="userSpaceOnUse"><path class="q${k}" fill="${rgb(light)}" d="${f.d}"/></pattern>`).join('') : '')
  const stream =
    `<g mask="url(#fade)"><g mask="url(#wave)"><rect width="${span.toFixed(1)}" height="21" fill="url(#dg)"/></g></g>` +
    (isTwinkling ? `<g mask="url(#kfade)">${FLICKER.map((_, k) => `<rect width="${span.toFixed(1)}" height="${H}" fill="url(#fp${k})"/>`).join('')}</g>` : '')

  const took = stepTimes(p)
  const markList: Mark<string>[] = []
  const zoneList: Mark<{ hit: string; tip: string; rule: string }>[] = []
  let k = 0
  p.stages.forEach((s, i) => {
    s.steps.forEach((_, j) => {
      if (k > 0) {
        const x = (ends[k - 1] ?? k / w.total) * W
        const isStage = j === 0
        // a stage boundary is a short capsule, a step a dot; bright once passed. On a light page both would fade into
        // the track, so there the stylesheet darkens them by class
        const passed = x < fx - 1
        const fill = passed ? rgb(mix(light, [255, 255, 255], 0.45)) : '#A8A69E'
        const opacity = passed ? (isStage ? 0.95 : 0.8) : isStage ? 0.9 : 0.8
        const cls = passed ? 'mp' : 'ma'
        markList.push({
          x,
          isStage,
          item: isStage
            ? `<rect class="${cls}" x="${(x - 1.5).toFixed(1)}" y="${(H - 10) / 2}" width="3" height="10" rx="1.5" fill="${fill}" opacity="${opacity}"/>`
            : `<circle class="${cls}" cx="${x.toFixed(1)}" cy="${H / 2}" r="1.4" fill="${fill}" opacity="${opacity}"/>`,
        })
        const before = p.stages[isStage ? i - 1 : i]
        const ended = isStage ? before?.steps[before.steps.length - 1] : s.steps[j - 1]
        // a mark the bar has reached names what ended there (and how long it took); one still ahead names what starts
        // there, so a name far up the track does not read as the stage the bar is in
        const label = k <= w.pos ? (isStage ? (before?.name ?? '') : (ended?.title ?? '')) : isStage ? s.name : (s.steps[j]?.title ?? '')
        const ms = isStage ? took.stages[i - 1] : took.steps.get(ended as PlanStep)
        const full = ms === undefined || k > w.pos ? label : `${label} · ${elapsed(ms)}`
        // a tip never runs past the track: a long title is shortened to fit
        const text = fitLabel(full, W - 16, 11, false)
        const tw = Math.min(W, labelWidth(text, 11, false) + 16)
        const tx = Math.max(0, Math.min(W - tw, x - tw / 2))
        zoneList.push({
          x,
          isStage,
          item: {
            hit: `<rect class="h${k}" x="${(x - 5).toFixed(1)}" width="10" height="${H}" fill="#000" fill-opacity="0"/>`,
            tip: `<g class="tp p${k}"><rect x="${tx.toFixed(1)}" y="2" width="${tw.toFixed(1)}" height="${H - 4}" rx="${(H - 4) / 2}" fill="#1F1E1D" fill-opacity=".94"/><text x="${(tx + tw / 2).toFixed(1)}" y="${H / 2 + 3.8}" text-anchor="middle" class="tt">${esc(text)}</text></g>`,
            rule: `.h${k}:hover~.p${k}`,
          },
        })
      }
      k++
    })
    void i
  })
  const marks = thin(markList, m => m.length, MARKS_BUDGET).join('')
  const zones = thin(zoneList, z => z.hit.length + z.tip.length + z.rule.length + 1, TIPS_BUDGET)
  const hits = zones.map(z => z.hit).join('')
  const tips = zones.map(z => z.tip).join('')
  const tipRules = zones.map(z => z.rule)

  // knob: a pill with the time left, or a round dot with the stage number when narrow
  const isNarrow = W < NARROW
  const color = planColor(p)
  const icon = ICON_PATH[p.state]
  const single = p.stages.length === 1
  const number = single ? w.step : w.stage + 1
  let knob = ''
  let timePill = ''
  let kw = H
  if (isNarrow) {
    const label = done ? '' : String(number)
    knob = `<circle cx="0" cy="${H / 2}" r="${H / 2}" fill="${color}"/>${
      done ? `<path d="${ICON_PATH.done}" transform="translate(-6 5) scale(.5)" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` : `<text x="0" y="${H / 2 + 4.2}" text-anchor="middle" class="kt">${label}</text>`
    }`
  } else {
    const shown = pillText(p, now)
    const iconW = icon ? 16 : 0
    // a running pill is wide enough for its clock too, so the hover swap does not change its size
    const textW = done ? labelWidth(shown) : Math.max(labelWidth(shown), CLOCK_W)
    const contentW = iconW + textW
    kw = Math.round(20 + contentW)
    const left = -contentW / 2
    const mid = left + iconW + textW / 2
    knob = `<rect x="${-kw / 2}" y="0" width="${kw}" height="${H}" rx="${H / 2}" fill="${color}"/>`
    if (icon) knob += `<path d="${icon}" transform="translate(${left.toFixed(1)} 5) scale(.5)" fill="none" stroke="${INK}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>`
    knob += `<text x="${mid.toFixed(1)}" y="${H / 2 + 4.2}" text-anchor="middle" class="kt">${esc(shown)}</text>`
    // hovering the track lays a copy of the pill over it, the time left giving way to the time the plan has run so far
    if (!done) {
      const face = `<rect x="${-kw / 2}" y="0" width="${kw}" height="${H}" rx="${H / 2}" fill="${color}"/>${
        icon ? `<path d="${icon}" transform="translate(${left.toFixed(1)} 5) scale(.5)" fill="none" stroke="${INK}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>` : ''
      }`
      timePill = `${face}${liveClock(mid - CLOCK_W / 2, 3, p.startedAt, 'kc0', 'kt', true)}`
    }
  }
  const clampX = (x: number) => Math.max(kw / 2, Math.min(W - kw / 2, x))
  const kx = clampX(fx)
  const kFrom = clampX(from)

  // the desktop rebuilds the picture whenever something near it redraws, which starts its animations over: every one
  // is set back by the time since the plan started ({{T}}, liveSource), so a rebuild picks the stream up where it was
  // instead of jumping back. The wave moves one column at a time (steps), as the slider's does, timed from its last
  // change of speed (waveFrom) and set on by the columns it had gone by then
  const motion = `svg{--f:-{{T:${Math.round(p.startedAt)}}}s;--w:-{{T:${Math.round(wave.at)}}}s}
.wm{animation:wm ${(STREAM_COLS / speed).toFixed(2)}s steps(${STREAM_COLS}) infinite;animation-delay:calc(var(--w) - ${(wave.cols / speed).toFixed(2)}s)}
@keyframes wm{to{transform:translateX(-${STREAM_COLS * 3}px)}}
${FLICKER_CSS}
`
  const style = `<style>
${isTwinkling ? motion : ''}.kt{font:500 12px 'Anthropic Sans',ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;fill:${INK}}
@media (prefers-color-scheme:light){.mp{fill:${rgb(mix(acc, [0, 0, 0], 0.3))};opacity:1}.ma{fill:${SCHEMES.light.gutter};opacity:1}}
${STILL_CSS}@media (prefers-reduced-motion:reduce){.wm,[class^="q"]{animation:none}${STILL_REDUCED}}
</style>`
  const hoverStyle = `<style>
.tp{opacity:0;transition:opacity .12s;pointer-events:none}${tipRules.length ? `${tipRules.join(',')}{opacity:1}` : ''}
.tt{font:400 11px 'Anthropic Sans',ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;fill:#F0EEFC}
.kb,rect[class^="h"]{cursor:pointer}
</style>`
  // a glide drawn again later starts that much into its run, or past its end, standing where it went
  const begin = `begin="-{{T:${Math.round(at)}}}s"`
  const dur = `dur="${PICTURE_GLIDE_MS / 1000}s"`
  const glideFill = glide ? `<animate attributeName="width" from="${from.toFixed(1)}" to="${fx.toFixed(1)}" ${dur} ${begin} ${ease} fill="freeze"/>` : ''
  const glideKnob = glide ? `<animateTransform attributeName="transform" type="translate" from="${kFrom.toFixed(1)} 0" to="${kx.toFixed(1)} 0" ${dur} ${begin} ${ease} fill="freeze"/>` : ''

  // a gliding pill is written once and shown by reference in both copies, so its words are not in the picture twice
  const place = `transform="translate(${kx.toFixed(1)} 0)"`
  const pill = glideKnob
    ? `<defs><g id="kn">${knob}</g></defs><g class="mv" ${place}>${glideKnob}<use href="#kn"/></g><use class="sv" href="#kn" ${place}/>`
    : `<g ${place}>${knob}</g>`

  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`
  const base = `${open}${style}
<defs><clipPath id="pill"><rect width="${W}" height="${H}" rx="${H / 2}"/></clipPath><clipPath id="fill">${withStill((anim, cls) => `<rect${classAttr(cls)} width="${fx.toFixed(1)}" height="${H}">${anim}</rect>`, glideFill)}</clipPath>
<linearGradient id="base" x1="0" x2="${fx.toFixed(1)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${rgb(acc)}" stop-opacity=".05"/><stop offset="1" stop-color="${rgb(acc)}" stop-opacity=".33"/></linearGradient>
${streamDefs}</defs>
<g clip-path="url(#pill)"><rect width="${W}" height="${H}" fill="#808080" fill-opacity=".16"/>
<g clip-path="url(#fill)"><rect width="${fx.toFixed(1)}" height="${H}" fill="url(#base)"/>${stream}</g>${marks}</g>
${pill}</svg>`
  // the hover layer: checkpoint areas under a running pill's place, so the pill wins where they meet; tips on top
  const pillArea = timePill ? `<rect class="kb" x="${(kx - kw / 2).toFixed(1)}" y="0" width="${kw}" height="${H}" fill="#000" fill-opacity="0"/>` : ''
  const overlay = `${open}${SEE_THROUGH}${hoverStyle}${hits}${pillArea}${tips}</svg>`
  // the pill's copy with its clock, for the desktop to show over the track while the pointer is on it. Shown at any
  // moment, so it glides with the pill (the same glide and offset, and the same still copy for reduced motion) rather
  // than standing at the new place while the pill slides in under it
  const clockStyle = `<style>.kt{font:500 12px 'Anthropic Sans',ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;fill:${INK}}${CLOCK_CSS}
${STILL_CSS}@media (prefers-reduced-motion:reduce){${STILL_REDUCED}}</style>`
  const clockPill = glideKnob ? `<g class="mv" ${place}>${glideKnob}${timePill}</g><g class="sv" ${place}>${timePill}</g>` : `<g ${place}>${timePill}</g>`
  const clock = timePill ? `${open}${clockStyle}${clockPill}</svg>` : ''

  return { base, overlay, clock }
}

const AGENT_COLOR: Record<AgentRun['state'], string> = {
  running: STATE_COLOR.running,
  waiting: STATE_COLOR.needs_input,
  done: STATE_COLOR.done,
  error: STATE_COLOR.error,
}
const agentColor = (s: AgentRun['state']) => (s === 'running' ? stateColor('running') : AGENT_COLOR[s])
// a teammate between its turns rests in grey; the scheme's word colours stay for the other looks. The word's own
// "rest" colour (SCHEMES.word.rest) is the same grey tuned for contrast on a light and a dark page: this one is the dot's
const REST_COLOR = '#8A8A8A'
// an agent's row, as its bar: the model's colour at work and finished, the state's while it waits or once it failed
const rowFamily = (a: AgentRun, look: Look): ModelFamily | null => (tuned().flags.modelColors && (look === 'running' || look === 'done') ? familyOf(a.model) : null)
function rowColor(a: AgentRun, look: Look): string {
  if (look === 'rest') return REST_COLOR
  const f = rowFamily(a, look)
  return f ? MODEL_COLOR[f] : agentColor(look)
}
// what stands before the name: a dot while it works or rests, and a mark for every state that asks for no colour to read
const LOOK_ICON: Partial<Record<Look, string>> = { done: 'm4 12 5 5L20 6', error: 'M6 6l12 12M18 6 6 18', waiting: 'M8.5 8.5a3.6 3.6 0 1 1 5 3.6c-1 .5-1.5 1.2-1.5 2.4M12 19v.1' }
const LOOK_GLYPH: Record<Look, string> = { running: '●', rest: '●', waiting: '?', done: '✓', error: '✕' }
const isLiveLook = (look: Look) => look === 'running' || look === 'waiting'

// strip text that reads at WCAG AA (4.5:1) on its tint, in a dark and a light scheme (issue #13). The desktop draws
// a strip as a picture over the app's background, which no event tells the plugin: the picture carries both sets,
// its media query picks one, and it lays its own opaque page under the tint, so a wrong guess still pairs the text
// with its backing. The terminal picks by isLight
type Scheme = { page: string; ink: string; dim: string; gutter: string; more: string; word: Record<Look, string> }
const SCHEMES: Record<'dark' | 'light', Scheme> = {
  dark: { page: '#1F1E1D', ink: '#F0EEFC', dim: '#A7A5AE', gutter: '#A8A69E', more: '#9A9993', word: { running: '#9C85D8', waiting: '#C0883B', done: '#4FA569', error: '#D67278', rest: '#9A9993' } },
  light: { page: '#FFFFFF', ink: '#222226', dim: '#5B5B5E', gutter: '#5F5E59', more: '#6F6D66', word: { running: '#6A4DB2', waiting: '#905300', done: '#157632', error: '#B13038', rest: '#66645E' } },
}

// the desktop drops an Svg whose alt is empty, so every drawing says what it shows
function stripAlt(p: Plan, key: string, now: number, hidden: number): string {
  const run = (p.agents ?? []).find(x => x.id === key)
  const a = run && named(run)
  const at = a && isLiveLook(lookOf(a)) ? shownShare(a, now) : null
  if (a) return `agent ${rowText(a, now, 400)}${at ? `, ${share(at.frac)}, about ${leftText(at.left).replace('~', '')}` : ''}${a.model ? `, ${modelName(a.model)}` : ''}${a.kind === 'teammate' && a.team ? ` (team ${a.team})` : ''}`
  if (key.startsWith('team-')) {
    const team = key.slice(5)
    return teamText(team, (p.agents ?? []).filter(x => x.kind === 'teammate' && x.team === team))
  }
  return `${plural(hidden, 'more agent')}`
}

// how the rows left out of a big batch ended: "4 done · 1 failed"; a count of zero is left out, but one is always said
function hiddenText(hidden: readonly AgentRun[]): string {
  const failed = hidden.filter(a => a.state === 'error').length
  const done = hidden.filter(a => a.state === 'done').length
  return failed > 0 ? `${done > 0 ? `${done} done · ` : ''}${failed} failed` : `${done} done`
}

// the hover layer's words: what its tips show, the time the latest finished steps took, for a person who hears the
// band instead of pointing at its marks
function timesAlt(p: Plan): string {
  const last = [...stepTimes(p).steps].sort(([a], [b]) => (a.doneAt ?? 0) - (b.doneAt ?? 0)).slice(-3)
  if (last.length) return `${p.title}: ${last.map(([st, ms]) => `${st.title} took ${elapsed(ms)}`).join(', ')}`
  // steps sent finished, a bar closed by its state, the Agents bar's agents: finished, with no time to read
  const steps = p.stages.flatMap(s => s.steps)
  const ended = p.state === 'done' ? steps.length : steps.filter(st => isFinished(st.status)).length
  return `${p.title}: ${ended ? `${ended} of ${plural(steps.length, 'step')} finished, no times` : 'no step finished yet'}`
}

// an unfinished bar stops at 99%: 199 of 200 steps would otherwise round up to 100%
function percent(p: Plan, now: number): number {
  if (p.state === 'done') return 100
  return Math.min(99, Math.round(shownProgress(p, now).frac * 100))
}

// which rows show: all of a small batch; in a big one the unfinished first, the rest folded into one line. A team of
// teammates sits together under its header row, which takes a row of the budget like an agent does
type AgentView = { shown: AgentRun[]; hidden: AgentRun[]; rows: ViewRow[] }
type ViewRow = { kind: 'agent'; a: AgentRun } | { kind: 'team'; team: string; members: AgentRun[] }
const teamOf = (a: AgentRun) => (a.kind === 'teammate' && a.team ? a.team : null)

// the teammates of a team together, at the place of the team's first; every other agent where it was
function grouped(list: AgentRun[]): AgentRun[] {
  const out: AgentRun[] = []
  for (const a of list) {
    const t = teamOf(a)
    if (t === null) out.push(a)
    else if (!out.some(o => teamOf(o) === t)) out.push(...list.filter(o => teamOf(o) === t))
  }
  return out
}

function viewRows(shown: AgentRun[], all: AgentRun[]): ViewRow[] {
  const rows: ViewRow[] = []
  const seen = new Set<string>()
  for (const a of shown) {
    const t = teamOf(a)
    if (t !== null && !seen.has(t)) {
      seen.add(t)
      rows.push({ kind: 'team', team: t, members: all.filter(o => teamOf(o) === t) })
    }
    rows.push({ kind: 'agent', a })
  }
  return rows
}

function visibleAgents(p: Plan, now: number, max: number): AgentView | null {
  const list = (p.agents ?? []).map(named)
  if (list.length === 0) return null
  const hasError = list.some(a => a.state === 'error')
  if (p.agentsDoneAt && now - p.agentsDoneAt > FOLD_MS && !hasError) return null
  const ordered = grouped(list)
  if (ordered.length + new Set(ordered.map(teamOf).filter(t => t !== null)).size <= max) return { shown: ordered, hidden: [], rows: viewRows(ordered, list) }
  // the "+N more" row takes one; each agent costs a row, and the first of a team a row more for its header
  const keep = new Set<string>()
  const teams = new Set<string>()
  let used = 0
  const rest = ordered.filter(a => lookOf(a) !== 'done')
  for (const a of [...rest, ...[...ordered].reverse().filter(a => lookOf(a) === 'done')]) {
    const t = teamOf(a)
    const cost = 1 + (t !== null && !teams.has(t) ? 1 : 0)
    if (used + cost > max - 1) continue
    used += cost
    keep.add(a.id)
    if (t !== null) teams.add(t)
  }
  const shown = ordered.filter(a => keep.has(a.id))
  return { shown, hidden: ordered.filter(a => !keep.has(a.id)), rows: viewRows(shown, list) }
}

// what a press on each row opens, in the order the rows are drawn: an agent's own pane, a team header's first teammate,
// nothing for the "+N more" line. The Button keys are the agent's id on every surface
type RowTarget = { id: string; key: string } | null
// the terminal's rows carry their number in a gutter beside the cells, not in them
const NO_NUMBERS = new Map<string, number>()
function rowTargets(v: AgentView): RowTarget[] {
  const rows = v.rows.map((row): RowTarget => {
    if (row.kind === 'agent') return { id: row.a.id, key: `agent-${row.a.id}` }
    const first = row.members[0]
    return first ? { id: first.id, key: `team-open-${row.team}` } : null
  })
  return v.hidden.length > 0 ? [...rows, null] : rows
}

async function pressRow($: EngineInterface, agentId: string) {
  await openAgentPane($, agentId).catch((err: unknown) => $.ui.log(`mels-better-claude: ${String(err)}`))
}

// the strips drawn under a bar: none while the person has folded them away (the pill does not count them either)
const shownAgents = (p: Plan, now: number, max: number) => (p.isFolded ? null : visibleAgents(p, now, max))
// a bar gets a fold button while it has strips to show or fold; folded with none left (the batch over, or after a
// restart) it keeps the choice for its next agents but shows no button that would do nothing
const canFold = (p: Plan, now: number, max: number) => visibleAgents(p, now, max) !== null

// what each strip showed last time it was drawn, so a change morphs from the old status instead of jumping
const lastStrip = new Map<string, { tool: string; color: string; state: Look }>()
const MORPH = '.2s'
const MORPH_MS = 200

// a strip's markup per agent, with what it showed: drawn once per change and reused while the agent stays the same.
// The desktop rebuilds a strip on every redraw of the band, so a morph begins where its time has got to ({{T:at}},
// as the glide does), and until says when it has run: the next draw after that is the strip standing, without it.
// Kept by the agent's id, as $.state hands back a fresh copy of every agent on each read
const drawnRows = new Map<string, { key: string; html: string; until: number }>()


// whether a drawing below the bars shows anything: an empty Box or blank text would only add the gap under them. A Box
// that draws by itself (a border, a background, a height it keeps) shows without children, as another mod's divider
// does, and stays under the bars (issue #15)
type Drawn = { type?: string; props?: Record<string, unknown>; children?: unknown[] } | string | null | undefined
const hasContent = (n: unknown): boolean => {
  if (n === null || n === undefined || n === false) return false
  if (typeof n === 'string') return n.trim() !== ''
  if (Array.isArray(n)) return n.some(hasContent)
  const el = n as Exclude<Drawn, string | null | undefined>
  const props = el.props ?? {}
  if (el.type === 'Box' && (props.borderStyle || props.backgroundColor || Number(props.height) > 0 || Number(props.minHeight) > 0)) return true
  if (el.type === 'Box' || el.type === 'Text' || el.type === undefined) return (el.children ?? []).some(hasContent)
  return true
}

// tokens per second, the clean figure: the speed of one stream, the main conversation's. Agents stream on models of
// their own at the same time, and adding them up would count parallel work as speed.
// The figure is an average over time, not of speeds: all the tokens of the last minute of writing over that minute,
// so a long response weighs as long as it took and a burst of a short one cannot swing it. Each finished response adds
// its exact share: the API's output_tokens, and the time from its first piece of any kind to its stop (the wait before
// it starts is left out; thinking arrives as empty pieces but is written, so it is in), less the time a tool the API
// ran itself inside it (the advisor) kept it waiting. The response being written adds
// what its visible text and tool arguments come to so far, in tokens at the ratio finished responses showed, over the
// time they took; while it thinks out of sight it adds nothing until it stops. Another model starts the average over
const HISTORY_MS = 60_000
const SHOW_EVERY_MS = 1000
// each change of the figure draws the desktop's band anew (40 to 200 KB of pictures), and it is a minute's average
const WRITE_EVERY_MS = 2000
// a second with no visible piece while the response streams is a wait, on a tool the API runs itself (the advisor) or
// the network, not writing: its stretch ends at the last piece, and the figure dims until the response writes again
const WAIT_MS = 1000
type Timed = { tokens: number; ms: number }
type Meter = {
  first: number | null
  // since when the response has written visible pieces only: null while it thinks, or before it wrote any
  visibleFrom: number | null
  // the visible time and characters of its visible stretches before the current one
  visibleMs: number
  visibleChars: number
  // the characters of the current stretch after its first piece, which was written before the stretch's clock started
  stretchChars: number
  lastVisible: number
  chars: number
  hasThought: boolean
  shownAt: number
  shown: string
  // the latest piece of any kind, and where the response's clock starts over: a retry marker (a 529 or 429 retried
  // inside the step) comes before the backoff and the new request's wait, which are no writing
  last: number
  restart: number | null
}
// the footer's figure as last written, whichever response wrote it: each write redraws the footer, and the desktop
// builds the band anew with it, so the next response does not write the same figure again, and the live figure is
// written at most once a second across responses. A response's final figure goes at once
const lastSpeed = { label: '', at: -Infinity }
// the latest minute of finished responses on one model
let history: Timed[] = []
let historyModel = ''
function remember(model: string, done: Timed) {
  if (model !== historyModel) {
    history = []
    historyModel = model
  }
  history.push(done)
  let total = history.reduce((sum, h) => sum + h.ms, 0)
  while (history.length > 1 && total - (history[0]?.ms ?? 0) >= HISTORY_MS) total -= history.shift()?.ms ?? 0
}
// all the tokens over all the time, the response in progress included; none before a second of it
function average(model: string, now: Timed = { tokens: 0, ms: 0 }): number | null {
  const past = model === historyModel ? history : []
  const ms = past.reduce((sum, h) => sum + h.ms, now.ms)
  const tokens = past.reduce((sum, h) => sum + h.tokens, now.tokens)
  return ms >= 1000 ? tokens / (ms / 1000) : null
}
// what a visible character of the session's finished responses was worth, the latest few: each one the factor that
// made the live estimate read that response's exact rate. Taken by time, not as tokens over characters: a response
// that calls a tool pays ~120 tokens no character shows, which on a short one would count every character high. The
// lower median, as a long response is worth less per character than the short ones around it
const ratios: number[] = []
const tokensPerChar = () => {
  if (ratios.length === 0) return 1 / 3.6
  const sorted = [...ratios].sort((a, b) => a - b)
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? 1 / 3.6
}
// what a visible piece adds to the response's output: its text, a tool call's arguments, the tool's name
const pieceSize = (c: TurnStepChunk) => (c.kind === 'text' ? c.text.length : c.kind === 'input' ? c.json.length : c.kind === 'tool' ? c.name.length : 0)
const newMeter = (): Meter => ({
  first: null,
  visibleFrom: null,
  visibleMs: 0,
  visibleChars: 0,
  stretchChars: 0,
  lastVisible: 0,
  chars: 0,
  hasThought: false,
  shownAt: 0,
  shown: '',
  last: 0,
  restart: null,
})
// a visible stretch ends at its last piece: its time and characters join those before it
function endStretch(m: Meter) {
  if (m.visibleFrom === null) return
  m.visibleMs += m.lastVisible - m.visibleFrom
  m.visibleChars += m.stretchChars
  m.visibleFrom = null
  m.stretchChars = 0
}
const isWaiting = (m: Meter, t: number) => m.visibleFrom !== null && t - m.lastVisible >= WAIT_MS
// a piece arrives: the first of any kind starts the response's clock; thinking, or a wait before it, closes a visible
// stretch
function see(m: Meter, c: TurnStepChunk, t: number) {
  if (m.first === null) m.first = t
  // an engine piece a second or more after the last one, before anything was written or thought: a retried request
  else if (c.kind === 'engine' && m.chars === 0 && !m.hasThought && t - m.last >= WAIT_MS) m.restart = t
  m.last = t
  if (isWaiting(m, t)) endStretch(m)
  if (c.kind === 'thinking') {
    m.hasThought = true
    endStretch(m)
    return
  }
  const n = pieceSize(c)
  if (n === 0) return
  m.chars += n
  m.lastVisible = t
  if (m.visibleFrom === null) m.visibleFrom = t
  else m.stretchChars += n
}
// the response so far, as far as it can be measured: its visible stretches, in estimated tokens over their time
const sofar = (m: Meter, t: number): Timed => ({
  tokens: (m.visibleChars + m.stretchChars) * tokensPerChar(),
  ms: m.visibleMs + (m.visibleFrom === null ? 0 : t - m.visibleFrom),
})
// the response is whole: its exact share of the average, and what its visible characters were worth for the live
// estimate. One of under a second is too short to time cleanly and is left out. A clock started over by a retry is not
// taken when the API ran tools itself: their wait is taken off already, and a first one shows as such a gap too
function finish(m: Meter, model: string, outputTokens: number, t: number, hasServerTools = false) {
  if (m.first === null) return
  const ms = t - (m.restart !== null && !hasServerTools ? m.restart : m.first)
  endStretch(m)
  const perChar = m.visibleMs >= 1000 && m.visibleChars >= 200 && ms >= 1000 ? outputTokens / ms / (m.visibleChars / m.visibleMs) : 0
  if (perChar >= 0.1 && perChar <= 1) {
    ratios.push(perChar)
    if (ratios.length > 12) ratios.shift()
  }
  if (ms >= 1000 && outputTokens >= 20) remember(model, { tokens: outputTokens, ms })
}
// the footer's settings control on the desktop: ⚙ asked for in its text form (U+FE0E), one colour with the chip the
// desktop draws a footer Button as, where a font might pick a coloured emoji. The footer draws no pictures, only text
// and Buttons, so an icon there is a character
const GEAR_TEXT = '⚙\uFE0E'
const speedLabel = (s: Speed) => `⚡ ${(s.rate === null ? '–' : s.rate < 10 ? s.rate.toFixed(1) : String(Math.round(s.rate))).padStart(3, FIGURE_SPACE)} tok/s`

// one tinted strip per agent: state colour, name, what it does now and for how long; not a progress bar
// Lucide "bot", drawn at 12 px in the gutter before each strip
const BOT = '<rect width="16" height="12" x="4" y="8" rx="2"/><path d="M12 8V4H8M2 14h2M20 14h2M15 13v2M9 13v2"/>'

// the desktop's fold control: Lucide "chevron-up" (fold) or "chevron-down" (show); a Button's label is text only, so
// the picture is centred in the cell and a blank Button over it, centred the same way, takes the presses and draws its
// own hover and focus ring around it (a picture laid over the Button would take the pointer)
const FOLD_W = 16
const FOLD_H = 16
const foldChip = (isFolded: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${FOLD_W}" height="${FOLD_H}" viewBox="0 0 ${FOLD_W} ${FOLD_H}"><style>.fc{stroke:#C2C0B6}` +
  `@media (prefers-color-scheme:light){.fc{stroke:#3D3D3A}}</style>` +
  `<g transform="translate(${(FOLD_W - 16) / 2} ${(FOLD_H - 16) / 2}) scale(${16 / 24})" fill="none" class="fc" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">` +
  `<path d="${isFolded ? 'm6 9 6 6 6-6' : 'm18 15-6-6-6 6'}"/></g></svg>`

// the agent's name, its model and effort in a parenthesis of the model's colour (dim when none is known); the parenthesis starts where the title ends,
// since a title may hold a " (" of its own
const nameMarkup = (name: string, at: number, family: ModelFamily | null) =>
  at > 0 && name.startsWith(' (', at) ? `${esc(name.slice(0, at))}<tspan class="${family ? `m-${family}` : 'st'}">${esc(name.slice(at))}</tspan>` : esc(name)

// one tinted strip per agent behind a bot icon and its number: the colour says how it went,
// the word says what it does now (only while it runs or waits), the time how long it took
type StripRow = { key: string; html: string; height: number; until: number }

// where the small progress bar of a row lies, the same for the section's line and every agent, so they read as one
// column: the name left of it, the share right of it, then the details. None on a narrow band, where the words come first
type Lane = { x: number; w: number; end: number }
const laneAt = (W: number): Lane | null => (W < 440 ? null : { x: Math.round(W * 0.4), w: Math.round(W * 0.23), end: Math.round(W * 0.4) + Math.round(W * 0.23) + 38 })
// a track 6 px high, filled to the share, and at the head of the fill a pill with the time left
function laneSvg(l: Lane, y: number, frac: number, color: string, face: string): string {
  const mid = y + STRIP_H / 2
  const fx = l.w * frac
  const kw = face ? Math.max(18, labelWidth(face, 10) + 12) : 0
  const kx = Math.max(kw / 2, Math.min(l.w - kw / 2, fx))
  return (
    `<rect x="${l.x}" y="${mid - 3}" width="${l.w}" height="6" rx="3" fill="#808080" fill-opacity=".3"/>` +
    (fx >= 1 ? `<rect x="${l.x}" y="${mid - 3}" width="${Math.max(6, fx).toFixed(1)}" height="6" rx="3" fill="${color}"/>` : '') +
    (face
      ? `<rect x="${(l.x + kx - kw / 2).toFixed(1)}" y="${y + 1}" width="${kw.toFixed(1)}" height="${STRIP_H - 2}" rx="${(STRIP_H - 2) / 2}" fill="${color}"/>` +
        `<text x="${(l.x + kx).toFixed(1)}" y="${y + 11.6}" text-anchor="middle" class="lk">${esc(face)}</text>`
      : '')
  )
}
const laneShare = (l: Lane, y: number, frac: number) => `<text x="${l.end - 4}" y="${y + 11.5}" text-anchor="end" class="sn st sg">${share(frac)}</text>`
// the words of an agent's pill: the time it has left, or that it waits
const laneFace = (look: Look, at: Share | null) => (look === 'waiting' ? '?' : look === 'running' && at ? shortLeft(at.left) : '')

// its words, after the stage's where a plan has several, and what stands at its right edge
function sectionText(p: Plan): string {
  const key = currentKey(p)
  const stage = p.stages.length > 1 ? p.stages.find(s => s.steps.some(st => !isFinished(st.status) && titleKey(st.title) === key))?.name : ''
  return `${stage ? `${stage}: ` : ''}${nowText(p)}`
}
const sectionCount = (p: Plan, w: Where) => (p.state === 'needs_input' ? 'waiting for you' : `step ${Math.min(w.total, w.pos + 1)} of ${w.total}`)
// the line of the step at work: what is being done now, how far that step is and its place in the list
function sectionSvg(p: Plan, W: number, now: number): { html: string; height: number } {
  const y = 5
  const { step } = shownProgress(p, now)
  const w = atHead(p)
  const color = planColor(p)
  const lane = laneAt(W)
  const count = sectionCount(p, w)
  const tail = lane || !step ? count : `${share(step.frac)} · ${count}`
  const nameX = 20
  const room = (lane ? lane.x : W - 9 - stripW(tail)) - 10 - nameX
  return {
    height: y + STRIP_H,
    html:
      `<rect class="sb" y="${y}" width="${W}" height="${STRIP_H}" rx="${STRIP_H / 2}"/><rect y="${y}" width="${W}" height="${STRIP_H}" rx="${STRIP_H / 2}" fill="${color}" fill-opacity=".22"/>` +
      `<path d="M8 ${y + 4.5}l4 3.5-4 3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="gu"/>` +
      `<text x="${nameX}" y="${y + 11.5}" class="sn sg">${esc(fitStrip(sectionText(p), room))}</text>` +
      (lane && step ? laneSvg(lane, y, step.frac, color, p.state === 'needs_input' ? '?' : shortLeft(step.left)) + laneShare(lane, y, step.frac) : '') +
      `<text x="${W - 9}" y="${y + 11.5}" text-anchor="end" class="sn st">${tail}</text>`,
  }
}

// each strip is its own drawing, so a change to one agent redraws that strip alone. A row reads, left to right, the
// name, the moving strip behind it, then "tool · N steps · 42s · 18k" at the right edge: the pieces are placed from the
// right, each one's width taken from its text, and rowTail drops the tokens, then the tool, when the row is too narrow
function stripsSvg(v: AgentView, nums: Map<string, number>, W: number, now: number): StripRow[] {
  // the icon and the widest number, left of the strips: as wide as the numbers need, so the strips sit close to them
  const widest = Math.max(1, ...v.shown.map(a => String(nums.get(a.id) ?? 0).length), v.hidden.length > 0 ? String(v.hidden.length).length + 1 : 0)
  const GUTTER = Math.round(16 + widest * 6.4 + 7)
  const SW = W - GUTTER
  const R = STRIP_H / 2
  // a dot shows only where all of it lies inside the rounded strip, so none pokes past the round ends
  const isInside = (x: number, y: number) => {
    const cx = Math.max(GUTTER + R, Math.min(GUTTER + SW - R, x))
    return Math.hypot(x - cx, y - R) <= R - 0.5
  }
  const dotFits = (x: number, y: number) => isInside(x, y) && isInside(x + 2, y) && isInside(x, y + 2) && isInside(x + 2, y + 2)
  const rows: StripRow[] = []
  // the icon and number take their colour from the scheme's class (gu for an agent, gm for the more line)
  const gutter = (y: number, label: string, cls: string) =>
    `<g class="${cls}"><g transform="translate(1 ${y + 2}) scale(.5)" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${BOT}</g>` +
    `<text x="16" y="${y + 11.5}" class="sn sg">${label}</text></g>`
  // the scheme's page under a tint, so the tint and the text over it look the same on any background; drawn first, so
  // a "+N" wider than the gutter still shows whole
  const backing = (y: number) => `<rect class="sb" x="${GUTTER}" y="${y}" width="${SW}" height="${STRIP_H}" rx="${STRIP_H / 2}"/>`
  const SEP_W = 12
  const lane = laneAt(W)
  const measure = (t: string) => (t === SEP ? SEP_W : textWidth(t, 6.2))
  v.rows.forEach(row => {
    // the first strip keeps a little room from the track above it
    const y = rows.length === 0 ? 5 : STRIP_GAP
    if (row.kind === 'team') {
      const text = teamText(row.team, row.members)
      rows.push({
        key: `team-${row.team}`,
        height: y + STRIP_H,
        until: 0,
        html:
          backing(y) +
          `<rect x="${GUTTER}" y="${y}" width="${SW}" height="${STRIP_H}" rx="${STRIP_H / 2}" fill="#808080" fill-opacity=".14"/>` +
          `<text x="${GUTTER + 10}" y="${y + 11.5}" class="sn">${esc(fitStrip(text, SW - 14))}</text>`,
      })
      return
    }
    const a = row.a
    const i = nums.get(a.id) ?? 0
    const at0 = shownShare(a, now)
    const rowKey = `${W}|${y}|${GUTTER}|${i}|${at0 ? `${at0.frac} ${shortLeft(at0.left)}` : ''}|${JSON.stringify(a)}`
    const cachedRow = drawnRows.get(a.id)
    if (cachedRow?.key === rowKey && (cachedRow.until === 0 || now < cachedRow.until)) {
      rows.push({ key: a.id, html: cachedRow.html, height: y + STRIP_H, until: cachedRow.until })
      return
    }
    const look = lookOf(a)
    const isLive = isLiveLook(look)
    const c = rowColor(a, look)
    const family = rowFamily(a, look)
    const indent = a.depth > 0 || teamOf(a) ? 10 : 0
    const dots = new Map<string, string>()
    if (look === 'running') {
      for (let col = 0; col * 3 < SW; col++) {
        for (let r = 0; r < 4; r++) {
          const dy = Math.round((2.5 + r * 3.2) * 10) / 10
          const dx = GUTTER + col * 3
          if (hash(col + i * 41, r, 5) > 0.2 || !dotFits(dx, dy) || (lane && dx > lane.x - 6 && dx < lane.end)) continue
          addDot(dots, `t${Math.floor(hash(col, r, 6) * 4)}`, GUTTER + col * 3, Math.round((y + dy) * 10) / 10)
        }
      }
    }
    const px = [...dots].map(([cls, d]) => `<path class="${cls}" fill="${c}" fill-opacity=".32" d="${d}"/>`).join('')
    const edge = W - 9
    const nameX = GUTTER + 19 + indent
    const spec = [a.model ? modelName(a.model) : '', a.effort ?? ''].filter(Boolean).join(' · ')
    const title = (a.depth > 0 ? '↳ ' : '') + a.title
    const tail = rowTail({ ...a, title }, now, lane ? edge - lane.end - 6 : edge - nameX, lane ? 0 : stripW(title), measure, isLive ? CLOCK_W - 3 : undefined)
    // a status change: the old word blurs out while the new one blurs in, and the tint flows to the new colour
    const word = tail.tool
    const was = lastStrip.get(a.id)
    lastStrip.set(a.id, { tool: word, color: c, state: look })
    const isWordChanged = was !== undefined && was.tool !== word
    const begin = `-{{T:${Math.round(now)}}}s`
    const flow = was && was.color !== c ? `<animate attributeName="fill" from="${was.color}" to="${c}" dur="${MORPH}" begin="${begin}" fill="freeze"/>` : ''
    const delay = ` style="animation-delay:${begin}"`
    let until = isWordChanged || flow ? now + MORPH_MS : 0
    // the clock face shows the seconds alone for the first minute: the row is laid out again as it turns to minutes
    const isSecondsFace = isLive && now - a.startedAt < 60_000
    if (isSecondsFace) until = until > 0 ? Math.min(until, a.startedAt + 60_000) : a.startedAt + 60_000
    // the pieces from the right edge: tokens, time, steps, tool, each with a dot between it and the next
    let at = edge
    let right = ''
    const items = [tail.tokens ? 'tokens' : '', tail.time ? 'time' : '', tail.steps ? 'steps' : '', tail.tasks ? 'tasks' : '', word ? 'tool' : ''].filter(Boolean)
    items.forEach((item, k) => {
      let w = 0
      if (item === 'tokens') {
        w = textWidth(tail.tokens, 6.2)
        right += `<text x="${at}" y="${y + 11.5}" text-anchor="end" class="sn st">${esc(tail.tokens)}</text>`
      } else if (item === 'time') {
        if (isLive) {
          // the face is 45 wide and draws the seconds alone on its right 14 while under a minute
          const x = at - 45
          right += liveClock(x, y, a.startedAt, 'sc', 'sn st')
          w = isSecondsFace ? 14 : 45
        } else {
          w = textWidth(tail.time, 6.2)
          right += `<text x="${at}" y="${y + 11.5}" text-anchor="end" class="sn st">${tail.time}</text>`
        }
      } else if (item === 'tasks') {
        w = textWidth(tail.tasks, 6.2)
        right += `<text x="${at}" y="${y + 11.5}" text-anchor="end" class="sn st">${esc(tail.tasks)}</text>`
      } else if (item === 'steps') {
        w = textWidth(tail.steps, 6.2)
        right += `<text x="${at}" y="${y + 11.5}" text-anchor="end" class="sn st">${tail.steps}</text>`
      } else {
        w = textWidth(word, 6.2)
        right +=
          (isWordChanged && was.tool ? `<text x="${at}" y="${y + 11.5}" text-anchor="end" class="sn mo w-${was.state}"${delay}>${esc(was.tool)}</text>` : '') +
          `<text x="${at}" y="${y + 11.5}" text-anchor="end" class="sn w-${look}${family ? ` m-${family}` : ''}${isWordChanged ? ' mi' : ''}"${isWordChanged ? delay : ''}>${esc(word)}</text>`
      }
      at -= w
      if (k < items.length - 1) {
        right += `<text x="${at - SEP_W / 2}" y="${y + 11.5}" text-anchor="middle" class="sn st">·</text>`
        at -= SEP_W
      }
    })
    const nameRoom = (lane ? lane.x - 10 : items.length > 0 ? at - 8 : edge) - nameX
    const name = fitStrip(title + (spec ? ` (${spec})` : ''), nameRoom)
    const html =
      backing(y) +
      gutter(y, String(i), 'gu') +
      withStill((anim, cls) => `<rect${classAttr(cls)} x="${GUTTER}" y="${y}" width="${SW}" height="${STRIP_H}" rx="${STRIP_H / 2}" fill="${c}" fill-opacity=".15">${anim}</rect>`, flow) +
      px +
      (LOOK_ICON[look]
        ? `<path d="${LOOK_ICON[look]}" transform="translate(${GUTTER + 5 + indent} ${y + 3}) scale(${10 / 24})" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" class="i-${family ?? look}"/>`
        : withStill((anim, cls) => `<circle cx="${GUTTER + 10 + indent}" cy="${y + STRIP_H / 2}" r="3" fill="${c}"${classAttr([look === 'running' ? 'sd' : '', cls].filter(Boolean).join(' '))}>${anim}</circle>`, flow)) +
      `<text x="${nameX}" y="${y + 11.5}" class="sn">${nameMarkup(name, title.length, familyOf(a.model))}</text>` +
      (lane ? laneSvg(lane, y, at0?.frac ?? 0, c, laneFace(look, at0)) + (at0 ? laneShare(lane, y, at0.frac) : '') : '') +
      right
    drawnRows.set(a.id, { key: rowKey, html, until })
    rows.push({ key: a.id, html, height: y + STRIP_H, until })
  })
  if (v.hidden.length > 0) {
    const y = rows.length === 0 ? 5 : STRIP_GAP
    const more = plural(v.hidden.length, 'more agent')
    const full = `${more} · ${hiddenText(v.hidden)}`
    const moreText = stripW(full) <= SW - 14 ? full : fitStrip(more, SW - 14)
    rows.push({
      key: '+',
      height: y + STRIP_H,
      until: 0,
      html:
        backing(y) +
        gutter(y, `+${v.hidden.length}`, 'gm') +
        `<rect x="${GUTTER}" y="${y}" width="${SW}" height="${STRIP_H}" rx="${STRIP_H / 2}" fill="#808080" fill-opacity=".14"/>` +
        `<text x="${GUTTER + 10}" y="${y + 11.5}" class="sn st">${esc(moreText)}</text>`,
    })
  }
  return rows
}

// a scheme's colours as the strip's classes; in the stylesheet the light set follows the dark one, so it wins where
// its query holds, and the dim and tool word follow the name they colour over
const schemeCss = (s: Scheme, models: Record<ModelFamily, string>) =>
  `.sb{fill:${s.page}}.sn{fill:${s.ink}}.st{fill:${s.dim}}.gu{color:${s.gutter}}.gm{color:${s.more}}` +
  Object.entries(s.word).map(([state, c]) => `.w-${state}{fill:${c}}.i-${state}{color:${c}}`).join('') +
  // after the states: a row at work or finished says its words in its model's colour
  Object.entries(models).map(([family, c]) => `.m-${family}{fill:${c}}.i-${family}{color:${c}}`).join('')
const STRIP_TWINKLE = `.t0,.t1,.t2,.t3{animation:tw 2.2s ease-in-out infinite}.t1{animation-duration:2.8s;animation-delay:-.7s}.t2{animation-duration:1.9s;animation-delay:-1.3s}.t3{animation-duration:3.3s;animation-delay:-.4s}
@keyframes tw{0%,100%{opacity:1}50%{opacity:.45}}
`
const stripStyle = (twinkle: string) => `<style>.sn{font:400 11.5px 'Anthropic Sans',ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif}.sg{font-weight:500;font-variant-numeric:tabular-nums}.lk{font:600 10px 'Anthropic Sans',ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;fill:${INK}}
${schemeCss(SCHEMES.dark, MODEL_WORD.dark)}@media (prefers-color-scheme:light){${schemeCss(SCHEMES.light, MODEL_WORD.light)}}.gu .sn,.gm .sn{fill:currentColor}
.sd{animation:sp 1.1s ease-in-out infinite}@keyframes sp{50%{opacity:.3}}
.mi{animation:mi ${MORPH} ease-out both}@keyframes mi{from{opacity:0;filter:blur(3px)}}
.mo{animation:mo ${MORPH} ease-in both}@keyframes mo{to{opacity:0;filter:blur(3px)}}
${twinkle}${CLOCK_CSS}
${STILL_CSS}@media (prefers-reduced-motion:reduce){.sd,.mi,.mo,.t0,.t1,.t2,.t3{animation:none}.mo{opacity:0}${STILL_REDUCED}}</style>`
const STRIP_STYLE = stripStyle(STRIP_TWINKLE)
const STRIP_STILL = stripStyle('')

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

const DEFAULT = 0x01000000
let isLight = false
const termBg = () => omarchy?.background ?? (isLight ? [255, 255, 255] : [24, 24, 27])
const termFg = () => omarchy?.foreground ?? (isLight ? [34, 34, 38] : [240, 238, 252])
const scheme = () => SCHEMES[isLight ? 'light' : 'dark']
const pack = (c: number[]) => ((c[0] ?? 0) << 16) | ((c[1] ?? 0) << 8) | (c[2] ?? 0)
// a Raster cell takes one printable BMP character exactly one column wide, as the engine measures it
// (Bun.stringWidth, ambiguous narrow); any other character refuses the whole tree and every bar vanishes.
// NOT_ONE lists the printable BMP characters whose width is not one, as base-36 "start-extra" ranges
const NOT_ONE = '4t,lc-33,w3-6,13l-18,14v,14x-1,150-1,153,16o-5,174-a,17g,18r-k,19s,1cm-7,1cv-5,1d3-1,1d6-3,1e7,1e9,1f4-q,1ie-a,1kb-8,1kt,1li-3,1ln-8,1lx-2,1m1-4,1nd-2,1p3-8,1qi-1k,1tm-2,1tq-f,1u9-6,1uq-1,1vk-2,1x6-2,1xa-f,1xt-6,1ya-1,1z2,1z4-2,20q-2,20u-f,21d-6,21u-1,228-1,22d,22o-2,24a-2,24e-f,24x-6,25e-1,262-8,27u-2,27y-f,28h-6,28y-1,29s-2,2be-2,2bi-f,2c1-6,2ci-1,2dc-2,2dg,2ey-2,2f2-f,2fl-6,2g2-1,2gw-2,2ii-2,2im-f,2j5-6,2jm-1,2kg-2,2m2-2,2m6-f,2n6-1,2o1,2q2,2qa-2,2qe,2sx,2t0-6,2tj-7,2wh,2wk-8,2x4-6,2zc-1,305,307,309,31t-d,328-4,32e-1,32l-a,32x-z,346,371-3,376-5,37d-1,37h-1,388-1,38e-2,38x-3,39e,39h-1,39p,3a5,3cw-73,3tp-2,4k2-2,4ky-1,4lu-1,4mq-1,4ok-1,4on-6,4p2,4p5-a,4pp,4qz-4,4ud-1,4vd,4yo-2,4yv-1,4z6,4zd-2,55j-1,55n,57a,57c-6,57k,57m,57p-7,583-9,58f,59s-2b,5dg,5di-4,5do,5du,5ez-8,5fk-1,5gi-3,5go-1,5gr-2,5ie,5ig-1,5il,5in-2,5kc-7,5km-1,5ow-2,5p0-c,5pe-6,5pp,5pw,5q0-1,5vk-1r,6bv-4,6cq-4,6e8-f,6hc-1b,6xm-1,6y1-1,73d-3,73k,73n,7i5-1,7is-1,7jk-7,7k8-b,7lr,7m2-5,7mb,7mp,7my-1,7nh-1,7no-1,7ny,7o4,7oq,7oy-1,7p1,7p6,7p9,7ph,7pm-1,7qg,7rg,7ri,7rn-2,7rr,7th-2,7u8,7un,8ij-1,8k0,8k5,8vj-2,8zj,928-v,96o-p,97f-2g,9a8-5x,9gw-26,9j5-2d,9ll-2u,9ol-16,9pt-2l,9sg-2d,9v3-1b,9wg-13,9xs-mkc,wi8-1i,wvj-3,wvo-9,wwu-1,wz4-1,x6q,x6u,x6z,x7p-1,x7w,xc4-1,xcw-h,xdr,xeu-7,xfr-a,xgg-s,xhc-2,xir,xiu-3,xj0-1,xk5,xm1-5,xm9-1,xmd-1,xmr,xn0,xoc,xps,xpu-2,xpz-1,xq6-1,xq9,xrg-1,xrq,xyd,xyg,xyl,xz4-8mb,16ls-27,1d6o-e7,1dlq,1e68-p,1e74-1e,1e8k-i,1e94-3,1edb,1edd-2n,1ejk-6'
const notOne = NOT_ONE.split(',').map(r => {
  const [a = '0', n] = r.split('-')
  const from = parseInt(a, 36)
  return [from, from + (n ? parseInt(n, 36) : 0)] as const
})
function isNotOne(cp: number) {
  let lo = 0
  let hi = notOne.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const [from, to] = notOne[mid] ?? [0, 0]
    if (cp < from) hi = mid - 1
    else if (cp > to) lo = mid + 1
    else return true
  }
  return false
}
// marks and format characters (accents written apart, variation selectors, joiners, soft hyphens) take no cell
// of their own and go; anything else that cannot fill exactly one cell is drawn as a middle dot
const cellChar = (ch: string) => {
  if (/\p{M}|\p{Cf}/u.test(ch)) return ''
  const cp = ch.codePointAt(0) ?? 63
  const isControl = cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)
  return isControl || cp > 0xffff || (cp >= 0xd800 && cp <= 0xdfff) || isNotOne(cp) ? '·' : ch
}
// an emoji sequence (a variation selector, a keycap, joined people, a skin tone, a flag) is one picture two columns
// wide, so it is found a grapheme cluster at a time; everything else is measured a character at a time, as the
// engine measures it, since a cluster of letters (a Hindi conjunct, Thai SARA AM) is several columns
const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
const clusters = (s: string): string[] => (segmenter ? Array.from(segmenter.segment(s), x => x.segment) : [...s])
const isEmojiCluster = (c: string) =>
  /\u20E3|\p{Regional_Indicator}/u.test(c) ||
  (/\p{Extended_Pictographic}/u.test(c) && (/[\uFE0F\u200D\u{1F3FB}-\u{1F3FF}]/u.test(c) || (c.codePointAt(0) ?? 0) > 0xffff))
// the words of a row are the same frame after frame, and cutting them into clusters was most of what a frame cost
const TEXTS_KEPT = 2000
function kept<T>(measure: (s: string) => T): (s: string) => T {
  const known = new Map<string, T>()
  return s => {
    const held = known.get(s)
    if (held !== undefined) return held
    if (known.size >= TEXTS_KEPT) known.clear()
    const v = measure(s)
    known.set(s, v)
    return v
  }
}
// the cells a string takes inside a Raster: a dot for an emoji sequence, each other character as cellChar draws it
const cellText = kept((s: string) => clusters(s).map(c => (isEmojiCluster(c) ? '·' : [...c].map(cellChar).join(''))).join(''))
const cellsOf = (s: string) => [...cellText(s)].length
// the columns one character takes as plain Text: none for marks, format and control characters and the vowel and
// final jamo of a Hangul syllable written apart; two for wide ones, and for any character beyond the basic plane
// but mathematical letters (a guess too wide only pads the title box, one too narrow cuts the title)
function charColumns(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0
  if (/\p{M}|\p{Cf}/u.test(ch) || cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) return 0
  if ((cp >= 0x1160 && cp <= 0x11ff) || (cp >= 0xd7b0 && cp <= 0xd7ff)) return 0
  if (cp > 0xffff) return cp >= 0x1d400 && cp <= 0x1d7ff ? 1 : 2
  return isNotOne(cp) ? 2 : 1
}
// the columns a string takes as plain Text, where the terminal draws a wide character (CJK, emoji) over two
const columnsOf = kept((s: string) => clusters(s).reduce((w, c) => w + (isEmojiCluster(c) ? 2 : [...c].reduce((n, ch) => n + charColumns(ch), 0)), 0))
const fit = (s: string, w: number) => {
  const chars = [...cellText(s)]
  if (chars.length <= w) return chars.join('')
  return w <= 1 ? '…'.slice(0, w) : chars.slice(0, w - 1).join('').trimEnd() + '…'
}

type Cell = [number, number, number]

class Grid {
  cells: Cell[]
  constructor(
    readonly columns: number,
    readonly rows: number,
  ) {
    this.cells = Array.from({ length: columns * rows }, () => [32, DEFAULT, DEFAULT] as Cell)
  }
  set(x: number, y: number, ch: string | number, fg: number, bg: number) {
    if (x < 0 || x >= this.columns || y < 0 || y >= this.rows) return
    this.cells[y * this.columns + x] = [typeof ch === 'number' ? ch : (ch.codePointAt(0) ?? 32), fg, bg]
  }
  bg(x: number, y: number) {
    return this.cells[y * this.columns + x]?.[2] ?? DEFAULT
  }
  text(x: number, y: number, s: string, fg: number, bg?: number) {
    let i = 0
    for (const ch of cellText(s)) {
      this.set(x + i, y, ch, fg, bg ?? this.bg(x + i, y))
      i++
    }
    return i
  }
  encode() {
    const words = new Uint32Array(this.cells.length * 3)
    this.cells.forEach((c, i) => words.set(c, i * 3))
    return (new Uint8Array(words.buffer) as Uint8Array & { toBase64: () => string }).toBase64()
  }
}

const BRAILLE_BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
]

function pill(g: Grid, y: number, from: number, to: number, bgAt: (x: number) => number[]) {
  for (let x = from; x < to; x++) g.set(x, y, ' ', DEFAULT, pack(bgAt(x)))
}

const LEVELS = 8
const q = (m: number) => Math.round(Math.max(0, Math.min(1, m)) * LEVELS) / LEVELS
const wave = (t: number, periodMs: number, offset = 0) => 0.5 + 0.5 * Math.sin(((t / periodMs) + offset) * Math.PI * 2)
const easeOut = (x: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 4)

const glide = new Map<string, { from: number; to: number; at: number; W: number }>()
const GLIDE_MS = 450
// the twinkle moment of each bar's last moving frame, kept while it stands still
const stillPhase = new Map<string, number>()

// a head glides to a new place only while frames can carry the glide; otherwise it is drawn there at once. Its place
// is in cells of one width: at another (a narrower window, a longer title beside it) it would glide in from the wrong
// place, so it is drawn at the new one at once
function headAt(id: string, target: number, t: number, W: number, canGlide: boolean): number {
  const g = glide.get(id)
  if (!g || g.W !== W || (!canGlide && Math.abs(g.to - target) > 0.01)) {
    glide.set(id, { from: target, to: target, at: t, W })
    return target
  }
  const cur = g.from + (g.to - g.from) * easeOut((t - g.at) / GLIDE_MS)
  if (Math.abs(g.to - target) > 0.01) {
    glide.set(id, { from: cur, to: target, at: t, W })
    return cur
  }
  return cur
}


function trackCells(p: Plan, W: number, t: number): string {
  const g = new Grid(W, 1)
  const w = atHead(p)
  const done = p.state === 'done'
  const { frac, marks: ends } = shownProgress(p, t)
  const target = frac * W
  // after the turn a change lands at once: a glide would keep frames going through the engine's end-of-turn redraw
  const fx = headAt(p.id, target, t, W, isTurnLive || hasRunningAgents(p))
  // only a moving bar twinkles with the clock; one that stands still keeps the twinkle of its last frame, so a
  // redraw (the end of a turn is one) rewrites none of its cells, even right after it stopped moving
  const phase = isAnimated(p, t) ? t : (stillPhase.get(p.id) ?? 0)
  stillPhase.set(p.id, phase)
  const back = termBg()
  const acc = hex(planColor(p))
  const light = mix(acc, [255, 255, 255], 0.35)
  const grey = [120, 118, 128]
  const track = mix(back, [128, 128, 128], isLight ? 0.14 : 0.18)
  const fill = mix(track, acc, done ? 0.3 : 0.17)
  const under = (x: number) => (x + 0.5 < fx ? fill : track)
  pill(g, 0, 0, W, under)

  const TWINKLE = done ? [3200, 3800, 4400, 3500] : [2200, 2800, 1900, 3300]
  const DELAY = [0, 700, 1300, 400]
  const dim = done ? 0.2 : 0.55
  for (let col = 0; col < Math.min(W, Math.ceil(fx)); col++) {
    const u = Math.min(1, (col + 0.5) / Math.max(1, fx))
    const dense = done ? 0.8 : 0.22 + 0.78 * Math.pow(u, 1.5)
    let bits = 0
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 2; c++) {
        const sx = col * 2 + c
        if (sx / 2 >= fx || hash(sx, r, 1) > dense * 0.6) continue
        bits |= BRAILLE_BITS[r]?.[c] ?? 0
      }
    }
    if (bits === 0) continue
    const cls = Math.floor(hash(col, 0, 2) * 4)
    const period = TWINKLE[cls] ?? 2200
    const blink = 1 - dim * (isTwinkling ? wave(phase + (DELAY[cls] ?? 0), period, 0.25) : 0.5)
    const bucket = done ? 1 : q(Math.min(1, Math.pow(u, 0.9) * 1.1))
    const tone = mix(grey, light, bucket)
    const opacity = (0.35 + 0.65 * dense) * blink
    g.set(col, 0, 0x2800 + bits, pack(mix(fill, tone, q(opacity))), pack(fill))
  }

  let k = 0
  p.stages.forEach(s => {
    if (k > 0) {
      const x = Math.round((ends[k - 1] ?? k / w.total) * W)
      if (x > 0 && x < W - 1) {
        const passed = x < fx - 0.5
        // a passed boundary is bright on a dark track and dark on a light one, where the fill is pale too
        const mark = passed ? (isLight ? mix(acc, [0, 0, 0], 0.3) : mix(light, [255, 255, 255], 0.5)) : mix(track, isLight ? [0, 0, 0] : [255, 255, 255], 0.45)
        g.set(x, 0, '│', pack(mark), pack(under(x)))
      }
    }
    k += s.steps.length
  })

  const color = acc
  const single = p.stages.length === 1
  const number = single ? Math.min(w.total, w.pos + 1) : w.stage + 1
  const icon = p.state === 'done' ? '✓' : p.state === 'error' ? '✕' : p.state === 'needs_input' ? '?' : ''
  let shown = pillText(p, t)
  if (W < 28) {
    const { left } = shownProgress(p, t)
    const time = p.state === 'running' && left !== null ? shortLeft(left) : ''
    // a time cut short would read as another one: the step's number stands in where it has no room
    shown = fit(icon || (time && cellsOf(time) <= W - 2 ? time : String(number)), W - 2)
  } else if (icon) shown = `${icon} ${shown}`
  const kw = cellsOf(shown) + 2
  const kx = Math.round(Math.max(0, Math.min(W - kw, fx - kw / 2)))
  const white = pack(inkOn(color))
  // a thin line where each step to come begins, unless the pill stands on it
  if (isTimed(p) && !done && W >= 28) {
    for (let i = w.pos + 1; i < w.total; i++) {
      const x = Math.round((ends[i - 1] ?? 0) * W)
      if (x > kx + kw && x < W - 1) g.set(x, 0, '│', pack(mix(track, isLight ? [0, 0, 0] : [255, 255, 255], 0.3)), pack(track))
    }
  }
  pill(g, 0, kx, kx + kw, () => color)
  g.text(kx + 1, 0, shown, white, pack(color))
  return g.encode()
}

// one row of the terminal: its own Raster, keyed as its row, so a row can be pressed and a frame sends only rows that changed
type StripCells = { key: string; cells: string }

// the terminal's lane (laneAt): the same place in the section's line and every agent's row
const laneCols = (W: number): Lane | null => (W < 70 ? null : { x: Math.round(W * 0.4), w: Math.round(W * 0.24), end: Math.round(W * 0.4) + Math.round(W * 0.24) + 6 })
function laneCells(g: Grid, l: Lane, at: Share | null, color: number[], tint: number[], face: string) {
  const fx = Math.round(l.w * (at?.frac ?? 0))
  const rail = pack(mix(tint, isLight ? [0, 0, 0] : [255, 255, 255], 0.22))
  // the colour itself may be faint on its own tint: the filled part is drawn as a word in it would be
  for (let i = -1; i <= l.w; i++) g.set(l.x + i, 0, i < 0 || i === l.w ? ' ' : '━', i < fx ? pack(wordOn(tint, color)) : rail, pack(tint))
  if (face) {
    const kw = cellsOf(face) + 2
    const kx = l.x + Math.max(0, Math.min(l.w - kw, Math.round(fx - kw / 2)))
    pill(g, 0, kx, kx + kw, () => color)
    g.text(kx + 1, 0, face, pack(inkOn(color)), pack(color))
  }
  const pct = (at ? share(at.frac) : '').padStart(4)
  g.text(l.x + l.w + 1, 0, `${pct} `, pack(dimOn(tint, hex(scheme().dim))), pack(tint))
}

// the line of the step at work, as sectionSvg draws it
function sectionCells(p: Plan, W: number, now: number): string {
  const g = new Grid(W, 1)
  const color = hex(planColor(p))
  const tint = mix(termBg(), color, 0.26)
  pill(g, 0, 0, W, () => tint)
  const { step } = shownProgress(p, now)
  const w = atHead(p)
  const lane = laneCols(W)
  const count = sectionCount(p, w)
  const tail = lane || !step ? count : `${share(step.frac)} · ${count}`
  const dim = pack(dimOn(tint, hex(scheme().dim)))
  const room = (lane ? lane.x - 2 : W - 3 - cellsOf(tail)) - 4
  if (room >= 4) {
    g.text(2, 0, '▸', dim, pack(tint))
    g.text(4, 0, fit(sectionText(p), room), pack(termFg()), pack(tint))
  }
  if (lane) laneCells(g, lane, step, color, tint, step ? (p.state === 'needs_input' ? '?' : shortLeft(step.left)) : '')
  g.text(Math.max(0, W - 2 - cellsOf(tail)), 0, tail, dim, pack(tint))
  return g.encode()
}

// the name at the left, the strip's dots moving behind it while it runs, "tool · N steps · 42s · 18k" at the right
// edge: the tokens go first when the row is narrow, then the tool
function stripCells(v: AgentView, nums: Map<string, number>, W: number, now: number): StripCells[] {
  const out: StripCells[] = []
  const back = termBg()
  const text = pack(termFg())
  const dimFg = hex(scheme().dim)
  const lane = laneCols(W)
  v.rows.forEach((row, y) => {
    const g = new Grid(W, 1)
    if (row.kind === 'team') {
      const tint = mix(back, [128, 128, 128], 0.16)
      pill(g, 0, 0, W, () => tint)
      g.text(2, 0, fit(teamText(row.team, row.members), W - 4), text, pack(tint))
      out.push({ key: `team-${row.team}`, cells: g.encode() })
      return
    }
    const a = row.a
    const look = lookOf(a)
    const c = hex(rowColor(a, look))
    const word = (family: ModelFamily | null) => (family ? MODEL_WORD[isLight ? 'light' : 'dark'][family] : look === 'running' && omarchy ? omarchy.accent : scheme().word[look])
    const tint = mix(back, c, 0.18)
    pill(g, 0, 0, W, () => tint)
    if (look === 'running') {
      for (let col = 1; col < W - 1; col++) {
        let bits = 0
        let glow = 0
        for (let r = 0; r < 4; r++) {
          for (let cc = 0; cc < 2; cc++) {
            const sx = col * 2 + cc + y * 83
            if (hash(sx, r, 5) >= 0.08) continue
            const b = 1 - 0.55 * (isTwinkling ? wave(now, 1900 + hash(sx, r, 6) * 1400, hash(sx, r, 7)) : 0.5)
            bits |= BRAILLE_BITS[r]?.[cc] ?? 0
            glow = Math.max(glow, b)
          }
        }
        if (bits) g.set(col, 0, 0x2800 + bits, pack(mix(tint, c, 0.2 + 0.4 * q(glow))), pack(tint))
      }
    }
    const indent = a.depth > 0 || teamOf(a) ? 2 : 0
    // a running agent's dot breathes; a resting teammate's stands grey
    // a finished, waiting or failed one has its mark there instead, in a colour that reads as text does
    const dotColor = look === 'running' ? mix(tint, c, 0.3 + 0.7 * q(isTwinkling ? wave(now, 1100) : 1)) : look === 'rest' ? c : wordOn(tint, hex(word(rowFamily(a, look))))
    g.text(2 + indent, 0, LOOK_GLYPH[look], pack(dotColor), pack(tint))
    const spec = [a.model ? modelName(a.model) : '', a.effort ?? ''].filter(Boolean).join(' · ')
    const title = (a.depth > 0 ? '↳ ' : '') + a.title
    // its number, the one /mel-agent takes, between the dot and the name
    // (left out below 32 columns, where the row's own words come first)
    const num = W >= 32 ? String(nums.get(a.id) ?? '') : ''
    const start = 4 + indent + (num ? num.length + 1 : 0)
    if (num) g.text(4 + indent, 0, num, pack(dimOn(tint, dimFg)), pack(tint))
    const measure = (t: string) => (t === SEP ? 3 : columnsOf(cellText(t)))
    const tail = rowTail({ ...a, title }, now, lane ? W - 2 - lane.end : W - 2 - start, lane ? 0 : columnsOf(cellText(title)), measure)
    const tx = tail.text ? W - 2 - columnsOf(cellText(tail.text)) : W - 2
    const full = title + (spec ? ` (${spec})` : '')
    const name = fit(full, Math.max(1, (lane ? lane.x - 1 : tx - 1) - start))
    // the model and effort are drawn dimmer than the name; they start where the title ends, as a title may hold " (" too
    const titleEnd = cellText(title).length
    const cut = spec && name.startsWith(' (', titleEnd) ? titleEnd : -1
    const head = cut > 0 ? name.slice(0, cut) : name
    for (let i = -1; i < name.length + 1 && start + i < W - 1; i++) g.set(start + i, 0, ' ', DEFAULT, pack(tint))
    let at = start
    at += g.text(at, 0, head, text, pack(tint))
    const dim = pack(dimOn(tint, dimFg))
    const own = familyOf(a.model)
    if (head !== name) g.text(at, 0, name.slice(head.length), own ? pack(wordOn(tint, hex(word(own)))) : dim, pack(tint))
    if (tail.text) {
      for (let i = -1; i <= columnsOf(cellText(tail.text)); i++) g.set(tx + i, 0, ' ', DEFAULT, pack(tint))
      g.text(tx, 0, tail.text, dim, pack(tint))
      // the tool word in its own colour
      if (tail.tool) g.text(tx, 0, tail.tool, pack(wordOn(tint, hex(word(rowFamily(a, look))))), pack(tint))
    }
    if (lane) {
      const at = shownShare(a, now)
      laneCells(g, lane, at, c, tint, laneFace(look, at))
    }
    out.push({ key: a.id, cells: g.encode() })
  })
  if (v.hidden.length > 0) {
    const g = new Grid(W, 1)
    const tint = mix(back, [128, 128, 128], 0.16)
    pill(g, 0, 0, W, () => tint)
    g.text(2, 0, fit(`+${plural(v.hidden.length, 'more agent')} · ${hiddenText(v.hidden)}`, W - 4), pack(dimOn(tint, dimFg)), pack(tint))
    out.push({ key: '+', cells: g.encode() })
  }
  return out
}

// W is the track's width in cells, S the agent rows': they run the band's whole width, since a row has words to say
// hasRows: the terminal's display profile shows agent rows; without them none is mounted, so none may be sent a frame
// hasSections: the band is wide enough for the line of the step at work
type Band = { requestId: string; W: number; S: number; list: readonly Plan[]; hasRows: boolean; hasSections: boolean }
let band: Band | null = null
let isFrameBusy = false
// a bar twinkles only while Claude works on it; one waiting on the person or left open after the turn stands still
let isTurnLive = false
let frames: { cancel: () => void } | null = null
// when the engine last refused frames of this band for good; the frames rest a second before they try again
let refusedAt: number | null = null
// refused frames in a row: one sent between a redraw and its commit is refused once and the next goes through
let refusedInRow = 0
const REFUSED_MAX = 6

const hasRunningAgents = (p: Plan) => (p.agents ?? []).some(a => isLiveLook(lookOf(a)))
const isGliding = (p: Plan, t: number) => {
  const g = glide.get(p.id)
  return g !== undefined && g.from !== g.to && t - g.at < GLIDE_MS + 100
}
// without the twinkle a running bar alone has nothing to move: a glide starts the frames itself (syncFrames after the cells)
const isAnimated = (p: Plan, t: number) =>
  (isTwinkling && isTurnLive && p.state === 'running') || (hasRunningAgents(p) && (band?.hasRows !== false || (isTwinkling && p.state === 'running'))) || isGliding(p, t)

// what needs every frame: a glide, and the twinkle of what is at work. The rest (an agent's clock, a row that waits) goes by the second
const isFast = (p: Plan, t: number) => isGliding(p, t) || (isTwinkling && ((isTurnLive && p.state === 'running') || (p.agents ?? []).some(a => lookOf(a) === 'running')))
const FAST_MS = 33
const SLOW_MS = 500
let framesMs = 0

// the 30 fps clock runs only while a terminal band has something moving; the second timer starts and stops it
function syncFrames($: EngineInterface, now: number) {
  const isRested = refusedAt === null || now - refusedAt >= 1000
  const isWanted = band !== null && isRested && band.list.some(p => isAnimated(p, now))
  const ms = isWanted && band !== null && band.list.some(p => isFast(p, now)) ? FAST_MS : SLOW_MS
  if (frames && (!isWanted || framesMs !== ms)) {
    frames.cancel()
    frames = null
  }
  if (isWanted && !frames) {
    framesMs = ms
    frames = $.clock.every(ms, () => void animate($))
  }
}

// ---------- terminal tint ----------
// the track's light or dark tint: a theme the person picked wins; "auto", and the default "dark" inside Terminal.app
// (whose stock profiles follow macOS), take the macOS appearance. Off a Mac, "auto" takes the desktop's
// color-scheme (GNOME and the desktops that share its setting). The appearance is read only while a terminal bar
// is on screen, at most every APPEARANCE_MS, and never again once neither command is there
const APPEARANCE_MS = 5000
// a session may stand open for days: ten minutes after the last turn it looks once a minute
let workedAt: number | null = null
function appearanceGap(now: number): number {
  if (isTurnLive || workedAt === null) workedAt = now
  return now - workedAt > 10 * 60_000 ? 60_000 : APPEARANCE_MS
}
let themeSetting = 'dark'
let system: 'unknown' | 'mac' | 'gnome' | 'none' = 'unknown'
let termProgram = ''
let isSystemDark: boolean | null = null
let appearanceAt = -Infinity
let isProbing = false

const followsSystem = () =>
  system !== 'none' &&
  (themeSetting === 'auto' || (themeSetting === 'dark' && (system === 'unknown' || (system === 'mac' && termProgram === 'Apple_Terminal'))))
// an Omarchy theme paints the terminal itself, so its mode wins over the setting and the macOS appearance
const tintIsLight = () => (omarchy ? omarchy.isLight : followsSystem() && isSystemDark !== null ? !isSystemDark : /light/i.test(themeSetting))

// the Omarchy theme is read like the appearance: while a terminal bar is on screen, at most every APPEARANCE_MS, so a
// theme switch follows within seconds; a machine without the file (or a file without an accent) is never read again.
// A read cut short with the draw that asked for it (signal aborted) says nothing about the machine: it is tried again
const OMARCHY_COLORS = 'cat "${XDG_STATE_HOME:-$HOME/.local/state}/omarchy/current/theme/colors.toml"'
let hasOmarchy = true
let omarchyAt = -Infinity

// a Windows computer: none of the looks below is for it, and a bare program name there could find one that lies in the
// folder Claude works in, so what runs there is named by its full path
const isWindows = ($: EngineInterface) => /^([A-Za-z]:|\\\\)/.test($.plugin.root)
async function system32($: EngineInterface, program: string) {
  const root = await $.env.get('SYSTEMROOT').catch(() => undefined)
  return `${root && /^[A-Za-z]:\\[\w\\ .-]*$/.test(root) ? root : 'C:\\Windows'}\\System32\\${program}`
}

async function readOmarchy($: EngineInterface, now: number, signal?: AbortSignal) {
  if (isWindows($)) hasOmarchy = false
  if (!hasOmarchy || now - omarchyAt < appearanceGap(now)) return
  omarchyAt = now
  const r = await $.process.run(['/bin/sh', '-c', OMARCHY_COLORS], { timeoutMs: 2000 }).catch(() => null)
  if (!r && signal?.aborted) return void (omarchyAt = -Infinity)
  const found = r && r.exitCode === 0 ? parseOmarchy(r.stdout) : null
  if (!found) {
    hasOmarchy = false
    omarchy = null
    return
  }
  const was = omarchy
  if (was && was.accent === found.accent && was.isLight === found.isLight && String(was.background) === String(found.background) && String(was.foreground) === String(found.foreground)) return
  omarchy = found
}

// the macOS appearance: the key is missing in light mode, so anything but "Dark" reads as light; null off a Mac
async function readMac($: EngineInterface) {
  const r = await $.process.run(['defaults', 'read', '-g', 'AppleInterfaceStyle'], { timeoutMs: 2000 }).catch(() => null)
  return r ? /dark/i.test(r.stdout) : null
}

// the desktop's color-scheme: 'prefer-dark' or 'prefer-light'; 'default' says nothing, so the theme setting decides
async function readGnome($: EngineInterface) {
  const r = await $.process.run(['gsettings', 'get', 'org.gnome.desktop.interface', 'color-scheme'], { timeoutMs: 2000 }).catch(() => null)
  if (!r || r.exitCode !== 0) return undefined
  return /prefer-dark/.test(r.stdout) ? true : /prefer-light/.test(r.stdout) ? false : null
}

async function probeAppearance($: EngineInterface, now: number, signal?: AbortSignal) {
  if (isWindows($)) system = 'none'
  if (isProbing || !followsSystem() || now - appearanceAt < appearanceGap(now)) return
  isProbing = true
  appearanceAt = now
  try {
    if (system !== 'gnome') {
      const dark = await readMac($)
      if (dark !== null) {
        if (system === 'unknown') {
          const t = await $.process.run(['/bin/sh', '-c', 'printf %s "$TERM_PROGRAM"'], { timeoutMs: 2000 }).catch(() => null)
          termProgram = t?.stdout.trim() ?? ''
          system = 'mac'
        }
        isSystemDark = dark
        return
      }
    }
    const dark = await readGnome($)
    if (dark === undefined && signal?.aborted) return void (appearanceAt = -Infinity)
    if (dark === undefined) {
      // neither command: the theme setting alone decides from here on
      system = 'none'
      return
    }
    system = 'gnome'
    isSystemDark = dark
  } finally {
    isProbing = false
  }
}

async function readTint($: EngineInterface, now: number, signal?: AbortSignal) {
  await readOmarchy($, now, signal)
  if (!omarchy) await probeAppearance($, now, signal)
}

// the first terminal draw of the module's life waits for the appearance: drawn on a guess, a light terminal would show
// a dark bar until the second timer repainted it
let firstTint: Promise<void> | null = null

// reads the appearance when due and repaints the bars at once if the tint changed
async function syncTint($: EngineInterface, now: number) {
  const before = omarchy
  if (band) await readTint($, now)
  const next = tintIsLight()
  if (next === isLight && omarchy === before) return
  isLight = next
  const b = band
  if (b) await blitPlans($, b, b.list, now)
}

// what each key of the band was last sent: a frame sends only cells that changed, so a bar with nothing moving in
// its cells (a fill still empty, or all under the pill) is not blitted the same 30 times a second. A refusal forgets
// it all, so the band is painted whole again once it takes frames
let sent: { band: Band; cells: Map<string, string> } | null = null

// the size goes along, so a band redrawn at another width answers with a deny naming both sizes
function blitPlans($: EngineInterface, b: Band, list: readonly Plan[], now: number, isChangeOnly = false) {
  if (sent?.band !== b) sent = { band: b, cells: new Map() }
  const last = sent.cells
  const blit = (key: string, cells: string, rows: number, columns: number) => {
    if (isChangeOnly && last.get(key) === cells) return []
    last.set(key, cells)
    return [$.ui.blit({ requestId: b.requestId, key, cells, columns, rows }).catch(() => undefined)]
  }
  return Promise.all(
    list.flatMap(p => {
      const v = b.hasRows ? shownAgents(p, now, stripBudget(b.list.length)) : null
      const strips = v ? stripCells(v, NO_NUMBERS, b.S, now) : []
      const section = b.hasSections && hasSection(p) ? blit(`section-${p.id}`, sectionCells(p, b.S, now), 1, b.S) : []
      return [...blit(`track-${p.id}`, trackCells(p, b.W, now), 1, b.W), ...section, ...strips.flatMap(r => blit(`strip-${p.id}-${r.key}`, r.cells, 1, b.S))]
    }),
  )
}

// blits the engine keeps refusing (the band hidden or unmounted, redrawn at another size, or its tree refused) stop
// the frames: the 1 s timer tries one frame again a second later, and a redraw lays the band out anew at once. A
// band shown again without a redraw (folded and unfolded) so comes back within a second instead of staying still
function stopFrames(b: Band, now: number) {
  if (band !== b) return
  refusedAt = now
  refusedInRow = 0
  frames?.cancel()
  frames = null
}

async function animate($: EngineInterface) {
  const b = band
  if (!b || isFrameBusy) return
  isFrameBusy = true
  try {
    const now = await $.clock.now()
    // a redraw while the clock was read laid the band out anew: this frame belongs to the old one
    if (band !== b) return
    const live = b.list.filter(p => isAnimated(p, now))
    if (live.length === 0) return
    const answers = await blitPlans($, b, live, now, true)
    if (!answers.some(a => a?.deny)) {
      refusedInRow = 0
      refusedAt = null
    } else {
      sent = null
      if (++refusedInRow >= REFUSED_MAX) stopFrames(b, now)
    }
  } finally {
    isFrameBusy = false
  }
}


// the shade of a pane's page, for the words in a model's colour: a picture behind the app says which, else the tint
async function paneShade($: EngineInterface, surface: string): Promise<'light' | 'dark'> {
  const picture = surface === 'terminal' ? null : backdropNamed(await backdropOf($))
  return picture?.window ?? (isLight ? 'light' : 'dark')
}

// ---------- engine glue ----------

// the engine's player first (afplay on macOS); PowerShell where it cannot play
function play($: EngineInterface, name: 'decision' | 'done') {
  // turned off in the settings window
  if (!isSoundOn || !tuned().flags[name === 'decision' ? 'chimeAsk' : 'chimeDone']) return
  const file = `${$.plugin.root}/sounds/${name}.wav`.replace(/\//g, '\\')
  // the path goes in through the environment: written into the command, a quote in it (C:\Users\O'Brien) ends the string
  const viaPowerShell = async () =>
    $.process
      .run([isWindows($) ? await system32($, 'WindowsPowerShell\\v1.0\\powershell.exe') : 'powershell', '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '(New-Object Media.SoundPlayer $env:MELS_BETTER_CLAUDE_WAV).PlaySync()'], {
        env: { MELS_BETTER_CLAUDE_WAV: file },
        timeoutMs: 5000,
      })
      .catch(() => undefined)
  // on Windows the engine's player can report success and stay silent, so the system player plays it directly
  if (isWindows($)) {
    void viaPowerShell()
    return
  }
  void $.audio.play({ asset: `sounds/${name}.wav` }).catch(viaPowerShell)
}

// the agents bar is the mod's own; the model never owes it an update
const AGENTS = AGENTS_ID
const isOpenPlan = (p: Plan) => p.id !== AGENTS && p.state === 'running' && !p.stages.flatMap(s => s.steps).every(s => isFinished(s.status))
const isAllFinished = (p: Plan) => {
  const steps = p.stages.flatMap(s => s.steps)
  return steps.length > 0 && steps.every(s => isFinished(s.status))
}

// the person answered a bar waiting on them: back to work, or done when every step already was
function answered(p: Plan, now: number): Plan {
  return isAllFinished(p) ? { ...p, state: 'done', note: null, endedAt: now } : { ...p, state: 'running', note: null }
}

// the bars the main loop's turn end set waiting on a question (Stop), the call that chimed; a subagent's amber is
// quiet and not about the person's next question
const askedIds = new Set<string>()

// the task bars waiting on the person's answer; they chimed when they turned amber
async function waitingIds($: EngineInterface): Promise<string[]> {
  return (await read($, plans)).filter(p => p.id !== AGENTS && p.state === 'needs_input' && askedIds.has(p.id)).map(p => p.id)
}

// a call that puts a question or a plan in front of the person: a bar Claude already set waiting is the one asked about;
// else the latest task bar at work turns amber, never the Agents bar, whose amber means an agent's dialog. The answer
// takes it back to work
async function whileAsking<R>($: EngineInterface, ask: () => Promise<R>): Promise<R> {
  const asked = await waitingIds($)
  const live = asked.length > 0 ? undefined : (await read($, plans)).filter(p => p.state === 'running' && p.id !== AGENTS).pop()
  if (live) await update($, plans, list => list.map(p => (p.id === live.id ? { ...p, state: 'needs_input' as const } : p)))
  if (asked.length === 0) play($, 'decision')
  try {
    return await ask()
  } finally {
    const now = await $.clock.now()
    await update($, plans, list =>
      list.map(p => (p.state !== 'needs_input' ? p : p.id === live?.id ? { ...p, state: 'running' as const } : asked.includes(p.id) ? answered(p, now) : p)),
    )
    for (const id of asked) askedIds.delete(id)
  }
}

// adds or replaces one bar by id; keeps at most MAX_BARS, dropping finished ones first
// computed inside update() from the latest list, so concurrent writers (parallel agents) do not drop each other
function placeBar(list: readonly Plan[], next: Plan): Plan[] {
  const prev = list.find(p => p.id === next.id)
  // an update keeps its row and, unless it brings its own, the agent strips already on it; a new bar goes to the bottom
  // an update keeps the bar's strips and whether the person folded them; the task list moves a bar after every step
  const own = stampWork(prev?.model && !next.model ? { ...next, model: prev.model } : next)
  const kept = prev && !('agents' in next) ? { ...own, agents: prev.agents, agentsDoneAt: prev.agentsDoneAt, isFolded: 'isFolded' in next ? next.isFolded : prev.isFolded } : own
  const rest = prev ? list.map(p => (p.id === next.id ? kept : p)) : [...list, next]
  // the oldest finished bar goes first, then the oldest running one (with its strips); the bar just placed and a bar waiting on the person or showing an
  // error stay while any other can go, though the mod's own Agents bar gives way to them
  const pick = (ok: (p: Plan) => boolean) => rest.findIndex(p => p.id !== next.id && ok(p))
  while (rest.length > MAX_BARS) {
    const ownAgents = next.id === AGENTS ? rest.findIndex(p => p.id === AGENTS) : -1
    const at =
      [pick(p => p.state === 'done'), pick(p => p.state === 'running'), ownAgents, pick(() => true)].find(
        i => i >= 0,
      ) ?? 0
    rest.splice(at, 1)
  }
  return rest
}

function chime($: EngineInterface, prev: PlanState | undefined, next: PlanState) {
  if (next === prev) return
  if (next === 'needs_input') play($, 'decision')
  if (next === 'done') play($, 'done')
}

// builds a bar from the latest stored one inside update(), so back-to-back calls never work from a stale copy;
// make returns a string to refuse, and the list stays as it was
async function editPlan($: EngineInterface, id: string, make: (prev: Plan | null) => Plan | string, isQuiet = false): Promise<Plan | string> {
  let prev: Plan | undefined
  let made = '' as Plan | string
  await update($, plans, list => {
    prev = list.find(p => p.id === id)
    made = make(prev ?? null)
    return typeof made === 'string' ? [...list] : placeBar(list, made)
  })
  if (typeof made === 'string') return made
  if (!isQuiet) chime($, prev?.state, made.state)
  if (!prev) await update($, isOpen, () => true)
  return made
}

// a task-list call mirrored onto its bar, from the latest stored one; the call itself was already answered, so a
// failure here only costs the bar a step. A call that changes nothing (no bar yet to move, nothing readable) is left
// out, and a bar whose last step was deleted is taken away
async function mirror($: EngineInterface, id: string, make: (prev: Plan | null) => Plan | null) {
  let isEmpty = false
  await editPlan($, id, prev => {
    const next = make(prev)
    if (!next) return 'skip'
    if (next.stages.every(s => s.steps.length === 0)) {
      isEmpty = true
      return 'skip'
    }
    // a new task under a finished bar's id keeps only the agents still at work: a bar carried on from the last one
    // brings its strips along, a new one comes without the key
    return prev && !('agents' in next) ? { ...next, ...afresh(prev) } : next
  })
  if (isEmpty) await dropPlan($, id)
}

async function mirrorTasks<R extends { deny?: unknown; isError?: boolean; result?: unknown }>($: EngineInterface, tool: 'TodoWrite' | 'TaskCreate' | 'TaskUpdate', e: { agentId?: string }, ran: R): Promise<R> {
  if (e.agentId || ran.deny !== undefined || ran.isError === true) return ran
  const now = await $.clock.now()
  await mirror($, TASKS_ID, prev => fromTaskTools(prev, tool, e as Record<string, unknown>, now, ran.result)).catch((err: unknown) => $.ui.log(`mels-better-claude: ${String(err)}`))

  return ran
}

// ---------- agents: drawn from engine events alone, no model calls ----------
// each subagent lives on a bar as one state strip: the open task bar it was started under,
// the bar of its parent agent, or the mod's own "Agents" bar when no task is open.
// Module maps: a reload starts them empty; session.start finds the agents still at work again from the bars.
const agentHome = new Map<string, string>() // agentId -> bar id
// an agent's calls in flight, tool_use_id first: the tool, and whether a permission dialog for it is in front of the person.
// Kept per call, since one agent may run several calls at once and only some of them ask.
type Flight = { agentId: string; tool: string; isAsked: boolean }
const flights = new Map<string, Flight>()
let flightCount = 0
// bar id -> when its finished strips fold; each bar keeps its own, so a later batch on another bar never holds it back
const foldAt = new Map<string, number>()

// the mod's own bar mirrors its agents as steps, finished first, so percent and count read done/total
function syncAuto(p: Plan, now: number): Plan {
  const agents = p.agents ?? []
  // a teammate resting between its turns is not finished: the batch is over only when none is at work or waiting for
  // a message, so its strip does not fold away
  const isOver = agents.length > 0 && agents.every(a => (a.state === 'done' || a.state === 'error') && !resting.has(a.id))
  const agentsDoneAt = isOver ? (p.agentsDoneAt ?? now) : null
  if (p.id !== AGENTS) return { ...p, agentsDoneAt }
  const rank = (a: AgentRun) => (a.state === 'done' ? 0 : a.state === 'error' ? 1 : 2)
  const steps: PlanStep[] = [...agents]
    .sort((a, b) => rank(a) - rank(b))
    .map(a => ({ title: a.title, status: a.state === 'done' ? 'done' : a.state === 'error' ? 'error' : 'active', substeps: [] }))
  const state: PlanState = isOver
    ? agents.some(a => a.state === 'error') ? 'error' : 'done'
    : agents.some(a => a.state === 'waiting') ? 'needs_input' : 'running'
  // the pill says how many are still at work; the bar's title already says "Agents"
  const running = agents.filter(a => a.state === 'running' || a.state === 'waiting').length
  // work after a finished batch (a new spawn, a resumed agent, a teammate's next turn) starts the clock over, as the
  // next task under a finished bar's id does
  const startedAt = p.agentsDoneAt && !isOver ? now : p.startedAt
  const isNext = startedAt !== p.startedAt
  return { ...p, ...(isNext ? { scout: undefined } : {}), agentsDoneAt, startedAt, stages: [{ name: isOver ? 'Agents' : `${running} running`, steps }], state }
}

function addRun(p: Plan, run: AgentRun, parentId: string | undefined, now: number): Plan {
  // a batch that has finished makes room for the next one; a teammate only resting between its turns stays, so its
  // next turn has a strip to wake
  const list = p.agentsDoneAt ? keepStrips(p.agents ?? [], a => resting.has(a.id)) : [...(p.agents ?? [])]
  // a child sits under its parent's strip where that strip is, after the parent's own children and not after its
  // later siblings; elsewhere it starts a line of its own
  const parentAt = parentId ? list.findIndex(a => a.id === parentId) : -1
  const parent = list[parentAt]
  let at = list.length
  if (parent) {
    at = parentAt + 1
    while (at < list.length && (list[at]?.depth ?? 0) > parent.depth) at++
  }
  list.splice(at, 0, { ...run, depth: parent ? parent.depth + 1 : 0 })
  return syncAuto({ ...p, agents: list }, now)
}

// puts a strip on its home bar; the home picked can be gone by now (closed, cleared or pushed out), and then the strip
// goes to the mod's own Agents bar. Answers the bar it landed on
async function placeRun($: EngineInterface, run: AgentRun, home: string, parentId: string | undefined, now: number): Promise<string> {
  let isNew = false
  let placed = home
  await update($, plans, list => {
    // two wakes of one agent at once put its strip back only once
    const holder = list.find(p => (p.agents ?? []).some(a => a.id === run.id))
    if (holder) {
      placed = holder.id
      return [...list]
    }
    if (list.some(p => p.id === home)) return list.map(p => (p.id === home ? addRun(p, run, parentId, now) : p))
    placed = AGENTS
    if (list.some(p => p.id === AGENTS)) return list.map(p => (p.id === AGENTS ? addRun(p, run, undefined, now) : p))
    isNew = true
    const auto: Plan = { id: AGENTS, title: 'Agents', kind: 'todo', stages: [], state: 'running', note: null, startedAt: now }
    return placeBar(list, addRun(auto, run, undefined, now))
  })
  if (isNew) await update($, isOpen, () => true)
  return placed
}

// an agent's strip from its calls in flight: amber while any of them has a dialog up, else the latest tool;
// a finished agent stays as it is
async function showAgent($: EngineInterface, agentId: string, endedTool?: string) {
  const mine = [...flights.values()].filter(f => f.agentId === agentId)
  const isAsked = mine.some(f => f.isAsked)
  const tool = isAsked ? 'Needs approval' : (mine.at(-1)?.tool ?? endedTool)
  await editAgent($, agentId, a =>
    a.state === 'running' || a.state === 'waiting' ? runFields({ ...a, state: isAsked ? 'waiting' : 'running', tool: tool ?? a.tool }) : a,
  )
}

function forgetFlights(agentId: string) {
  for (const [id, f] of flights) if (f.agentId === agentId) flights.delete(id)
}

// changes one agent's strip inside the latest list; silent, since a subagent answers to Claude, not to the person
// an agent the map does not know is found again by its strip on a bar: one still running (the mod reloaded while it
// ran, and its call came before session.start rebuilt the map), or one that finished and is resumed under the same id
// (a message sent to it, a teammate's next turn). isWaking is for its loop's own work: a finished strip runs again
async function knowAgent($: EngineInterface, agentId: string, isWaking = false): Promise<boolean> {
  if (agentHome.has(agentId)) return true
  const bar = (await read($, plans)).find(p => (p.agents ?? []).some(a => a.id === agentId))
  const last = isWaking && !bar ? ended.get(agentId) : undefined
  if (last) {
    // its strip went with a finished batch when the bar made room for the next one: it comes back under the main
    // loop's latest open bar, as a new agent would
    ended.delete(agentId)
    const now = await $.clock.now()
    const home = [...(await read($, plans))].reverse().find(p => isOpenPlan(p))?.id ?? AGENTS
    const run: AgentRun = { ...last, state: 'running', tool: 'Starting', startedAt: now, endedAt: null, told: undefined, depth: 0 }
    agentHome.set(agentId, await placeRun($, run, home, undefined, now))
    return true
  }
  if (!bar) return false
  agentHome.set(agentId, bar.id)
  if (!isWaking) return true
  const now = await $.clock.now()
  await update($, plans, list =>
    list.map(p => {
      if (p.id !== bar.id) return p
      const agents = (p.agents ?? []).map(a =>
        a.id === agentId && (a.state === 'done' || a.state === 'error') ? { ...a, state: 'running' as const, tool: 'Starting', startedAt: now, endedAt: null, told: undefined } : a,
      )
      // woken after its batch folded away, it comes back alone: the batch's other finished strips stay out of sight
      // (each one comes back the same way if it is resumed too)
      const isPast = !!p.agentsDoneAt && now - p.agentsDoneAt > FOLD_MS && !agents.some(a => a.state === 'error')
      return syncAuto({ ...p, agents: isPast ? keepStrips(agents, a => a.state !== 'done' || resting.has(a.id)) : agents }, now)
    }),
  )
  return true
}

async function editAgent($: EngineInterface, agentId: string, change: (a: AgentRun) => AgentRun) {
  const home = agentHome.get(agentId)
  if (!home) return
  const now = await $.clock.now()
  let isFolding = false
  await update($, plans, list => {
    const p = list.find(x => x.id === home)
    if (!p?.agents?.some(a => a.id === agentId)) return list
    const next = syncAuto({ ...p, agents: p.agents.map(a => (a.id === agentId ? change(a) : a)) }, now)
    isFolding = !p.agentsDoneAt && next.agentsDoneAt !== null
    // half of a tool call's two events change nothing here: the same list back is no write and no redraw
    return JSON.stringify(next) === JSON.stringify(p) ? list : list.map(x => (x === p ? next : x))
  })
  if (isFolding) foldAt.set(home, now + FOLD_MS + 200)
}

// an agent's run is over: its strip says how it ended. Its own turn.complete has the last word; an end read from
// $.agent.list() (isGuess) only ends a strip still running
async function endAgent($: EngineInterface, agentId: string, isFailed: boolean, tool: string, isGuess = false, isRest = false) {
  const now = await $.clock.now()
  // marked before the strip ends, so the batch it closes is not counted over while the teammate only waits
  if (isRest) resting.add(agentId)
  await editAgent($, agentId, a =>
    isGuess && a.state !== 'running' && a.state !== 'waiting' ? a : runFields({ ...a, state: isFailed ? 'error' : 'done', tool, endedAt: a.endedAt ?? now }),
  )
  const run = (await read($, plans)).flatMap(p => p.agents ?? []).find(a => a.id === agentId)
  if (run) {
    ended.delete(agentId)
    ended.set(agentId, run)
    for (const id of ended.keys()) if (ended.size > ENDED_KEPT) ended.delete(id)
  }
  agentHome.delete(agentId)
  forgetFlights(agentId)
  if (!isGuess && !isRest) resting.delete(agentId)
}

// how $.agent.list() words an agent whose run is over: waiting for a message (a teammate between turns) counts as over
const ENDED: Partial<Record<AgentStatus, { isFailed: boolean; tool: string }>> = {
  completed: { isFailed: false, tool: 'Done' },
  idle: { isFailed: false, tool: 'Done' },
  failed: { isFailed: true, tool: 'Failed' },
  killed: { isFailed: true, tool: 'Stopped' },
}
// agents seen in $.agent.list(): a row gone later means the engine dropped the task of one that ended. A workflow's
// agents are never listed, so an agent never seen there is left to its turn.complete
const listed = new Set<string>()
// strips ended because the list said idle: a teammate between turns, done only for now
const resting = new Set<string>()
// each ended agent's last strip, the latest ENDED_KEPT: an agent can be resumed under the same id (a message sent to
// it, an in-process teammate's next turn) after its strip went with its batch, and gets it back from here
const ended = new Map<string, AgentRun>()
const ENDED_KEPT = 200

// some ends never reach the mod (a teammate in a terminal pane of its own sends no turn.complete here, a finish can be
// missed), so a strip still running is checked against $.agent.list() while any is shown. It brings back only a strip
// it ended itself on an idle row, once that row is at work again (the teammate's next turn, which sends nothing here
// either); an end the agent reported stays, since the list may still say running just after it
async function settleAgents($: EngineInterface) {
  const list = await read($, plans)
  const live = list.flatMap(p => (p.agents ?? []).filter(a => a.state === 'running' || a.state === 'waiting'))
  const idle = list.flatMap(p => (p.agents ?? []).filter(a => a.state === 'done' && resting.has(a.id)))
  if (live.length === 0 && idle.length === 0) return
  const rows = await Promise.resolve()
    .then(() => $.agent.list())
    .catch(() => null)
  if (!rows) return
  for (const row of rows) listed.add(row.id)
  for (const a of live) {
    const row = rows.find(r => r.id === a.id)
    const end = row ? ENDED[row.status] : listed.has(a.id) ? ENDED.completed : undefined
    if (!end || !(await knowAgent($, a.id))) continue
    await endAgent($, a.id, end.isFailed, end.tool, true, row?.status === 'idle')
  }
  for (const a of idle) {
    const row = rows.find(r => r.id === a.id)
    if (row?.status === 'idle') continue
    resting.delete(a.id)
    if (row && !ENDED[row.status]) await knowAgent($, a.id, true)
    // it shut down (or is gone): the batch it held open is over now, and folds on time
    else if (await knowAgent($, a.id)) {
      await editAgent($, a.id, x => x)
      agentHome.delete(a.id)
    }
  }
}

// agents the detail records settled without a turn.complete (a workflow's, a stale remote one): their strips end too
async function endSettled($: EngineInterface) {
  for (const id of takeSettled()) if (await knowAgent($, id)) await endAgent($, id, false, 'Done', true)
}

// the strips' steps, tokens, kind and team follow the detail records: written once, and only when one differs
async function syncRuns($: EngineInterface) {
  const list = await read($, plans)
  if (!list.some(p => (p.agents ?? []).some(a => runFields(a) !== a))) return
  await update($, plans, all => all.map(p => (p.agents?.some(a => runFields(a) !== a) ? { ...p, agents: p.agents.map(runFields) } : p)))
}

// module maps outlive the bars they describe: a bar pushed out past MAX_BARS, a cleared list, an agent
// whose finish never arrived (killed, or started before a reload); drop what no bar holds any more
function forgetGone(list: readonly Plan[]) {
  const bars = new Set(list.map(p => p.id))
  const live = new Set(list.flatMap(p => (p.agents ?? []).filter(a => a.state === 'running' || a.state === 'waiting').map(a => a.id)))
  const shown = new Set(list.flatMap(p => (p.agents ?? []).map(a => a.id)))
  for (const id of lastHead.keys()) if (!bars.has(id)) lastHead.delete(id)
  for (const id of waveFrom.keys()) if (!bars.has(id)) waveFrom.delete(id)
  for (const id of resting) if (!shown.has(id)) resting.delete(id)
  for (const id of drawn.keys()) if (!bars.has(id)) drawn.delete(id)
  for (const id of progressed.keys()) if (!bars.has(id)) progressed.delete(id)
  for (const id of labelled.keys()) if (!bars.has(id)) labelled.delete(id)
  for (const id of glide.keys()) if (!bars.has(id)) glide.delete(id)
  for (const id of stillPhase.keys()) if (!bars.has(id)) stillPhase.delete(id)
  for (const id of lastStrip.keys()) if (!shown.has(id)) lastStrip.delete(id)
  for (const id of drawnRows.keys()) if (!shown.has(id)) drawnRows.delete(id)
  for (const id of listed) if (!shown.has(id)) listed.delete(id)
  for (const id of lanes.keys()) if (!shown.has(id)) lanes.delete(id)
  forgetNotes(shown)
  for (const [id, home] of agentHome) {
    if (bars.has(home) && live.has(id)) continue
    agentHome.delete(id)
    forgetFlights(id)
  }
}

// the main loop's model, read every second: the session's bars take its colour. Each bar at work keeps the model it is
// worked on with, so one that finished stays in its colour when the session goes on with another
async function syncModel($: EngineInterface) {
  const m = await Promise.resolve()
    .then(() => $.session.model())
    .catch(() => '')
  if (typeof m !== 'string' || m === '') return
  sessionModel = m
  if ((await read($, mainModel)) !== m) await update($, mainModel, () => m)
  const isStale = (p: Plan) => p.id !== AGENTS && p.state !== 'done' && p.model !== m
  if ((await read($, plans)).some(isStale)) await update($, plans, list => list.map(p => (isStale(p) ? { ...p, model: m } : p)))
}

// the bars' clocks run while the main loop or an agent works, and stand while the bar waits on the person or between turns
async function syncClocks($: EngineInterface, now: number) {
  const next = (p: Plan, all: readonly Plan[]) => setPaused(p, p.state !== 'needs_input' && (isTurnLive || all.some(hasRunningAgents)), now)
  const list = await read($, plans)
  if (list.some(p => next(p, list) !== p)) await update($, plans, all => all.map(p => next(p, all)))
}

// the time moves a bar, its step and its agents with no event to redraw them: once a share or a time left reads differently, at most every
// PROGRESS_MS (shownProgress), the band is drawn again
const labelled = new Map<string, string>()
async function syncLabels($: EngineInterface, now: number) {
  let isMoved = false
  for (const p of await read($, plans)) {
    if (!((isTimed(p) || p.id === AGENTS) && p.state === 'running') && !hasRunningAgents(p)) continue
    const { step } = shownProgress(p, now)
    const rows = (p.agents ?? []).filter(a => isLiveLook(lookOf(a))).map(a => shownShare(a, now))
    const label = JSON.stringify([percent(p, now), leftLabel(p, now), ...[step, ...rows].map(x => x && [x.frac, shortLeft(x.left)])])
    if (labelled.has(p.id) && labelled.get(p.id) !== label) isMoved = true
    labelled.set(p.id, label)
  }
  if (isMoved && (await read($, isOpen))) await update($, tick, n => n + 1)
}

// Haiku's looks (scout.ts): each item of a bar has its own, a request that is no part of the conversation, and nothing waits
// for it. The bars go by the words of their steps and the usual times until the first ones come, and for good if none
// does. A few at a time; none in a headless run, on a bar at rest, or with the switch off
const looks = new Map<string, { key: string; since: number; at: number; count: number; startedAt: number; isDue: boolean; fails: number }>()
// looks that failed in a row, whatever the item, and until when all of them rest for it
let failsInRow = 0
let restsUntil = -Infinity
const openLooks = new Set<string>()
async function syncScout($: EngineInterface, now: number) {
  if (!isGuessing || now < restsUntil) return
  const list = await read($, plans)
  if (list.length === 0) return void looks.clear()
  // nobody sees the bars: nothing to ask for
  if (!(await read($, isOpen))) return
  const t = tuned()
  const want = { isEach: t.flags.stepLooks, agents: t.flags.agentLooks }
  const factor = paceFactor(t)
  const seen = new Set<string>()
  const due: [Plan, ScoutItem][] = []
  for (const p of list) {
    if (p.id === AGENTS && !t.flags.agentsBar) continue
    const items = itemsOf(p, want)
    const nameOf = (x: ScoutItem) => JSON.stringify([p.id, x.kind, x.id])
    for (const x of items) seen.add(nameOf(x))
    // an agent that waits for the person's permission holds its caller up too
    const agents = p.agents ?? []
    if (p.state !== 'running' || !(agents.some(a => a.state === 'running' && isLiveLook(lookOf(a))) || (isTurnLive && !agents.some(a => a.state === 'waiting')))) continue
    const atWork = items.filter(x => x.since !== null).length
    for (const x of items) {
      const name = nameOf(x)
      const startedAt = x.kind === 'agent' ? (x.since ?? 0) : p.startedAt
      const held = looks.get(name)
      const was = held?.startedAt === startedAt ? held : { key: '', since: now, at: -Infinity, count: 0, startedAt, isDue: true, fails: 0 }
      if (held !== was || was.key !== x.key) {
        // the first change not yet looked at starts the wait, so many in a row do not put the look off for good
        looks.set(name, { ...was, key: x.key, since: was.isDue ? was.since : now, isDue: true })
        continue
      }
      // with nothing heard of it since, a look can wait; one that failed is asked for again later and later
      const isQuiet = heardAt(x.kind === 'agent' ? x.id : '') <= was.at
      const later = 2 ** Math.min(5, was.fails)
      const isTime = was.isDue ? now - was.since >= SETTLE_MS && now - was.at >= LOOK_GAP_MS * factor * later : x.since !== null && now - was.at >= beatMs(now - x.since, atWork) * factor * later * (isQuiet ? QUIET : 1)
      if (isTime && was.count < LOOKS_MAX) due.push([p, x])
    }
  }
  for (const name of looks.keys()) if (!seen.has(name)) looks.delete(name)
  if (due.length === 0 || openLooks.size >= LOOKS_OPEN) return
  const surfaces = await Promise.resolve().then(() => $.session.surfaces()).catch(() => [])
  const profiles = await Promise.all(surfaces.map(x => profileOf($, x)))
  // asked once there is someone to see it, so nothing is counted as asked before
  if (!profiles.some(x => x.bars)) return
  for (const [p, x] of due) {
    if (openLooks.size >= LOOKS_OPEN) return
    const name = JSON.stringify([p.id, x.kind, x.id])
    // one at a time of each, so an older answer never lands on a newer one
    if (openLooks.has(name)) continue
    const was = looks.get(name)
    const look = lookAt(p, x, now)
    if (!was || !look) continue
    // counted whatever comes back, so a failing service is asked no more often than a working one
    looks.set(name, { ...was, at: now, count: was.count + 1, isDue: false })
    openLooks.add(name)
    void takeLook($, p.id, p.startedAt, look)
      .catch(() => false)
      .then(isGood => {
        failsInRow = isGood ? 0 : failsInRow + 1
        if (failsInRow >= FAILS_MAX) {
          failsInRow = 0
          restsUntil = now + REST_MS
        }
        const held = looks.get(name)
        // one that failed is owed still, or an item asked for once would never have its answer
        if (held) looks.set(name, isGood ? { ...held, fails: 0 } : { ...held, fails: held.fails + 1, isDue: true })
        openLooks.delete(name)
      })
  }
}
// whether an answer came that could be read
async function takeLook($: EngineInterface, id: string, startedAt: number, look: ScoutLook): Promise<boolean> {
  const t = tuned()
  const { model } = t.duties.looks
  const r = await $.model.complete({
    model: model === 'session' && sessionModel !== '' ? sessionModel : model === 'session' ? 'haiku' : model,
    system: look.system,
    prompt: look.prompt,
    schema: SCHEMAS[look.kind],
    maxTokens: look.kind === 'job' ? 1500 : 400,
    timeoutMs: 25_000,
    ...effortOf(t, 'looks'),
  })
  const said = r.isAnswered ? readReply(r.text, look) : null
  if (!said) {
    $.ui.log(`mels-better-claude: a look at the ${look.kind} gave nothing (${r.isAnswered ? 'not readable' : r.reason})`, { to: 'debug' })
    return false
  }
  // turned off while it was out
  if (isGuessing) await update($, plans, list => list.map(p => (p.id === id && p.startedAt === startedAt ? withSaid(p, look, said) : p)))
  return true
}

// what finished here teaches the next estimates (history.ts): read at the start, written as a job or an agent ends. The store
// is read again before each write, as other sessions add to it too
const PAST = 'past'
const learned = new Set<string>()
async function syncPast($: EngineInterface, list: readonly Plan[]) {
  if (!tuned().flags.learn) return
  const all = list.map(learnt)
  const fresh = (items: Past[]) => items.filter(p => !learned.has(`${p.i} ${p.t}`)).map(p => ({ ...p, t: masked(p.t).slice(0, TEXT_MAX) }))
  const jobs = fresh(all.flatMap(x => x.jobs))
  const agents = fresh(all.flatMap(x => x.agents))
  if (jobs.length + agents.length === 0) return
  for (const p of all.flatMap(x => [...x.jobs, ...x.agents])) learned.add(`${p.i} ${p.t}`)
  if (learned.size > 1000) learned.clear()
  const held = asKnown((await fromStore($, PAST)) ?? getKnown())
  const next = { jobs: withPast(held.jobs, jobs, true), agents: withPast(held.agents, agents) }
  setKnown(next)
  await Promise.resolve()
    .then(() => $.store.set(PAST, next))
    .catch(() => {})
}

// the settings window's Forget: what was learnt of past jobs and agents goes, here and in the store
async function forgetPast($: EngineInterface) {
  setKnown(asKnown(null))
  await Promise.resolve()
    .then(() => $.store.delete(PAST))
    .catch(() => {})
  await holdChoices($)
  $.ui.toast('The times of past jobs and agents are forgotten')
}

// folds a bar's agent strips away or shows them again; the bar itself stays, its pill naming only the stage and step
async function foldPlan($: EngineInterface, id: string) {
  await update($, plans, list => list.map(p => (p.id === id ? { ...p, isFolded: !p.isFolded } : p)))
}

// auto-close is on until the person turns it off: a finished bar stays until it is closed when it is off. On, a finished bar leaves
// on its own doneStaysMs after it finished, once none of its agents is still at work; a failed bar or one waiting on
// the person stays until it is closed, since it still asks for attention. /progress-autoclose turns it on and off
// (kept in the store, so a new session keeps the choice); the seconds are the doneBarSeconds option in /config
const AUTOCLOSE = 'autoclose'
let isAutoClose = true
let doneStaysMs = 30_000
// the Agents bar has no end of its own: it finished when its last agent did
const endOf = (p: Plan) => (p.id === AGENTS ? p.agentsDoneAt : p.endedAt)
// an agent that rests between its turns (a teammate idle or waiting for a message) is still alive: its bar stays
const hasAliveAgents = (p: Plan) => hasRunningAgents(p) || (p.agents ?? []).some(a => lookOf(a) === 'rest' || resting.has(a.id))
const hasLeft = (p: Plan, now: number) => {
  const end = endOf(p)
  return isAutoClose && p.state === 'done' && end != null && now - end >= doneStaysMs && !hasAliveAgents(p)
}

// the settings window (the ⚙ in the footer, /progress-settings) turns auto-close, the sounds and the footer's
// figure on and off: each choice is kept in the store, as auto-close always was, and holds at once with no reload. The
// two options of /config (twinkle, doneBarSeconds) it sets the way the menu does, which reloads the mod
const SOUNDS = 'sounds'
const SPEED_SHOWN = 'speedShown'
const CONTEXT_SHOWN = 'contextShown'
const CONTEXT_PANE = 'mels-better-claude-context'
let isSoundOn = true
let isSpeedShown = true
let isContextShown = true
const NEXT_STEPS = 'nextSteps'
const PROMPT_BUTTONS = 'promptButtons'
const TIME_GUESS = 'timeGuess'
let isGuessing = true
// the desktop's "You should know" notes (should-know-card.tsx)
const SHOULD_KNOW = 'shouldKnow'
let isKnowOn = true
// next steps: where a suggestion is asked for (off, only with a terminal attached, any surface); the answer length and
// the skills list are options of /config
let nextStepsMode: NextMode = 'off'
let isPromptButtonsOn = true
// the session has the `voice` command (checked at session start)
let isVoiceShown = false
// when the voice command was last looked for
let voiceCheckedAt = 0
let minAnswerChars = 80
let isSuggestingSkills = true
// whether the main thread's last tool call this turn left the floor to the person, and a count of turn starts (a fork that outlives its turn is dropped)
let isHandedOver = false
let turnSeq = 0
// whether the main turn now running (or the next one) was started by the person; true until a submit says otherwise
let submitByPerson = true
let turnByPerson = true
const SETTINGS = 'settings'
// the seconds a finished bar stays that the window offers; /config takes any
const STAYS = [10, 30, 60]

// the window's words in the 35 languages the desktop app speaks, fields in the order of WORD_KEYS: two section heads,
// a title and a line for each setting, the two states of a switch, the seconds (`{n}`); `{v}` is the footer's figure
const WORD_KEYS = ['g1', 'g2', 'fx', 'fxd', 'sp', 'spd', 'ac', 'acd', 'st', 'std', 'sn', 'snd', 'enabled', 'disabled', 'secs', 'cx', 'cxd', 'ns', 'nsd', 'pb', 'pbd', 'off', 'term', 'every'] as const
type Words = Record<(typeof WORD_KEYS)[number], string>
const WORDS: Record<string, string> = {
  en: 'Appearance|Behavior|Effects|Twinkling dots in the bar and the agent rows|Speed|Show {v} in the footer|Auto-close|A finished bar leaves on its own|Stays for|How long a finished bar stays|Sounds|A chime on a question and on the finish|On|Off|{n} s|Context bar|Show how full the context window is in the footer|Next steps|Suggested prompts after an answer (one model call each)|Prompt buttons|Send and voice buttons beside the prompt|Off|Terminal|Everywhere',
  ru: 'Вид|Поведение|Эффекты|Мерцание точек в полосе и строках агентов|Скорость|Показывать {v} в футере|Автозакрытие|Готовая полоса уходит сама|Время показа|Сколько готовая полоса видна|Звуки|Сигнал при вопросе и финише|Вкл|Выкл|{n} с|Полоса контекста|Показывать в футере, насколько заполнено контекстное окно|Следующие шаги|Подсказки запросов после ответа (один вызов модели на каждую)|Кнопки запроса|Кнопки отправки и голоса рядом с запросом|Выкл|Терминал|Везде',
  uk: 'Вигляд|Поведінка|Ефекти|Мерехтіння точок у смузі та рядках агентів|Швидкість|Показувати {v} у футері|Автозакриття|Готова смуга зникає сама|Час показу|Скільки готова смуга видна|Звуки|Сигнал при питанні й завершенні|Увімк|Вимк|{n} с|Смуга контексту|Показувати в футері, наскільки заповнене контекстне вікно|Наступні кроки|Підказки запитів після відповіді (один виклик моделі на кожну)|Кнопки запиту|Кнопки надсилання й голосу біля запиту|Вимк|Термінал|Скрізь',
  de: 'Darstellung|Verhalten|Effekte|Funkelnde Punkte im Balken und in den Agentenzeilen|Tempo|{v} in der Fußzeile zeigen|Automatisch schließen|Ein fertiger Balken geht von selbst|Anzeigedauer|Wie lange ein fertiger Balken bleibt|Töne|Signal bei Frage und Abschluss|An|Aus|{n} s|Kontextleiste|Zeigt in der Fußzeile, wie voll das Kontextfenster ist|Nächste Schritte|Vorgeschlagene Eingaben nach einer Antwort (je ein Modellaufruf)|Eingabe-Schaltflächen|Senden- und Sprach-Schaltflächen neben der Eingabe|Aus|Terminal|Überall',
  fr: 'Apparence|Comportement|Effets|Points scintillants dans la barre et les lignes d’agents|Vitesse|Afficher {v} dans le pied de page|Fermeture auto|Une barre terminée part d’elle-même|Reste affichée|Combien de temps une barre terminée reste|Sons|Un signal en cas de question et à la fin|Oui|Non|{n} s|Barre de contexte|Affiche dans le pied de page le remplissage de la fenêtre de contexte|Étapes suivantes|Invites suggérées après une réponse (un appel au modèle chacune)|Boutons de saisie|Boutons d’envoi et de voix à côté de la saisie|Non|Terminal|Partout',
  es: 'Apariencia|Comportamiento|Efectos|Puntos que destellan en la barra y las filas de agentes|Velocidad|Mostrar {v} en el pie de página|Cierre automático|Una barra terminada se cierra sola|Permanece|Cuánto se queda una barra terminada|Sonidos|Un aviso ante una pregunta y al terminar|Sí|No|{n} s|Barra de contexto|Muestra en el pie cuánto se ha llenado la ventana de contexto|Próximos pasos|Mensajes sugeridos tras una respuesta (una llamada al modelo cada uno)|Botones del mensaje|Botones de enviar y de voz junto al mensaje|No|Terminal|En todas partes',
  'es-419': 'Apariencia|Comportamiento|Efectos|Puntos que destellan en la barra y las filas de agentes|Velocidad|Mostrar {v} en el pie de página|Cierre automático|Una barra terminada se cierra sola|Permanece|Cuánto tiempo queda una barra terminada|Sonidos|Un aviso ante una pregunta y al terminar|Sí|No|{n} s|Barra de contexto|Muestra en el pie cuánto se ha llenado la ventana de contexto|Próximos pasos|Mensajes sugeridos después de una respuesta (una llamada al modelo cada uno)|Botones del mensaje|Botones de enviar y de voz junto al mensaje|No|Terminal|En todas partes',
  'pt-BR': 'Aparência|Comportamento|Efeitos|Pontos que cintilam na barra e nas linhas dos agentes|Velocidade|Mostrar {v} no rodapé|Fechar sozinho|Uma barra concluída sai sozinha|Fica por|Quanto tempo uma barra concluída fica|Sons|Um aviso em pergunta e conclusão|Sim|Não|{n} s|Barra de contexto|Mostra no rodapé o quanto da janela de contexto está cheio|Próximos passos|Prompts sugeridos após uma resposta (uma chamada ao modelo cada)|Botões do prompt|Botões de enviar e de voz ao lado do prompt|Não|Terminal|Em todo lugar',
  it: 'Aspetto|Comportamento|Effetti|Punti che scintillano nella barra e nelle righe degli agenti|Velocità|Mostra {v} nel piè di pagina|Chiusura automatica|Una barra finita se ne va da sola|Resta per|Quanto resta una barra finita|Suoni|Un segnale per domanda e fine|Sì|No|{n} s|Barra del contesto|Mostra nel piè di pagina quanto è piena la finestra di contesto|Prossimi passi|Prompt suggeriti dopo una risposta (una chiamata al modello ciascuno)|Pulsanti del prompt|Pulsanti di invio e voce accanto al prompt|No|Terminale|Ovunque',
  nl: 'Weergave|Gedrag|Effecten|Fonkelende stippen in de balk en de agentregels|Snelheid|{v} in de voettekst tonen|Automatisch sluiten|Een voltooide balk verdwijnt vanzelf|Blijft staan|Hoe lang een voltooide balk blijft|Geluiden|Een signaal bij een vraag en het einde|Aan|Uit|{n} s|Contextbalk|Toont in de voettekst hoe vol het contextvenster is|Volgende stappen|Voorgestelde prompts na een antwoord (elk één modelaanroep)|Promptknoppen|Verzend- en spraakknoppen naast de prompt|Uit|Terminal|Overal',
  da: 'Udseende|Adfærd|Effekter|Glimtende prikker i bjælken og agentlinjerne|Hastighed|Vis {v} i sidefoden|Luk automatisk|En færdig bjælke forsvinder af sig selv|Bliver i|Hvor længe en færdig bjælke bliver|Lyde|Et signal ved spørgsmål og afslutning|Til|Fra|{n} s|Kontekstlinje|Viser i sidefoden, hvor fuldt kontekstvinduet er|Næste trin|Foreslåede prompter efter et svar (ét modelkald hver)|Prompt-knapper|Send- og stemmeknapper ved siden af prompten|Fra|Terminal|Overalt',
  sv: 'Utseende|Beteende|Effekter|Glittrande punkter i stapeln och agentraderna|Hastighet|Visa {v} i sidfoten|Stäng automatiskt|En klar stapel försvinner av sig själv|Stannar i|Hur länge en klar stapel stannar kvar|Ljud|En signal vid frågor och slut|På|Av|{n} s|Kontextfält|Visar i sidfoten hur fullt kontextfönstret är|Nästa steg|Föreslagna prompter efter ett svar (ett modellanrop vardera)|Promptknappar|Skicka- och röstknappar vid prompten|Av|Terminal|Överallt',
  nb: 'Utseende|Atferd|Effekter|Glitrende prikker i linjen og agentradene|Hastighet|Vis {v} i bunnteksten|Lukk automatisk|En ferdig linje forsvinner av seg selv|Blir i|Hvor lenge en ferdig linje blir|Lyder|Et signal ved spørsmål og slutt|På|Av|{n} s|Kontekstlinje|Viser i bunnteksten hvor fullt kontekstvinduet er|Neste steg|Foreslåtte prompter etter et svar (ett modellkall hver)|Promptknapper|Send- og stemmeknapper ved siden av prompten|Av|Terminal|Overalt',
  fi: 'Ulkoasu|Toiminta|Tehosteet|Tuikkivat pisteet palkissa ja agenttiriveillä|Nopeus|Näytä {v} alatunnisteessa|Sulje automaattisesti|Valmis palkki poistuu itsestään|Näkyy|Kuinka kauan valmis palkki näkyy|Äänet|Merkkiääni kysymyksestä ja valmistumisesta|Päällä|Pois|{n} s|Kontekstipalkki|Näyttää alatunnisteessa, kuinka täynnä kontekstiikkuna on|Seuraavat vaiheet|Ehdotetut kehotteet vastauksen jälkeen (yksi mallikutsu kullekin)|Kehotepainikkeet|Lähetys- ja äänipainikkeet kehotteen vieressä|Pois|Pääte|Kaikkialla',
  tr: 'Görünüm|Davranış|Efektler|Çubukta ve ajan satırlarında parıldayan noktalar|Hız|Alt bilgide {v} göster|Otomatik kapat|Biten çubuk kendiliğinden kalkar|Kalma süresi|Biten çubuk ne kadar kalır|Sesler|Soru ve bitişte uyarı sesi|Açık|Kapalı|{n} sn|Bağlam çubuğu|Alt bilgide bağlam penceresinin ne kadar dolu olduğunu gösterir|Sonraki adımlar|Bir yanıttan sonra önerilen istemler (her biri için bir model çağrısı)|İstem düğmeleri|İstemin yanında gönder ve ses düğmeleri|Kapalı|Terminal|Her yerde',
  id: 'Tampilan|Perilaku|Efek|Titik berkelip di bilah dan baris agen|Kecepatan|Tampilkan {v} di footer|Tutup otomatis|Bilah yang selesai hilang sendiri|Tampil selama|Berapa lama bilah yang selesai tetap tampil|Suara|Bunyi saat pertanyaan dan selesai|Aktif|Nonaktif|{n} dtk|Bilah konteks|Tampilkan seberapa penuh jendela konteks di footer|Langkah berikutnya|Prompt yang disarankan setelah jawaban (satu panggilan model masing-masing)|Tombol prompt|Tombol kirim dan suara di samping prompt|Nonaktif|Terminal|Di mana saja',
  fil: 'Hitsura|Gawi|Mga epekto|Kumikislap na tuldok sa bar at sa mga hanay ng agent|Bilis|Ipakita ang {v} sa footer|Kusang pagsara|Kusang nawawala ang tapos na bar|Tagal|Gaano katagal nananatili ang tapos na bar|Mga tunog|Tunog sa tanong at pagtatapos|On|Off|{n} s|Context bar|Ipakita sa footer kung gaano na kapuno ang context window|Mga susunod na hakbang|Mga iminumungkahing prompt pagkatapos ng sagot (isang tawag sa model bawat isa)|Mga button ng prompt|Mga button ng send at boses sa tabi ng prompt|Off|Terminal|Saanman',
  vi: 'Giao diện|Hành vi|Hiệu ứng|Chấm lấp lánh trong thanh và các dòng tác tử|Tốc độ|Hiện {v} ở chân trang|Tự đóng|Thanh đã xong tự biến mất|Hiển thị trong|Thanh đã xong ở lại bao lâu|Âm thanh|Tiếng báo khi hỏi và khi xong|Bật|Tắt|{n} giây|Thanh ngữ cảnh|Hiển thị cửa sổ ngữ cảnh đã đầy bao nhiêu ở chân trang|Bước tiếp theo|Gợi ý lời nhắc sau câu trả lời (mỗi gợi ý một lần gọi mô hình)|Nút lời nhắc|Nút gửi và giọng nói cạnh lời nhắc|Tắt|Terminal|Mọi nơi',
  th: 'รูปลักษณ์|การทำงาน|เอฟเฟกต์|จุดระยิบระยับในแถบและแถวของเอเจนต์|ความเร็ว|แสดง {v} ที่ส่วนท้าย|ปิดอัตโนมัติ|แถบที่เสร็จแล้วหายไปเอง|แสดงนาน|แถบที่เสร็จแล้วอยู่นานเท่าไร|เสียง|เสียงเตือนเมื่อมีคำถามและเสร็จสิ้น|เปิด|ปิด|{n} วิ|แถบบริบท|แสดงว่าหน้าต่างบริบทเต็มเท่าใดที่ส่วนท้าย|ขั้นตอนถัดไป|พรอมต์ที่แนะนำหลังคำตอบ (เรียกโมเดลหนึ่งครั้งต่อรายการ)|ปุ่มพรอมต์|ปุ่มส่งและเสียงข้างพรอมต์|ปิด|เทอร์มินัล|ทุกที่',
  ja: '表示|動作|エフェクト|バーとエージェント行のドットがきらめく|速度|フッターに {v} を表示|自動で閉じる|完了したバーが自動で消える|表示時間|完了したバーを残す時間|サウンド|質問・完了時に音を鳴らす|オン|オフ|{n}秒|コンテキストバー|コンテキストウィンドウの使用量をフッターに表示|次のステップ|回答後に提案するプロンプト（1件につきモデル呼び出し1回）|プロンプトボタン|プロンプトの横に送信・音声ボタンを表示|オフ|ターミナル|すべて',
  ko: '표시|동작|효과|막대와 에이전트 줄의 점이 반짝임|속도|하단에 {v} 표시|자동 닫기|완료된 막대가 스스로 사라짐|표시 시간|완료된 막대가 남아 있는 시간|소리|질문, 완료 시 알림음|켬|끔|{n}초|컨텍스트 막대|컨텍스트 창이 얼마나 찼는지 하단에 표시|다음 단계|답변 후 제안하는 프롬프트(각각 모델 호출 1회)|프롬프트 버튼|프롬프트 옆에 전송 및 음성 버튼 표시|끔|터미널|모든 곳',
  'zh-CN': '外观|行为|特效|进度条和代理行中的点会闪烁|速度|在页脚显示 {v}|自动关闭|完成的进度条自动消失|停留时间|完成的进度条保留多久|声音|提问和完成时发出提示音|开|关|{n} 秒|上下文条|在页脚显示上下文窗口的占用程度|下一步|回答后建议的提示（每条一次模型调用）|提示按钮|在提示框旁显示发送和语音按钮|关|终端|所有位置',
  'zh-TW': '外觀|行為|特效|進度條和代理列中的點會閃爍|速度|在頁尾顯示 {v}|自動關閉|完成的進度條自動消失|停留時間|完成的進度條保留多久|聲音|提問和完成時發出提示音|開|關|{n} 秒|上下文條|在頁尾顯示上下文視窗的使用程度|下一步|回答後建議的提示（每則一次模型呼叫）|提示按鈕|在提示框旁顯示傳送和語音按鈕|關|終端機|所有位置',
  hi: 'रूप|व्यवहार|इफ़ेक्ट|बार और एजेंट पंक्तियों में टिमटिमाते बिंदु|गति|फ़ुटर में {v} दिखाएँ|अपने-आप बंद|पूरा हुआ बार खुद हट जाता है|दिखने का समय|पूरा हुआ बार कितनी देर दिखे|आवाज़ें|सवाल और पूरा होने पर संकेत|चालू|बंद|{n} से|संदर्भ बार|फ़ुटर में दिखाएँ कि संदर्भ विंडो कितनी भरी है|अगले कदम|उत्तर के बाद सुझाए गए प्रॉम्प्ट (हर एक के लिए एक मॉडल कॉल)|प्रॉम्प्ट बटन|प्रॉम्प्ट के पास भेजने और आवाज़ के बटन|बंद|टर्मिनल|हर जगह',
  bho: 'रूप|बेवहार|इफ़ेक्ट|बार आ एजेंट के पंक्ति में टिमटिमात बिंदु|रफ़्तार|फ़ुटर में {v} देखाईं|अपने से बंद|पूरा भइल बार अपने से हट जाला|देखाए के समय|पूरा भइल बार केतना देर रही|आवाज|सवाल आ पूरा भइला पर संकेत|चालू|बंद|{n} से|संदर्भ बार|फ़ुटर में देखाईं कि संदर्भ विंडो केतना भरल बा|अगिला कदम|जवाब के बाद सुझावल प्रॉम्प्ट (हर एक खातिर एक मॉडल कॉल)|प्रॉम्प्ट बटन|प्रॉम्प्ट के बगल में भेजे आ आवाज़ के बटन|बंद|टर्मिनल|हर जगह',
  mr: 'स्वरूप|वर्तन|इफेक्ट्स|बार आणि एजंट ओळींमध्ये लुकलुकणारे ठिपके|वेग|फूटरमध्ये {v} दाखवा|आपोआप बंद|पूर्ण झालेला बार आपोआप जातो|दिसण्याचा वेळ|पूर्ण झालेला बार किती वेळ दिसतो|आवाज|प्रश्न आणि पूर्ण झाल्यावर संकेत|सुरू|बंद|{n} से|संदर्भ बार|फूटरमध्ये संदर्भ विंडो किती भरली आहे ते दाखवा|पुढील पावले|उत्तरानंतर सुचवलेले प्रॉम्प्ट (प्रत्येकासाठी एक मॉडेल कॉल)|प्रॉम्प्ट बटणे|प्रॉम्प्टच्या शेजारी पाठवा आणि आवाजाची बटणे|बंद|टर्मिनल|सर्वत्र',
  gu: 'દેખાવ|વર્તન|ઇફેક્ટ્સ|બાર અને એજન્ટ પંક્તિઓમાં ઝબકતા બિંદુઓ|ઝડપ|ફૂટરમાં {v} બતાવો|આપમેળે બંધ|પૂર્ણ થયેલો બાર જાતે જ જાય છે|દેખાવાનો સમય|પૂર્ણ થયેલો બાર કેટલો સમય રહે|અવાજો|પ્રશ્ન અને પૂર્ણ થવા પર સંકેત|ચાલુ|બંધ|{n} સે|સંદર્ભ બાર|ફૂટરમાં સંદર્ભ વિન્ડો કેટલી ભરાઈ છે તે બતાવો|આગળનાં પગલાં|જવાબ પછી સૂચવેલા પ્રોમ્પ્ટ (દરેક માટે એક મોડેલ કૉલ)|પ્રોમ્પ્ટ બટન|પ્રોમ્પ્ટ પાસે મોકલો અને અવાજના બટન|બંધ|ટર્મિનલ|બધે',
  bn: 'চেহারা|আচরণ|ইফেক্ট|বার ও এজেন্টের সারিতে ঝিকমিক বিন্দু|গতি|ফুটারে {v} দেখান|নিজে থেকে বন্ধ|শেষ হওয়া বার নিজেই সরে যায়|দেখানোর সময়|শেষ হওয়া বার কতক্ষণ থাকে|শব্দ|প্রশ্ন ও শেষ হলে সংকেত|চালু|বন্ধ|{n} সেকেন্ড|কনটেক্সট বার|ফুটারে দেখান কনটেক্সট উইন্ডো কতটা ভরেছে|পরবর্তী ধাপ|উত্তরের পর প্রস্তাবিত প্রম্পট (প্রতিটির জন্য একটি মডেল কল)|প্রম্পট বোতাম|প্রম্পটের পাশে পাঠান ও ভয়েস বোতাম|বন্ধ|টার্মিনাল|সবখানে',
  ta: 'தோற்றம்|நடத்தை|விளைவுகள்|பட்டையிலும் முகவர் வரிசைகளிலும் மின்னும் புள்ளிகள்|வேகம்|அடிக்குறிப்பில் {v} காட்டு|தானாக மூடு|முடிந்த பட்டை தானாக மறையும்|காட்டும் நேரம்|முடிந்த பட்டை எவ்வளவு நேரம் இருக்கும்|ஒலிகள்|கேள்வி, முடிவில் ஒலி|ஆன்|ஆஃப்|{n} வி|சூழல் பட்டை|சூழல் சாளரம் எவ்வளவு நிரம்பியுள்ளது என்பதை அடிக்குறிப்பில் காட்டு|அடுத்த படிகள்|பதிலுக்குப் பின் பரிந்துரைக்கப்படும் ப்ராம்ப்ட்கள் (ஒவ்வொன்றுக்கும் ஒரு மாடல் அழைப்பு)|ப்ராம்ப்ட் பொத்தான்கள்|ப்ராம்ப்ட் அருகே அனுப்பு மற்றும் குரல் பொத்தான்கள்|ஆஃப்|டெர்மினல்|எல்லா இடங்களிலும்',
  te: 'రూపం|ప్రవర్తన|ప్రభావాలు|బార్ మరియు ఏజెంట్ వరుసలలో మెరిసే చుక్కలు|వేగం|అడుగున {v} చూపించు|స్వయంగా మూసివేత|పూర్తయిన బార్ దానంతటదే వెళ్తుంది|చూపే సమయం|పూర్తయిన బార్ ఎంతసేపు ఉంటుంది|శబ్దాలు|ప్రశ్న, ముగింపులో సంకేతం|ఆన్|ఆఫ్|{n} సె|సందర్భ బార్|సందర్భ విండో ఎంత నిండిందో అడుగున చూపండి|తదుపరి దశలు|సమాధానం తర్వాత సూచించే ప్రాంప్ట్‌లు (ఒక్కోదానికి ఒక మోడల్ కాల్)|ప్రాంప్ట్ బటన్లు|ప్రాంప్ట్ పక్కన పంపు మరియు వాయిస్ బటన్లు|ఆఫ్|టెర్మినల్|ప్రతిచోటా',
  kn: 'ನೋಟ|ನಡವಳಿಕೆ|ಪರಿಣಾಮಗಳು|ಬಾರ್ ಮತ್ತು ಏಜೆಂಟ್ ಸಾಲುಗಳಲ್ಲಿ ಮಿನುಗುವ ಚುಕ್ಕೆಗಳು|ವೇಗ|ಅಡಿಯಲ್ಲಿ {v} ತೋರಿಸಿ|ಸ್ವಯಂ ಮುಚ್ಚು|ಮುಗಿದ ಬಾರ್ ತಾನಾಗಿ ಹೋಗುತ್ತದೆ|ತೋರಿಸುವ ಸಮಯ|ಮುಗಿದ ಬಾರ್ ಎಷ್ಟು ಹೊತ್ತು ಇರುತ್ತದೆ|ಶಬ್ದಗಳು|ಪ್ರಶ್ನೆ ಮತ್ತು ಮುಕ್ತಾಯದಲ್ಲಿ ಸಂಕೇತ|ಆನ್|ಆಫ್|{n} ಸೆ|ಸಂದರ್ಭ ಬಾರ್|ಸಂದರ್ಭ ವಿಂಡೋ ಎಷ್ಟು ತುಂಬಿದೆ ಎಂಬುದನ್ನು ಅಡಿಟಿಪ್ಪಣಿಯಲ್ಲಿ ತೋರಿಸಿ|ಮುಂದಿನ ಹಂತಗಳು|ಉತ್ತರದ ನಂತರ ಸೂಚಿಸುವ ಪ್ರಾಂಪ್ಟ್‌ಗಳು (ಪ್ರತಿಯೊಂದಕ್ಕೂ ಒಂದು ಮಾಡೆಲ್ ಕರೆ)|ಪ್ರಾಂಪ್ಟ್ ಬಟನ್‌ಗಳು|ಪ್ರಾಂಪ್ಟ್ ಪಕ್ಕದಲ್ಲಿ ಕಳುಹಿಸು ಮತ್ತು ಧ್ವನಿ ಬಟನ್‌ಗಳು|ಆಫ್|ಟರ್ಮಿನಲ್|ಎಲ್ಲೆಡೆ',
  ml: 'രൂപം|പെരുമാറ്റം|ഇഫക്റ്റുകൾ|ബാറിലും ഏജന്റ് വരികളിലും മിന്നുന്ന കുത്തുകൾ|വേഗം|ഫൂട്ടറിൽ {v} കാണിക്കുക|സ്വയം അടയ്ക്കുക|പൂർത്തിയായ ബാർ സ്വയം മാറും|കാണിക്കുന്ന സമയം|പൂർത്തിയായ ബാർ എത്ര നേരം നിൽക്കും|ശബ്ദങ്ങൾ|ചോദ്യം, പൂർത്തീകരണം എന്നിവയിൽ സൂചന|ഓൺ|ഓഫ്|{n} സെ|സന്ദർഭ ബാർ|സന്ദർഭ വിൻഡോ എത്ര നിറഞ്ഞു എന്ന് ഫൂട്ടറിൽ കാണിക്കുക|അടുത്ത ഘട്ടങ്ങൾ|ഉത്തരത്തിനു ശേഷം നിർദ്ദേശിക്കുന്ന പ്രോംപ്റ്റുകൾ (ഓരോന്നിനും ഒരു മോഡൽ കോൾ)|പ്രോംപ്റ്റ് ബട്ടണുകൾ|പ്രോംപ്റ്റിന് അരികിൽ അയയ്ക്കുക, ശബ്ദ ബട്ടണുകൾ|ഓഫ്|ടെർമിനൽ|എല്ലായിടത്തും',
  am: 'መልክ|ባህሪ|ውጤቶች|በአሞሌው እና በወኪል ረድፎች ውስጥ የሚያብረቀርቁ ነጥቦች|ፍጥነት|{v} በግርጌ አሳይ|ራስ-ሰር መዝጋት|የተጠናቀቀ አሞሌ በራሱ ይሄዳል|የሚቆይበት ጊዜ|የተጠናቀቀ አሞሌ ምን ያህል ይቆያል|ድምጾች|በጥያቄ እና በማጠናቀቅ ጊዜ ምልክት|በርቷል|ጠፍቷል|{n} ሰከ|የአውድ አሞሌ|የአውድ መስኮቱ ምን ያህል እንደሞላ በግርጌ አሳይ|ቀጣይ እርምጃዎች|ከመልስ በኋላ የሚጠቆሙ ጥያቄዎች (እያንዳንዳቸው አንድ የሞዴል ጥሪ)|የጥያቄ አዝራሮች|ከጥያቄው አጠገብ የመላክ እና የድምፅ አዝራሮች|ጠፍቷል|ተርሚናል|በሁሉም ቦታ',
  ha: 'Kamanni|Ɗabi’a|Tasiri|Ɗigogi masu walƙiya a sanda da layukan wakilai|Gudu|Nuna {v} a ƙasan shafi|Rufewa da kanta|Sandar da ta gama tana tafiya da kanta|Lokacin zama|Tsawon lokacin da sandar da ta gama take zama|Sauti|Ƙara a tambaya da ƙarshe|A kunne|A kashe|{n} d|Sandar mahallin|Nuna a ƙasan shafi yadda taga mahallin ta cika|Matakai na gaba|Shawarwarin umarni bayan amsa (kiran samfuri ɗaya kowanne)|Maɓallan umarni|Maɓallan aikawa da murya kusa da umarni|A kashe|Tasha|Ko’ina',
  sw: 'Mwonekano|Tabia|Madoido|Vitone vinavyometameta kwenye upau na safu za mawakala|Kasi|Onyesha {v} kwenye sehemu ya chini|Funga kiotomatiki|Upau uliokamilika huondoka wenyewe|Hukaa kwa|Muda upau uliokamilika unakaa|Sauti|Mlio kwa swali na kumaliza|Imewashwa|Imezimwa|{n} s|Upau wa muktadha|Onyesha kwenye kijachini jinsi dirisha la muktadha lilivyojaa|Hatua zinazofuata|Maombi yanayopendekezwa baada ya jibu (simu moja ya modeli kila moja)|Vitufe vya ombi|Vitufe vya kutuma na sauti kando ya ombi|Imezimwa|Terminal|Kila mahali',
}
// what /config language may hold for each, in English and in the language itself; the longest name found wins, so
// "Spanish (Latin America)" is not taken for Spanish
const LANG_NAMES: Record<string, string> = {
  en: 'english',
  ru: 'russian,русский',
  uk: 'ukrainian,українська',
  de: 'german,deutsch',
  fr: 'french,français,francais',
  es: 'spanish,español,espanol,castellano,spanish (spain),español (españa)',
  'es-419': 'latin american spanish,spanish (latin america),español latino,español (latinoamérica)',
  'pt-BR': 'portuguese,português,portugues,brazilian portuguese,portuguese (brazil)',
  it: 'italian,italiano',
  nl: 'dutch,nederlands',
  da: 'danish,dansk',
  sv: 'swedish,svenska',
  nb: 'norwegian,norsk,bokmål,bokmal',
  fi: 'finnish,suomi',
  tr: 'turkish,türkçe,turkce',
  id: 'indonesian,bahasa indonesia',
  fil: 'filipino,tagalog',
  vi: 'vietnamese,tiếng việt',
  th: 'thai,ไทย',
  ja: 'japanese,日本語',
  ko: 'korean,한국어',
  'zh-CN': 'chinese,simplified chinese,chinese (simplified),mandarin,中文,简体中文',
  'zh-TW': 'traditional chinese,chinese (traditional),繁體中文,繁体中文',
  hi: 'hindi,हिन्दी,हिंदी',
  bho: 'bhojpuri,भोजपुरी',
  mr: 'marathi,मराठी',
  gu: 'gujarati,ગુજરાતી',
  bn: 'bangla,bengali,বাংলা',
  ta: 'tamil,தமிழ்',
  te: 'telugu,తెలుగు',
  kn: 'kannada,ಕನ್ನಡ',
  ml: 'malayalam,മലയാളം',
  am: 'amharic,አማርኛ',
  ha: 'hausa',
  sw: 'swahili,kiswahili',
}
const wordsOf = (lang: string): Words => {
  const parts = (WORDS[lang] ?? WORDS.en ?? '').split('|')
  return Object.fromEntries(WORD_KEYS.map((k, i) => [k, parts[i] ?? ''])) as Words
}
// a language tag (ru, pt-BR, zh-Hant-TW, es-MX) to one of WORDS, or '' for none of them
function fromTag(tag: string) {
  const [base = '', ...rest] = tag.trim().toLowerCase().replaceAll('_', '-').split('-')
  if (base === 'zh') return rest.includes('hans') ? 'zh-CN' : rest.some(r => ['hant', 'tw', 'hk', 'mo'].includes(r)) ? 'zh-TW' : 'zh-CN'
  if (base === 'es') return rest.length === 0 || rest.includes('es') ? 'es' : 'es-419'
  if (base === 'pt') return 'pt-BR'
  if (base === 'no' || base === 'nn') return 'nb'
  if (base === 'tl') return 'fil'
  return Object.hasOwn(WORDS, base) ? base : ''
}
// a name of Chinese that says which script, or where it is written
const TRADITIONAL = /traditional|taiwan|hong kong|macau|hant|繁|正體|台灣|臺灣|香港/
const SIMPLIFIED = /simplified|hans|简体|简化|大陆|中国大陆/
// the language /config language names (a name in English or in the language itself, or a tag), or '' for none of them;
// unset, the row reads "Default (English)", which names no choice. 'zh' for a Chinese that says no script
function fromLanguage(language: string) {
  const v = language.trim().toLowerCase()
  if (!v || /^default\b/.test(v)) return ''
  if (v === 'zh') return 'zh'
  let found = fromTag(v)
  let longest = 0
  if (!found)
    for (const [lang, names] of Object.entries(LANG_NAMES))
      for (const name of names.split(','))
        if (name.length > longest && v.includes(name)) {
          found = lang
          longest = name.length
        }
  if (found === 'zh-CN' && !fromTag(v)) return TRADITIONAL.test(v) ? 'zh-TW' : SIMPLIFIED.test(v) ? 'zh-CN' : 'zh'
  return found
}
// the language the desktop app speaks, as its own settings pick it from these same 35 ("locale" in its config.json);
// '' where there is no app or it says none
async function readAppLocale($: EngineInterface) {
  try {
    const [appData, home] = await Promise.all([$.env.get('APPDATA'), $.env.get('HOME')])
    const paths = appData ? [`${appData}/Claude/config.json`] : home ? [`${home}/Library/Application Support/Claude/config.json`, `${home}/.config/Claude/config.json`] : []
    for (const path of paths) {
      const text = await $.fs.read(path).catch(() => '')
      const locale: unknown = text ? (JSON.parse(text) as { locale?: unknown }).locale : undefined
      if (typeof locale === 'string' && locale) return locale
    }
  } catch {}
  return ''
}
// the system's language, read once: the locale variables, else Windows' own setting (the engine's Intl says en-US there
// whatever the system speaks); '' when neither says
let systemLocale: string | null = null
async function readSystemLocale($: EngineInterface) {
  try {
    const vars = await Promise.all([$.env.get('LC_ALL'), $.env.get('LC_MESSAGES'), $.env.get('LANG')])
    const set = vars.find(v => v && !/^(C|POSIX)([._@]|$)/.test(v))
    if (set) return set.split(/[.@]/)[0] ?? ''
  } catch {}
  if (isWindows($)) {
    const r = await $.process.run([await system32($, 'reg.exe'), 'query', 'HKCU\\Control Panel\\International', '/v', 'LocaleName'], { timeoutMs: 2000 }).catch(() => null)
    const found = r ? /LocaleName\s+REG_SZ\s+(\S+)/.exec(r.stdout) : null
    if (found?.[1]) return found[1]
  }
  return ''
}
const intlLocale = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale
  } catch {
    return ''
  }
}
let langCode = 'en'
let words = wordsOf('en')
// true when the language changed: the caller then writes the choices, which draws the footer and the window again
const useLang = (code: string) => {
  if (code === langCode || !Object.hasOwn(WORDS, code)) return false
  langCode = code
  words = wordsOf(code)
  return true
}
// the window speaks the language Claude answers in (/config language), else the desktop app's, else the system's, else
// English; a Chinese that names no script takes the one the app or the system writes in. Read when the session starts
// and each time the window opens, so a language set in between is spoken next
async function readWords($: EngineInterface, rows: readonly { key: string; value: unknown }[]) {
  const row = rows.find(r => r.key === 'language')
  const named = fromLanguage(typeof row?.value === 'string' ? row.value : '')
  if (named && named !== 'zh') return useLang(named)
  const local = fromTag(await readAppLocale($)) || fromTag((systemLocale ??= await readSystemLocale($))) || fromTag(intlLocale())
  return useLang(named === 'zh' ? (local === 'zh-TW' ? 'zh-TW' : 'zh-CN') : local || 'en')
}
// one row of the window: a switch or the seconds a finished bar stays
type SettingRow = {
  key: string
  title: string
  about: string
  // a switch, or the cells of a segmented control (`isLive` false draws them dim, `extra` widens the desktop's cells)
  isOn?: boolean
  press?: () => Promise<unknown>
  cells?: SegCell[]
  isLive?: boolean
  extra?: number
  // a control too wide to stand beside its title: it goes under the words
  isWide?: boolean
}
// a segmented control's cell: its key, its label, whether it is the picked one, what a press does
type SegCell = { key: string; label: string; isPicked: boolean; pick: () => Promise<unknown> }

// the desktop's controls, drawn as Claude Desktop's own settings draw them and following its theme: a Button's label is
// text only, so the picture sits under a Button that takes the presses (the fold chip's way). The desktop draws a
// Button's label alone, never its children, so the label is what is widened, with figure spaces: a run of plain ones
// collapses to one, and a press then lands at the centre only
// the plain Button's own hover plate, cleared: the desktop writes a Button's hover, under its keyed Box, as !important
// rules on the button itself, a raw colour only as hex or rgb(); a dim label still brightens under the pointer
const NO_PLATE = { backgroundColor: '#0000' }
// the width a plain Button takes on the desktop at its largest, the pane's text 14 px with 6 px of padding a side (its
// density tokens): a label wider than the box it sits in is cut with an ellipsis, so a box under one is made this wide.
// A figure space is a digit wide
const buttonW = (label: string) => Math.ceil(labelWidth(label.replaceAll(FIGURE_SPACE, '0'), 14, false) + 12)
// a switch: blue with the knob right when on, grey with it left when off. The blank label over it is four figure spaces,
// so a press lands on the whole switch; the picture is as wide as that Button at its largest, the switch at its right
// edge, where the Button is put
// the blank label of the Button over an agent row: figure spaces, nearly as wide as the row and never
// wider, at the widest digit a font may have: a label cut by its box ends in an ellipsis, which then stood over the row's tokens
const ROW_LABEL = (w: number) => FIGURE_SPACE.repeat(Math.max(1, Math.floor((w - 12) / 9)))
const SWITCH_W = 36
const SWITCH_H = 20
const SWITCH_LABEL = FIGURE_SPACE.repeat(4)
const SWITCH_BOX = Math.max(SWITCH_W, buttonW(SWITCH_LABEL))
const switchSvg = (isOn: boolean, isLive = true) =>
  `<svg xmlns="http://www.w3.org/2000/svg"${isLive ? '' : ' opacity=".5"'} width="${SWITCH_BOX}" height="${SWITCH_H}" viewBox="0 0 ${SWITCH_BOX} ${SWITCH_H}"><style>.sw{fill:${isOn ? '#2C84DB' : '#5B5A55'}}` +
  `@media (prefers-color-scheme:light){.sw{fill:${isOn ? '#2C84DB' : '#C8C6BD'}}}</style>` +
  `<rect class="sw" x="${SWITCH_BOX - SWITCH_W}" width="${SWITCH_W}" height="${SWITCH_H}" rx="${SWITCH_H / 2}"/>` +
  `<circle cx="${SWITCH_BOX - (isOn ? SWITCH_H / 2 : SWITCH_W - SWITCH_H / 2)}" cy="${SWITCH_H / 2}" r="${SWITCH_H / 2 - 2}" fill="#FFFFFF"/></svg>`
// one cell of the segmented control: its share of the track, rounded at the two outer ends only, and the raised thumb
// under the picked one; the thumb dimmer while auto-close is off, when the seconds wait for it
const SEG_H = 26
const segSvg = (w: number, i: number, count: number, isPicked: boolean, isLive: boolean) => {
  const r = 8
  const x = i === 0 ? 0 : -r
  const width = w + (i === 0 ? 0 : r) + (i === count - 1 ? 0 : r)
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${SEG_H}" viewBox="0 0 ${w} ${SEG_H}"><style>.tr{fill:#000000;fill-opacity:.28}.th{fill:#FFFFFF;fill-opacity:.14}` +
    `@media (prefers-color-scheme:light){.tr{fill-opacity:.06}.th{fill-opacity:1;stroke:#000000;stroke-opacity:.12}}</style>` +
    `<rect class="tr" x="${x}" width="${width}" height="${SEG_H}" rx="${r}"/>` +
    (isPicked ? `<rect class="th" x="2.5" y="2.5" width="${w - 5}" height="${SEG_H - 5}" rx="6" opacity="${isLive ? 1 : 0.55}"/>` : '') +
    `</svg>`
  )
}
// a hairline between the desktop's rows, stretched to the pane's width; its height is the room around it
const RULE = `<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="13" viewBox="0 0 2000 13" preserveAspectRatio="none"><rect y="6" width="2000" height="1" fill="#808080" fill-opacity=".22"/></svg>`

// one pane, opened by a press or a command, so it is placed at any width; the engine draws its close control and
// Escape closes it. Inline on the terminal it asks room for two heads, up to six rows and the line between the sections
// (the Context bar row is the desktop's alone, so a sixth row is asked only where the desktop is drawn)
async function openSettings($: EngineInterface, surface?: string) {
  if (await readWords($, await Promise.resolve().then(() => $.config.list()).catch(() => []))) await holdChoices($)
  const isDesk =
    surface !== undefined
      ? surface === 'desktop'
      : await Promise.resolve()
          .then(() => $.session.surfaces())
          .then(list => list.some(x => x === 'desktop'))
          .catch(() => false)
  return $.ui.open({ id: SETTINGS, title: 'Progress', focus: true, closeOnEscape: true, rows: isDesk ? 18 : 16 })
}

// the context bar's reading: written only when a figure moved, so a steady session redraws nothing
async function writeContext($: EngineInterface, c: { tokens?: number; window?: number; percent?: number }) {
  const next: CtxReading = { tokens: c.tokens, window: c.window, percent: c.percent, limit: ctxLimit }
  const held = await read($, context)
  if (held && held.tokens === next.tokens && held.window === next.window && held.percent === next.percent && held.limit === next.limit) return
  await update($, context, () => next)
}

// the auto-compact window, which the plain read does not tell: the summary breakdown does (local estimates, no request, about 40 ms),
// so it is read only once a desktop draws the bar or the pane, then after a turn, on another model window and every LIMIT_MS (the
// person can change it at any time)
const LIMIT_MS = 15_000
// between turns the figures stand (session.measure tells of any change), so both reads come seldom
const CONTEXT_REST_MS = 30_000
const LIMIT_REST_MS = 60_000
let ctxReadAt = -Infinity
let ctxLimit: number | undefined
let ctxLimitFor: number | undefined
let ctxLimitAt = 0
let isLimitDue = true
let isCtxDrawn = false
async function readLimit($: EngineInterface, window: number | undefined) {
  const now = await $.clock.now()
  if (!isCtxDrawn || !(isLimitDue || window !== ctxLimitFor || now - ctxLimitAt >= (isTurnLive || isCtxPaneOpen ? LIMIT_MS : LIMIT_REST_MS))) return
  // another model: the old limit may not hold for it
  if (window !== ctxLimitFor) ctxLimit = undefined
  isLimitDue = false
  ctxLimitFor = window
  ctxLimitAt = now
  const u = await Promise.resolve()
    .then(() => $.session.usage({ breakdown: 'summary' }))
    .catch(() => null)
  const max = u?.context?.breakdown?.rawMaxTokens
  // a read that failed keeps the last limit
  if (typeof max === 'number' && max > 0) ctxLimit = max
}

// the prompt cache as the engine last told it, and whether a desktop draws its figure
let cacheRead: SessionPromptCache | undefined
let isCacheDrawn = false
// written only when its words change: once a minute, and every ten seconds in the last one
async function syncCache($: EngineInterface, now: number) {
  const next = cacheFigure(cacheRead, now)
  const held = await read($, cache)
  if (held?.text !== next?.text || held?.color !== next?.color) await update($, cache, () => next)
}

// set while the Context pane is drawn, cleared when it closes
let isCtxPaneOpen = false

// the plain read (no breakdown): local, no model call; the latest read wins
async function refreshContext($: EngineInterface) {
  const u = await Promise.resolve()
    .then(() => $.session.usage())
    .catch(() => null)
  if (u) cacheRead = u.promptCache
  if (u?.context) {
    await readLimit($, u.context.window)
    await writeContext($, u.context)
  }
  // the agent list is read only while the Context pane is open (the footer bar needs none)
  if (!isCtxPaneOpen) return
  const list = await Promise.resolve()
    .then(() => $.agent.list())
    .catch(() => null)
  if (!list) return
  const rows = ctxAgentRows(list)
  if (JSON.stringify(rows) !== JSON.stringify(await read($, ctxAgents))) await update($, ctxAgents, () => rows)
}

async function openContextPane($: EngineInterface) {
  isCtxPaneOpen = true
  isLimitDue = true
  return $.ui.open({ id: CONTEXT_PANE, title: 'Context', focus: true, closeOnEscape: true })
}

// the choices are written to $.state with every change: the footer and the window draw them again, and a reload of the
// mod (an option set in the window) takes them back from there, even when the store cannot keep them (fromStore)
async function holdChoices($: EngineInterface) {
  await update($, prefs, held => ({ autoclose: isAutoClose, sounds: isSoundOn, speedShown: isSpeedShown, contextShown: isContextShown, nextSteps: nextStepsMode, promptButtons: isPromptButtonsOn, timeGuess: isGuessing, shouldKnow: isKnowOn, lang: langCode, rev: (held?.rev ?? 0) + 1 }))
}

// the Next steps setting: kept in the store as the other choices are
async function setNextSteps($: EngineInterface, mode: NextMode) {
  nextStepsMode = mode
  if (mode === 'off') {
    resetFork()
    await update($, nextSteps, () => null)
  }
  await holdChoices($)
  await Promise.resolve()
    .then(() => $.store.set(NEXT_STEPS, mode))
    .catch(() => {})
}

async function setChoice($: EngineInterface, key: typeof AUTOCLOSE | typeof SOUNDS | typeof SPEED_SHOWN | typeof CONTEXT_SHOWN | typeof PROMPT_BUTTONS | typeof TIME_GUESS | typeof SHOULD_KNOW, isOn: boolean) {
  if (key === AUTOCLOSE) isAutoClose = isOn
  else if (key === PROMPT_BUTTONS) isPromptButtonsOn = isOn
  else if (key === TIME_GUESS) isGuessing = isOn
  else if (key === SHOULD_KNOW) isKnowOn = isOn
  else if (key === SOUNDS) isSoundOn = isOn
  else if (key === CONTEXT_SHOWN) isContextShown = isOn
  else isSpeedShown = isOn
  if (key === TIME_GUESS && !isOn) {
    looks.clear()
    await update($, plans, list => list.map(withoutSaid))
  }
  // drawn first, kept after: the store writes a file
  await holdChoices($)
  await Promise.resolve()
    .then(() => $.store.set(key, isOn))
    .catch(() => {})
}

// motion of the backdrop, and what the picture in use would do with it
const MOTION_SAYS = { interactive: 'moves and answers the pointer', animated: 'moves', still: 'has no motion' }
const motionRow = ($: EngineInterface, name: BackdropName): SettingRow =>
  flagRow($, 'motion', 'Animated and interactive', `${name === 'off' ? 'Lets a backdrop move and, where it can, answer the pointer' : `${backdropTitle(name)} ${MOTION_SAYS[motionOf(name)]}`}. Uses the graphics card; still under Reduce Motion`, name === 'off' || motionOf(name) !== 'still')

// the rows of a Display tab: what the terminal, or the apps, show. English, as the words table has no terms for them
function displaySections($: EngineInterface, key: 'terminal' | 'app', p: ViewProfile, backdrop: BackdropName, hasSudo: boolean): { head: string; rows: SettingRow[] }[] {
  const set = (change: Partial<ViewProfile>) => setProfile($, key, change)
  const flag = (field: 'failed' | 'notes' | 'notices' | 'time' | 'welcome' | 'tips' | 'status' | 'bars' | 'agents' | 'speed' | 'sudo', title: string, about: string): SettingRow => ({
    key: `${key}-${field}`,
    title,
    about,
    isOn: p[field],
    press: () => set({ [field]: !p[field] }),
  })
  const picks = <F extends 'tools' | 'answers'>(field: F, list: [ViewProfile[F], string][]): SegCell[] =>
    list.map(([value, label]) => ({ key: `${key}-${field}-${value}`, label, isPicked: p[field] === value, pick: () => set({ [field]: value }) }))
  const preset = presetOf(p)
  const presets: SegCell[] = ([['clean', 'Clean'], ['balanced', 'Balanced'], ['full', 'Full']] as [Preset, string][]).map(([name, label]) => ({
    key: `${key}-preset-${name}`,
    label,
    isPicked: preset === name,
    pick: () => set(PRESETS[name]),
  }))
  const isTerminal = key === 'terminal'
  return [
    {
      head: isTerminal ? 'Terminal' : 'Desktop, VS Code and mobile',
      rows: [
        { key: `${key}-preset`, title: 'Preset', about: preset === null ? 'Custom: the choices below' : 'Sets every choice below at once', cells: presets, extra: 1.15 },
        { key: `${key}-tools`, title: 'Tool calls', about: 'Compact keeps the call and hides its result', cells: picks('tools', [['full', 'Full'], ['compact', 'Compact'], ['hidden', 'Hidden']]), extra: 1.15 },
        { key: `${key}-answers`, title: 'Answer length', about: 'Added to the instructions Claude gets', cells: picks('answers', [['normal', 'Normal'], ['short', 'Short'], ['brief', 'Brief']]), extra: 1.15 },
        flag('failed', 'Failed calls', 'Show a failed call even when calls are hidden'),
        flag('notes', 'Working notes', 'Keep messages written between tool calls after the answer'),
        flag('notices', 'Task notices', 'Rows that report a background task'),
      ],
    },
    {
      head: 'Around the conversation',
      rows: [
        flag('bars', 'Plan bars', 'Progress bars above the prompt'),
        flag('agents', 'Agent rows', 'A row for each subagent under its bar'),
        flag('speed', 'Speed figure', 'Tokens per second in the footer, while Speed is on'),
        ...(hasSudo ? [flag('sudo', 'Sudo status', 'Whether sudo is granted, and the time left')] : []),
        ...(isTerminal
          ? [
              flag('status', 'Status line', 'Your status line under the prompt'),
              flag('time', 'Turn time', 'The line that closes a turn'),
              flag('tips', 'Tips and offers', 'Tips under the spinner, hints beside the prompt'),
              flag('welcome', 'Welcome banner', 'The logo and startup notices'),
            ]
          : [
              {
                key: 'app-backdrop',
                title: 'Backdrop',
                about: 'A picture behind the window. Press to choose',
                cells: [{ key: 'app-backdrop-open', label: backdropTitle(backdrop), isPicked: true, pick: () => update($, settingsTab, () => 'backdrop' as const) }],
                extra: 1.15,
              },
              motionRow($, backdrop),
            ]),
      ],
    },
  ]
}

// the picture add-on, in the Terminal tab (pictures.ts): a switch that adds it, then its own settings
async function pictureSections($: EngineInterface): Promise<{ head: string; rows: SettingRow[] }[]> {
  const head = 'Answers as pictures (optional add-on)'
  const p = await readPictures($)
  if (!p) {
    const now = addingNow()
    const about =
      now.step === 'busy' ? 'Being added…'
      : now.step === 'added' ? 'Added. Type /reload-plugins to start it; its settings then show here'
      : now.step === 'failed' ? `Not added: ${now.why}. By hand: claude plugin install ${addOnId($)}`
      : `Off. Turn on to download mels-intelligent-ui from GitHub, at the version checked with this one. ${isWindows($) ? 'Windows terminals cannot show its pictures' : 'Needs Typst and kitty, Ghostty or iTerm2'}`
    return [{ head, rows: [{ key: 'iui-add', title: 'Pictures', about, isOn: now.step === 'busy' || now.step === 'added', isLive: now.step !== 'busy' && now.step !== 'added', press: () => addPictures($, () => holdChoices($)) }] }]
  }
  if ('other' in p) return [{ head, rows: [{ key: 'iui-other', title: 'Another plugin draws them', about: `${p.other} is on and has the same /iui command. Turn it off in /plugin to use the add-on of this mod` }] }]
  const set = (args: string, change: Partial<Pictures>) => setPictures($, args, change, () => holdChoices($))
  const pick = (key: 'theme' | 'size' | 'width' | 'height' | 'editor', title: string, about: string, list: readonly string[], label: (v: string) => string = capital) => {
    const held = String(p[key])
    // one set by hand that the window has no cell for gets its own
    return pickRow(`iui-${key}`, title, about, list.includes(held) ? list : [...list, held], held, label, v => set(`${key} ${v}`, { [key]: key === 'size' ? Number(v) : v }), { isLive: p.isOn, isWide: true })
  }
  const flag = (key: 'grid' | 'select', title: string, about: string): SettingRow => ({ key: `iui-${key}`, title, about, isOn: p[key], isLive: p.isOn, press: () => set(`${key} ${p[key] ? 'off' : 'on'}`, { [key]: !p[key] }) })
  return [
    {
      head,
      rows: [
        { key: 'iui-on', title: 'Pictures', about: 'Needs Typst and a terminal such as kitty, Ghostty or iTerm2; Windows Terminal shows the usual text. A change waits until Claude is idle', isOn: p.isOn, press: () => set(p.isOn ? 'off' : 'on', { isOn: !p.isOn }) },
        pick('theme', 'Theme', 'The colours of the pictures', ['claude-code', 'vscode-modern', 'vscode'], v => v),
        pick('size', 'Text size', "Against the terminal's own", ['80', '90', '100', '110', '125', '150'], v => `${v}%`),
        pick('width', 'Width', 'The most columns a picture takes', ['80', '120', '160', 'full']),
        pick('height', 'Height', 'The most rows an image or a drawing takes', ['12', '24', 'half', 'full']),
        pick('editor', 'Editor', 'What a click on a file path opens', ['auto', 'default', 'code', 'cursor', 'zed']),
        flag('grid', 'Row grid', 'Each line of text on whole terminal rows'),
        flag('select', 'Picture select', 'Drag over a picture to copy its text'),
        { key: 'iui-details', title: 'Details', about: 'Why pictures show here or not, as an answer in the chat', cells: [{ key: 'iui-details-show', label: 'Show', isPicked: false, pick: () => set('details', {}) }], extra: 1.15 },
      ],
    },
  ]
}

// the picture list, a row each; a press shows the picture at once, so the list is also the preview
function backdropSections($: EngineInterface, current: BackdropName): { head: string; rows: SettingRow[] }[] {
  const row = (name: BackdropName, title: string, about: string): SettingRow => ({
    key: `backdrop-${name}`,
    title,
    about,
    cells: [{ key: `backdrop-${name}-use`, label: name === current ? 'In use' : 'Use', isPicked: name === current, pick: () => setBackdrop($, name) }],
    extra: 1.15,
  })
  const made = (window: 'dark' | 'light') =>
    BACKDROP_NAMES.flatMap(name => {
      const picture = backdropNamed(name)
      return picture?.window === window ? [row(name, picture.title, `${picture.about}. ${capital(motionOf(name))}`)] : []
    })
  return [
    { head: 'Backdrop', rows: [row('off', 'Off', "The app's own look"), motionRow($, current)] },
    { head: 'Dark pictures', rows: made('dark') },
    { head: 'Light pictures: the app turns light with them', rows: made('light') },
  ]
}

// Claude Code's own display settings the window offers, by their /config key. Nothing on permissions, models or updates:
// those stay in /config
const CLAUDE_ROWS = ['theme', 'outputStyle', 'timeFormat', 'reduceMotion', 'promptSuggestionEnabled', 'recap', 'progressBar', 'prStatus', 'autoScroll', 'copyOnSelect', 'autoCompact', 'notifChannel', 'inputNeededNotifEnabled', 'agentPushNotifEnabled']

async function setClaude($: EngineInterface, key: string, value: boolean | string) {
  const set = await Promise.resolve()
    .then(() => $.config.set({ key, value }))
    .catch((err: unknown) => ({ deny: err instanceof Error ? err.message : String(err) }))
  if (set.deny) $.ui.toast(`mels-better-claude: ${set.deny}`)
  // our own config.set hook does not hear our own call
  else if (key === 'theme') {
    themeSetting = String(value)
    appearanceAt = -Infinity
    await syncTint($, await $.clock.now())
  }
  await holdChoices($)
}

async function claudeSections($: EngineInterface): Promise<{ head: string; rows: SettingRow[] }[]> {
  const all = await Promise.resolve()
    .then(() => $.config.list())
    .catch(() => [])
  const rows = CLAUDE_ROWS.flatMap((key): SettingRow[] => {
    const row = all.find(x => x.key === key && !x.isLocked)
    if (!row) return []
    const about = row.description ?? ''
    if (row.kind === 'boolean') return [{ key: `claude-${key}`, title: row.label, about, isOn: row.value === true, press: () => setClaude($, key, row.value !== true) }]
    const options = row.options ?? []
    if (row.kind !== 'choice' || options.length < 2) return []
    // a press moves to the next value: a list of eight has no room as cells
    const after = options[(options.indexOf(String(row.value)) + 1) % options.length] ?? ''
    return [{ key: `claude-${key}`, title: row.label, about: about || `Press for ${after}`, cells: [{ key: `claude-${key}-next`, label: String(row.value), isPicked: true, pick: () => setClaude($, key, after) }], extra: 1.15 }]
  })
  return [{ head: 'Claude Code, on every screen of this computer', rows }]
}

// the finer choices (tuning.ts). English, as the words table has no terms for them
async function setFlag($: EngineInterface, flag: Flag, isOn: boolean) {
  await setTuning($, { flags: { [flag]: isOn } })
  // set anew, so an app that keeps the picture it was given draws it the other way
  if (flag === 'motion') await showBackdrop($).catch(() => {})
  // what those looks said would stand still from here on
  if (!isOn && flag === 'stepLooks') await update($, plans, list => list.map(p => (p.scout ? { ...p, scout: { ...p.scout, left: {} } } : p)))
  if (!isOn && flag === 'agentLooks') await update($, plans, list => list.map(p => (p.agents ? { ...withoutSaid(p), ...(p.scout ? { scout: p.scout } : {}) } : p)))
}
const flagRow = ($: EngineInterface, flag: Flag, title: string, about: string, isLive = true): SettingRow => ({ key: `flag-${flag}`, title, about, isOn: tuned().flags[flag], isLive, press: () => setFlag($, flag, !tuned().flags[flag]) })
const pickRow = <T extends string | number>(key: string, title: string, about: string, list: readonly T[], held: T, label: (v: T) => string, pick: (v: T) => Promise<unknown>, more: Partial<SettingRow> = {}): SettingRow => ({ key, title, about, cells: list.map(v => ({ key: `${key}-${v}`, label: label(v), isPicked: v === held, pick: () => pick(v) })), extra: 1.15, ...more })
const capital = (v: string) => v.charAt(0).toUpperCase() + v.slice(1)
const EFFORT_NAME: Record<string, string> = { auto: 'Auto', xhigh: 'X-high' }

const DUTY_HEAD: Record<Duty, [string, string]> = {
  looks: ['Bar titles and time estimates', 'Many small requests with titles and times, never the conversation. Haiku at low effort is meant for this'],
  next: ['Next steps', 'Session reads the conversation from the prompt cache. Another model gets the latest of it as text'],
  know: ['You should know', 'The second look at a long task, and its Learn more'],
  chat: ['Side chat', 'Answers in the side pane'],
  agent: ['Agents from Next steps', 'The agent that Give to an agent starts. It takes a model alone'],
}
// the model and the effort of every request the mod makes
function modelSections($: EngineInterface): { head: string; rows: SettingRow[] }[] {
  const t = tuned()
  const isLive: Record<Duty, boolean> = { looks: isGuessing, next: nextStepsMode !== 'off', know: isKnowOn, chat: t.flags.sideChat, agent: nextStepsMode !== 'off' && t.flags.nextActions }
  return DUTIES.map(duty => {
    const [head, about] = DUTY_HEAD[duty]
    const held = t.duties[duty]
    return {
      head,
      rows: [
        pickRow(`model-${duty}`, 'Model', about, MODELS, held.model, capital, model => setTuning($, { duties: { [duty]: { model } } }), { isWide: true, isLive: isLive[duty] }),
        ...(duty === 'agent' ? [] : [pickRow(`effort-${duty}`, 'Effort', duty === 'looks' ? 'Auto leaves it to the model' : "Auto keeps the session's level. On some models another one makes the first request read the conversation anew", EFFORTS, held.effort, v => EFFORT_NAME[v] ?? capital(v), effort => setTuning($, { duties: { [duty]: { effort } } }), { isWide: true, isLive: isLive[duty] })]),
        ...(duty === 'looks'
          ? [
              pickRow('pace', 'How often', 'Calm asks half as often, Often about twice as often', PACES, t.pace, capital, pace => setTuning($, { pace }), { isLive: isGuessing }),
              flagRow($, 'stepLooks', 'A look for each step', 'A second opinion on every open step, at about twice the requests. Off, one request judges the whole list', isGuessing),
              flagRow($, 'agentLooks', 'A look for each agent', 'Titles and times of the agents. Off, none of their prompts or messages is sent', isGuessing),
            ]
          : []),
      ],
    }
  })
}

const TABS: [SettingsTab, string][] = [['progress', 'Progress'], ['models', 'Models'], ['terminal', 'Terminal'], ['app', 'Desktop'], ['claude', 'Claude Code']]
// what the four take on a terminal, brackets and all, and the words of a pane without that room
const TAB_CELLS = TABS.reduce((n, [, label]) => n + label.length + 4, 0)
const SHORT_TABS: Record<string, string> = { progress: 'Bars', models: 'AI', terminal: 'CLI', app: 'App', claude: 'Claude' }

// written to the settings as /config writes it; the mod then reloads with the new options, and the window stays open.
// A press while a set is on its way is dropped: the old window still shows the old value, and the engine takes the
// same value sent again as no change
let isSettingOption = false
async function setOption($: EngineInterface, field: 'twinkle' | 'doneBarSeconds' | 'minAnswerChars' | 'suggestSkills', value: boolean | number) {
  if (isSettingOption) return
  isSettingOption = true
  try {
    const once = () =>
      Promise.resolve()
        .then(() => $.config.set({ key: `mels-better-claude.${field}`, value }))
        .catch((err: unknown) => ({ deny: String(err) }))
    let set = await once()
    // the engine reads a plugin's /config rows off its list of loaded plugins, which a reload of that list (the plugin
    // sync just after a session starts, seen in a real terminal) leaves without them for a moment: refused as having
    // "no /config row", the set is tried again a little later before the refusal is shown
    for (let wait = 400; set.deny?.includes('no /config row') && wait <= 1600; wait *= 2) {
      await $.clock.sleep(wait)
      set = await once()
    }
    if (set.deny) $.ui.toast(`mels-better-claude: ${set.deny}`)
  } finally {
    isSettingOption = false
  }
}

// leftAt: the clock's time when it let the bar go. The bar is looked at again as it is taken away, since an agent that
// landed on it meanwhile (the Agents bar is where a new one goes) has it running again, and would go with it for good
async function dropPlan($: EngineInterface, id: string, leftAt?: number) {
  let gone = null as Plan | null
  await update($, plans, list => {
    gone = list.find(p => p.id === id && (leftAt === undefined || hasLeft(p, leftAt))) ?? null
    return list.filter(p => p !== gone)
  })
  if (!gone) return
  lastHead.delete(id)
  waveFrom.delete(id)
  drawn.delete(id)
  glide.delete(id)
  stillPhase.delete(id)
  for (const a of gone.agents ?? []) lastStrip.delete(a.id)
  await saveNow($)
}

// the person's own messages, wherever they typed them: the prompt, Remote Control, an SDK host, a Slack ping
const PERSON_ORIGINS = new Set(['composer', 'bridge', 'sdk', 'slack-ping'])
// the Send button submits under this plugin's own origin: that is the person too
const isOwnSend = (o: { kind: string; name?: string }) => o.kind === 'plugin' && o.name === 'mels-better-claude'
// who may have a next-steps card forked for the turn they start: the person at the box, the bridge, a Slack ping or the desktop
// app (its prompts arrive as sdk; a headless sdk session has no surface, so the gate blocks it), never a /loop or scheduled
// firing, a task notification, or a peer or channel message
const FORK_ORIGINS = new Set(['composer', 'bridge', 'slack-ping', 'sdk'])

// $.state lives as long as the process, so the bars are kept per session in the plugin's store as well
const SAVED = 'plans:'
const KEEP_SESSIONS = 20
// what was saved last, as text: every read of $.state is a fresh copy, so only the content tells a change
let lastSaved = ''
// the session whose bars $.state holds, the only one the bars are saved under. A /clear or a /resume inside a
// running app wipes the state and goes on under another id with no session.start; between session.end and the
// new id the wiped state is nobody's, so endedSession keeps it from being saved over the session that ended
let shownSession = ''
let endedSession = ''
// when a save last failed: the timer tries a store that cannot be written again after SAVE_RETRY_MS, not every second;
// session.end, the last chance, tries it at once
let saveFailedAt = -Infinity
const SAVE_RETRY_MS = 30_000

// the store is a file the host keeps, and one it cannot read (cut short or left empty by a crash) throws on every call:
// that costs the saved bars and the auto-close choice, never the session start or the clock that runs after it
async function fromStore($: EngineInterface, key: string): Promise<unknown> {
  return Promise.resolve()
    .then(() => $.store.get(key))
    .catch(() => undefined)
}

// what a restore would bring back (restorePlans): the task bars without their agent rows. The rows change every second
// while agents work, so saving them would write the store every second for nothing
const savedForm = (list: readonly Plan[]): Plan[] => list.filter(p => p.id !== AGENTS).map(p => ({ ...p, agents: [], agentsDoneAt: null }))

async function savePlans($: EngineInterface, list: Plan[], text: string, isInPlace = false) {
  lastSaved = text
  const key = SAVED + shownSession
  try {
    if (list.length === 0) return void (await $.store.delete(key))
    // session.end's short bound can cut a $ call in flight, and a cut between a delete and a set would leave the
    // session nothing to resume: there the save only writes over the key, left where the timer's last save put it
    if (isInPlace) return void (await $.store.set(key, list))
    // set keeps a key where it first went in the store's order, so the session goes to the end anew: the
    // sessions trimmed are the ones left alone longest, not the ones saved first
    await $.store.delete(key)
    await $.store.set(key, list)
  } catch {
    // a store the host cannot write (fromStore) costs this save, not the bars on screen. It is owed, even if the bars
    // never change again (the delete may have gone through), and tried again once the store has had a while
    lastSaved = ''
    saveFailedAt = await $.clock.now()
    return
  }
  // the current session counts as one of the kept, whatever its place in the store's order; a trim that fails leaves
  // old sessions a while longer and this one saved
  await Promise.resolve()
    .then(async () => {
      const keys = (await $.store.keys()).filter(k => k.startsWith(SAVED) && k !== key)
      for (const old of keys.slice(0, Math.max(0, keys.length - (KEEP_SESSIONS - 1)))) await $.store.delete(old)
    })
    .catch(() => {})
}

// a bar taken away is saved at once: a reload before the next tick would find the state empty and bring the session's
// saved bars back
async function saveNow($: EngineInterface) {
  if (shownSession === '') return
  const list = savedForm(await read($, plans))
  const text = JSON.stringify(list)
  if (text === lastSaved || (await $.clock.now()) - saveFailedAt < SAVE_RETRY_MS) return
  await savePlans($, list, text)
}

// a saved bar as the store hands it back: a file written over by hand or cut short can hold anything, and one bar
// without the parts the drawings read would fail every draw of the band, or the session start
const isSavedPlan = (p: unknown): p is Plan => {
  const v = p as Plan | null
  return (
    typeof v === 'object' && v !== null && typeof v.id === 'string' && typeof v.title === 'string' && typeof v.state === 'string' &&
    Array.isArray(v.stages) &&
    v.stages.every(s => typeof s === 'object' && s !== null && Array.isArray(s.steps) && s.steps.every(t => typeof t === 'object' && t !== null && typeof t.title === 'string'))
  )
}

// agents do not outlive the process that ran them, so a restored bar comes back without strips, and the mod's
// own Agents bar, which only ever showed them, does not come back at all
async function restorePlans($: EngineInterface, id: string) {
  shownSession = id
  // nothing saved is nothing to delete
  lastSaved = '[]'
  const saved = await fromStore($, SAVED + id)
  if (!Array.isArray(saved) || saved.length === 0) return
  const list = saved.filter(isSavedPlan).filter(p => p.id !== AGENTS).map(p => ({ ...p, agents: [], agentsDoneAt: null }))
    // closed in the middle of its work, a bar's clock stopped at the last step it finished, not now
    .map(p => (p.state === 'done' || p.pausedAt != null ? p : { ...p, pausedAt: Math.max(p.startedAt, ...p.stages.flatMap(s => s.steps).map(st => st.doneAt ?? 0)) }))
  if (list.length === 0) return
  // bars the session made before the timer noticed the switch stay, after the restored ones
  await update($, plans, shown => [...list.filter(p => !shown.some(s => s.id === p.id)), ...shown])
  // lastSaved stays behind, so the next tick saves the session again and an opened session counts as used
  lastSaved = ''
}

// the card as the band draws it, and what its buttons change
function cardFor($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0], card: NonNullable<Awaited<ReturnType<typeof readCard>>>) {
  const columns = Math.max(1, ('props' in e ? (e.props as { bodyColumns?: number }).bodyColumns : 0) || 100)
  return renderCard($, e, card, columns, {
    away: () => update($, nextSteps, () => null),
    drop: text => update($, nextSteps, held => {
      const items = held?.items.filter(x => x.text !== text) ?? []
      return held && items.length > 0 ? { ...held, items, open: undefined } : null
    }),
    toggle: text => update($, nextSteps, held => (held ? { ...held, open: held.open === text ? undefined : text } : held)),
    more: () => otherIdeas($),
  })
}
const readCard = ($: EngineInterface) => read($, nextSteps)

// the answer the card is about, and what was offered for it so far: Other ideas asks again without them
let lastAnswer = ''
let offered: string[] = []
async function otherIdeas($: EngineInterface) {
  const held = await read($, nextSteps)
  if (!held || held.isBusy) return
  const seq = turnSeq
  await update($, nextSteps, x => (x ? { ...x, isBusy: true } : x))
  const items = await fetchSuggestions($, { answer: lastAnswer, isHandedOver: false, mode: nextStepsMode, minChars: 0, withSkills: isSuggestingSkills, avoid: offered })
  if (seq !== turnSeq) return
  offered = [...offered, ...items.map(x => x.text)]
  // put away meanwhile stays away
  await update($, nextSteps, x => (x ? { ...x, items: items.length > 0 ? items : x.items, isBusy: false, open: undefined } : x))
  if (items.length === 0) $.ui.toast('No other ideas for now')
}

// the per-turn state of next steps starts over with the session; turnSeq moves on so a fork still out is dropped
function resetNext() {
  isHandedOver = false
  submitByPerson = true
  turnByPerson = true
  turnSeq++
  resetFork()
  resetSide()
  resetKnow()
  clearNotes()
}

// one fork for a turn that ended on the main thread, kept off the turn's own end: nothing here waits for it
// seq, wasHandedOver and session are read in the hook at the turn's end, not here a moment later
async function suggestNext($: EngineInterface, answer: string, turnId: string, seq: number, wasHandedOver: boolean, session: string) {
  const items = await fetchSuggestions($, { answer, isHandedOver: wasHandedOver, mode: nextStepsMode, minChars: minAnswerChars, withSkills: isSuggestingSkills })
  // the person already began another turn: the suggestions are for one that is over
  if (items.length === 0 || seq !== turnSeq || nextStepsMode === 'off') return
  // a /clear or a session switch meanwhile: these suggestions belong to the old session
  if ((await $.session.id().catch(() => '')) !== session) return
  lastAnswer = answer
  offered = items.map(x => x.text)
  await update($, nextSteps, () => ({ items, turnId }))
  if (tuned().flags.nextGhost) await $.prompt.suggest({ text: items[0]!.text }).catch(() => {})
}

export const register: Register = (on, options) => {
  const seconds = Number(options?.doneBarSeconds ?? 30)
  doneStaysMs = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 30_000
  isTwinkling = options?.twinkle !== false
  const minChars = Number(options?.minAnswerChars ?? 80)
  minAnswerChars = Number.isFinite(minChars) && minChars >= 0 ? minChars : 80
  isSuggestingSkills = options?.suggestSkills !== false
  registerView(on)

  on('turn.start', async ($, e, next) => {
    // only the person's own thread: an agent's or teammate's turn must not reset the main thread's gate, hide the card
    // or drop a fork under way
    if (!e.agentId) {
      isTurnLive = true
      isHandedOver = false
      startNotes()
      turnSeq++
      // a fork still out is for the turn before: it must not keep this one from its card
      resetFork()
      turnByPerson = submitByPerson
      // a new turn hides the card
      if ((await read($, nextSteps)) !== null) await update($, nextSteps, () => null)
      await startWatch($, turnByPerson).catch(() => {})
    }
    return next(e)
  })

  // the person answering clears any "needs input" without a model call
  on('prompt.submit', async ($, e, next) => {
    submitByPerson = FORK_ORIGINS.has(e.origin.kind) || isOwnSend(e.origin as { kind: string; name?: string })
    if (!PERSON_ORIGINS.has(e.origin.kind) && !isOwnSend(e.origin as { kind: string; name?: string })) return next(e)
    const list = await read($, plans)
    // the Agents bar waits on an agent's permission dialog, which a message does not answer
    if (list.some(p => p.state === 'needs_input' && p.id !== AGENTS)) {
      const now = await $.clock.now()
      await update($, plans, all => all.map(p => (p.state === 'needs_input' && p.id !== AGENTS ? answered(p, now) : p)))
      askedIds.clear()
    }
    return next(e)
  })

  // the main loop's message to an agent goes on that agent's record; the replies come in at session.receive
  on('tool.call', { tool: 'SendMessage' }, async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId || ran.deny !== undefined || ran.isError === true) return ran
    const to = typeof e.to === 'string' ? e.to : ''
    if (to === '' || typeof e.message !== 'string') return ran
    await recordMessage($, to, e.message).catch((err: unknown) => $.ui.log(`mels-better-claude: ${String(err)}`))
    return ran
  })

  // a teammate's message to the lead goes on the teammate's record as its reply. Never consumed or rewritten: the mod
  // only reads what comes in
  on('session.receive', async ($, e, next) => {
    const from = 'teammate' in e.origin ? e.origin.teammate : ''
    if (from !== '' && !e.agentId) await recordMessage($, from, e.text, 'agent').catch((err: unknown) => $.ui.log(`mels-better-claude: ${String(err)}`))
    return next(e)
  })

  // a subagent's call names its current tool on its strip. The main loop's calls are never held, refused or
  // annotated: the mod costs the model no tokens
  on('tool.call', async ($, e, next) => {
    if (!e.agentId) {
      isHandedOver = handsOver(e.tool, e as Record<string, unknown>)
      // a reload of the mod in the middle of a turn hears no turn.start
      isTurnLive = true
      if (e.tool !== UPDATE_PLAN_TOOL && e.tool !== WRAP_UP_TOOL) noteCall('', e.tool, e as Record<string, unknown>, await $.clock.now())
      await watchTurn($, isKnowOn, e.tool).catch(() => {})
    }
    if (e.agentId) {
      const agentId = e.agentId
      if (!(await knowAgent($, agentId, true))) return next(e)
      const useId = e.tool_use_id ?? `${agentId}#${++flightCount}`
      flights.set(useId, { agentId, tool: e.tool, isAsked: false })
      noteCall(agentId, e.tool, e as Record<string, unknown>, await $.clock.now())
      await recordToolStart($, agentId, useId, e.tool).catch(() => {})
      await showAgent($, agentId)
      let isError = true
      try {
        const ran = await next(e)
        isError = ran.deny !== undefined || ran.isError === true
        // the agent's own task call goes on its own record, never on the main bar
        if (!isError) await recordList($, agentId, e.tool, e as Record<string, unknown>, ran.result).catch(() => {})
        return ran
      } finally {
        flights.delete(useId)
        await recordToolEnd($, agentId, useId, isError).catch(() => {})
        await showAgent($, agentId, e.tool)
      }
    }
    return next(e)
  })

  // an open bar at the end of a turn: a question to the user marks it waiting on its own; a turn is never sent back
  on('classic.Stop', async ($, e, next) => {
    const result = await next(e)
    if (e.stop_hook_active || result.block || !tuned().flags.askAmber) return result
    const open = (await read($, plans)).filter(p => isOpenPlan(p))
    if (open.length === 0) return result
    // ？ and ؟ are the full-width (zh, ja) and Arabic marks; bold, code, a bracket or a quote may close the question
    const asks = /[?？؟][*_`)\]"'»”’」』）]*\s*$/.test(e.last_assistant_message ?? '')
    if (asks) {
      // a bar Claude already set waiting is the one asked about: no second bar turns amber, no second chime
      if ((await waitingIds($)).length > 0) return result
      const last = open[open.length - 1]
      if (last) {
        await editPlan($, last.id, prev => (prev ? { ...prev, state: 'needs_input' } : 'skip'))
        askedIds.add(last.id)
      }

    }

    return result
  })

  on('config.set', { key: 'theme' }, async ($, e, next) => {
    const r = await next(e)
    if (r.deny === undefined) {
      themeSetting = String(r.value)
      appearanceAt = -Infinity
      await syncTint($, await $.clock.now())
    }

    return r
  })

  on('session.start', async ($, e, next) => {
    // the window's choices before anything else: a reload starts from the defaults, and the footer and the window may
    // be drawn with them meanwhile. The session's own first (an option set in the window reloads the mod), else the store's
    resetNext()
    // a copy that was mel-progress before brings its choices and what it learnt along
    if (await moveIn($).catch(() => false)) forgetStored()
    await loadView($).catch(() => {})
    await loadTuning($).catch(() => {})
    await settleSide($).catch(() => {})
    if ((await read($, nextSteps))?.isBusy) await update($, nextSteps, x => (x ? { ...x, isBusy: false } : x))
    await showBackdrop($).catch((err: unknown) => $.ui.log(`mels-better-claude: ${String(err)}`, { to: 'debug' }))
    const held = await read($, prefs)
    isAutoClose = held ? held.autoclose : (await fromStore($, AUTOCLOSE)) !== false
    isSoundOn = held ? held.sounds : (await fromStore($, SOUNDS)) !== false
    isSpeedShown = held ? held.speedShown : (await fromStore($, SPEED_SHOWN)) !== false
    isContextShown = held ? held.contextShown !== false : (await fromStore($, CONTEXT_SHOWN)) !== false
    nextStepsMode = asNextMode(held?.nextSteps ?? (held ? undefined : await fromStore($, NEXT_STEPS)))
    isPromptButtonsOn = held ? held.promptButtons !== false : (await fromStore($, PROMPT_BUTTONS)) !== false
    isGuessing = held ? held.timeGuess !== false : (await fromStore($, TIME_GUESS)) !== false
    setKnown(asKnown(await fromStore($, PAST)))
    isKnowOn = held ? held.shouldKnow !== false : (await fromStore($, SHOULD_KNOW)) !== false
    isVoiceShown = (await hasVoiceCommand($)) === true
    voiceCheckedAt = await $.clock.now()
    // the language too, as the session last read it; read again below
    if (held?.lang) useLang(held.lang)
    await holdChoices($)
    // a reload of the mod keeps the bars (they are the host's) but starts its maps empty: agents still at work
    // find their strips again first thing, so their next calls and their finish are not lost (knowAgent covers
    // a call that comes in even sooner)
    const kept = await read($, plans)
    for (const p of kept) for (const a of p.agents ?? []) if (a.state === 'running' || a.state === 'waiting') agentHome.set(a.id, p.id)
    // and the agents' detail records are looked at again: one the list no longer shows ends on the first look
    await seedDetails($).catch((err: unknown) => $.ui.log(`mels-better-claude: ${String(err)}`))
    // and a batch that finished just before still folds away on time, and a teammate resting between its turns
    // (idle in the list) still wakes for its next one
    const start = await $.clock.now()
    for (const p of kept) if (p.agentsDoneAt && p.agentsDoneAt + FOLD_MS + 200 > start) foldAt.set(p.id, p.agentsDoneAt + FOLD_MS + 200)
    const finished = new Set(kept.flatMap(p => (p.agents ?? []).filter(a => a.state === 'done').map(a => a.id)))
    if (finished.size > 0) {
      const rows = await Promise.resolve()
        .then(() => $.agent.list())
        .catch(() => null)
      for (const row of rows ?? []) if (row.status === 'idle' && finished.has(row.id)) resting.add(row.id)
    }
    // a session reopened later (an app restart, a resume) finds its bars where it left them
    const session = await $.session.id()
    if (kept.length === 0) await restorePlans($, session)
    else shownSession = session
    const rows = await $.config.list().catch(() => [])
    const theme = rows.find(row => row.key === 'theme')
    themeSetting = String(theme?.value ?? 'dark')
    if (await readWords($, rows)) await holdChoices($)
    isLight = tintIsLight()
    await syncModel($).catch(() => {})
    await refreshContext($).catch(() => {})
    $.clock.every(1000, async () => {
      // only a desktop draws it
      const at = await $.clock.now()
      if ((isCtxDrawn || isCacheDrawn) && (isTurnLive || isCtxPaneOpen || isLimitDue || at - ctxReadAt >= CONTEXT_REST_MS)) {
        ctxReadAt = at
        await refreshContext($).catch(() => {})
      }
      if (isCacheDrawn) await syncCache($, at).catch(() => {})
      await tickSudo($, at).catch(() => {})
      // the session changed under the mod (a /clear, a /resume): its bars are loaded here, as no session.start comes
      const id = await $.session.id()
      if (id !== shownSession && id !== endedSession) await restorePlans($, id)
      await settleAgents($)
      await reconcileAgents($).catch((err: unknown) => $.ui.log(`mels-better-claude: ${String(err)}`))
      await endSettled($).catch((err: unknown) => $.ui.log(`mels-better-claude: ${String(err)}`))
      await syncRuns($)
      await syncModel($).catch(() => {})
      const list = await read($, plans)
      forgetGone(list)
      const now = await $.clock.now()
      await syncPast($, list)
      for (const p of list) if (hasLeft(p, now)) await dropPlan($, p.id, now)
      await syncClocks($, now)
      await syncScout($, now)
      await syncLabels($, now)
      syncFrames($, now)
      await syncTint($, now)
      // from the latest list: the one read above may predate a bar dropped just now
      await saveNow($)
      // clocks count inside the frame, so the only timed redraw is folding finished strips away
      const due = [...foldAt].filter(([, at]) => now >= at)
      if (due.length === 0) return
      for (const [id] of due) foldAt.delete(id)
      if (await read($, isOpen)) await update($, tick, n => n + 1)
    })
    await $.command.register({ name: 'progress', description: 'Show or hide the progress bars' })
    await $.command.register({ name: 'progress-clear', description: 'Remove all progress bars' })
    await $.command.register({ name: 'progress-agents', description: 'Fold or show the agent strips under the bars' })
    await $.command.register({ name: 'progress-autoclose', description: 'Turn on or off finished bars leaving on their own' })
    await $.command.register({ name: 'progress-settings', description: 'Open the display and progress settings', argumentHint: '[progress|models|terminal|desktop|claude|backdrop]' })
    // /agents is Claude Code's own: ours carry the mel- prefix
    await $.command.register({ name: 'side', description: 'Ask about this conversation in a side pane, apart from it', argumentHint: '[question]', immediate: true })
    await $.command.register({ name: 'mel-agents', description: 'List the agents, numbered' })
    await $.command.register({ name: 'mel-agent', description: 'Open the side pane of an agent: /mel-agent <n>', argumentHint: '<n>' })

    return next(e)
  })

  // the host wipes $.state right after this: the bars as they are now are the session's last save, and the timer
  // keeps off the wiped state until the next session's id shows
  on('session.end', async ($, e, next) => {
    resetNext()
    try {
      if (e.sessionId === shownSession) {
        const list = savedForm(await read($, plans))
        const text = JSON.stringify(list)
        // even unchanged: other sessions may have trimmed this one's bars since (KEEP_SESSIONS)
        if (list.length > 0 || text !== lastSaved) await savePlans($, list, text, true)
      }
    } finally {
      // even when the bound cut the save short: the timer must keep off the wiped state, and the host wipes the
      // footer's figure with it, so the next one is written again even if it reads the same
      endedSession = e.sessionId
      shownSession = ''
      lastSpeed.label = ''
      lastSpeed.at = -Infinity
    }

    return next(e)
  })

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    // a subagent's question goes to Claude, not to the person: no sound, no waiting bar
    if (e.agentId) return next(e)
    return whileAsking($, () => next(e))
  })

  // the session's own task list fills a bar after the call went through: the desktop app's update_plan and the
  // terminal's task tools. A subagent's list is its own and does not take the main bar
  on('tool.call', { tool: UPDATE_PLAN_TOOL }, async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId || ran.deny !== undefined || ran.isError === true) return ran
    const now = await $.clock.now()
    await mirror($, SESSION_ID, prev => fromUpdatePlan(prev, e as unknown as UpdatePlanInput, now)).catch((err: unknown) => $.ui.log(`mels-better-claude: ${String(err)}`))

    return ran
  })

  // the app ends its turn with wrap_up, which checks off the whole list by itself: the mirrored bar finishes with it
  on('tool.call', { tool: WRAP_UP_TOOL }, async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId || ran.deny !== undefined || ran.isError === true) return ran
    const now = await $.clock.now()
    await mirror($, SESSION_ID, prev => finishTaskList(prev, now)).catch((err: unknown) => $.ui.log(`mels-better-claude: ${String(err)}`))

    return ran
  })

  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => mirrorTasks($, 'TodoWrite', e, await next(e)))
  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => mirrorTasks($, 'TaskCreate', e, await next(e)))
  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => mirrorTasks($, 'TaskUpdate', e, await next(e)))

  on('tool.call', { tool: 'ExitPlanMode' }, async ($, e, next) => {
    // a subagent's or teammate's plan (a teammate's still goes to its lead for approval) is its own work: it never
    // takes the main loop's bar, nor plays the person's sound
    if (e.agentId) return next(e)
    const ran = await whileAsking($, () => next(e))
    if (ran.deny !== undefined || ran.isError === true) return ran
    const text = (ran.result as { plan?: unknown } | undefined)?.plan
    const parsed = typeof text === 'string' ? parsePlan(text, await $.clock.now()) : null
    if (!parsed) return ran
    // a revised plan keeps what was finished; a plan approved after the last one finished is a new task
    await editPlan($, PLAN_ID, prev =>
      prev && !isNextTask(prev, parsed.title, parsed.stages)
        ? { ...parsed, stages: pointAt(carryDone(parsed.stages, prev.stages)), startedAt: prev.startedAt }
        : { ...parsed, stages: pointAt(parsed.stages), ...(prev ? afresh(prev) : {}) },
    )

    return ran
  })

  on('command.run', { command: 'progress' }, async $ => {
    if ((await read($, plans)).length === 0) return { text: 'No plan yet. A bar appears when Claude starts a task with several steps.' }
    const open = await read($, isOpen)
    await update($, isOpen, () => !open)

    const lead = await leading($)
    if (!open && lead && !lead.profile.bars) return { text: `Plan bars are off for this screen: turn them on in /progress-settings ${lead.isTerminal ? 'terminal' : 'desktop'}.` }
    return { text: open ? 'Progress bars hidden.' : 'Progress bars shown.' }
  })

  // folds every bar's agent strips at once, or shows them all again: the terminal outside fullscreen has no buttons
  on('command.run', { command: 'progress-agents' }, async $ => {
    const lead = await leading($)
    if (lead && !lead.profile.agents) return { text: `Agent rows are off for this screen: turn them on in /progress-settings ${lead.isTerminal ? 'terminal' : 'desktop'}. /mel-agents lists the agents.` }
    const now = await $.clock.now()
    const list = await read($, plans)
    const foldable = new Set(list.filter(p => canFold(p, now, stripBudget(list.length))).map(p => p.id))
    if (foldable.size === 0) return { text: 'No agent strips to fold.' }
    const isFolding = list.some(p => foldable.has(p.id) && !p.isFolded)
    await update($, plans, all => all.map(p => (foldable.has(p.id) ? { ...p, isFolded: isFolding } : p)))

    return { text: isFolding ? 'Agent strips folded; /progress-agents shows them again.' : 'Agent strips shown.' }
  })

  on('command.run', { command: 'progress-autoclose' }, async $ => {
    await setChoice($, AUTOCLOSE, !isAutoClose)
    const s = Math.round(doneStaysMs / 1000)

    return {
      text: isAutoClose
        ? `Finished bars leave ${s} s after they finish; /progress-autoclose keeps them.`
        : 'Finished bars stay until closed; /progress-autoclose turns auto-close on.',
    }
  })

  // the footer's ⚙ opens the same window; the terminal takes clicks only in fullscreen, and VS Code has no footer
  on('command.run', { command: 'progress-settings' }, async ($, e) => {
    // /progress-settings terminal opens that tab; a word that names none keeps the last one
    const word = e.args.trim().toLowerCase()
    const named = word === '' ? undefined : 'backdrops'.startsWith(word) ? 'backdrop' : TABS.find(([id, label]) => id === word || label.toLowerCase().startsWith(word))?.[0]
    if (named) await update($, settingsTab, () => named)
    // another plugin's ui.open hook may refuse it
    const opened = await openSettings($).catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
    if (typeof opened === 'string') return { text: `Settings did not open: ${opened}` }

    return { text: opened.isPlaced ? 'Settings are open.' : `Settings wait for room: ${opened.reason}` }
  })

  // the agents, numbered as /mel-agent takes them (the numbers their rows carry), and the side pane of one
  on('command.run', { command: 'mel-agents' }, async $ => ({ text: await agentsText($, await read($, plans)) }))
  on('command.run', { command: 'mel-agent' }, async ($, e) => ({ text: await agentCommand($, await read($, plans), e.args) }))

  on('command.run', { command: 'side' }, async ($, e) => {
    if (!tuned().flags.sideChat) return { text: 'The side chat is off. Turn it on in /progress-settings.' }
    // the answer is written in the pane: the command does not wait for it
    await openSide($)
    if (e.args.trim() !== '') $.clock.after(1, () => openSide($, e.args).catch(() => {}))
    return { text: 'Side chat is open.' }
  })
  on('ui.render', { component: 'Pane', requestId: SIDE_PANE }, ($, e) => renderSide($, e))

  // the agent's pane: follows its record while it works and after it ends
  on('ui.render', { component: 'Pane', requestId: AGENT_PANE }, async ($, e) => renderAgentPane($, e, await read($, plans), await paneShade($, e.surface)))

  on('ui.render', { component: 'Pane', requestId: KNOW_PANE }, ($, e) => renderKnowPane($, e))

  on('command.run', { command: 'progress-clear' }, async $ => {
    glide.clear()
    await update($, plans, () => [])
    await saveNow($)

    return { text: 'Progress bars removed.' }
  })

  // the engine measured the session after a turn: its context reading is the latest (a plain read on the tick catches the long turns)
  on('session.measure', async ($, e, next) => {
    isLimitDue = true
    cacheRead = e.promptCache
    if (isCacheDrawn) await syncCache($, await $.clock.now()).catch(() => {})
    await writeContext($, e.context).catch(() => {})
    return next(e)
  })

  // the context pane: the session's tokens and each live agent's
  on('ui.render', { component: 'Pane', requestId: CONTEXT_PANE }, async ($, e) => {
    // the first draw reads the list itself (a draw writes nothing): the tick keeps the atom from then on
    let rows = await read($, ctxAgents)
    isCtxDrawn = true
    if (!isCtxPaneOpen) {
      isCtxPaneOpen = true
      const list = await Promise.resolve().then(() => $.agent.list()).catch(() => null)
      if (list) rows = ctxAgentRows(list)
    }
    return renderContextPane($, e, await read($, context), rows, await paneShade($, e.surface))
  })
  on('ui.close', async ($, e, next) => {
    if (e.id === CONTEXT_PANE) isCtxPaneOpen = false
    return next(e)
  })

  // the footer reads how fast the model writes: bright while a response streams, dim with the last exact figure after it
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const s = await read($, speed)
    await read($, prefs)
    const reading = await read($, context)
    const profile = await profileOf($, e.surface)
    // first in the row, so on the desktop it stands left of the context figure
    const root = profile.sudo ? sudoFigure(await readSudo($)) : null
    const { Box, Button, Text } = $.ui.resolve(e)
    // other mods add their labels to modes beneath us; keep them
    const below = await next(e)
    // the context figure is the desktop's alone. The desktop draws this row as text and chips only: no picture, and a
    // blank Button laid over something shows as an empty chip, so the figure is the Button's own label
    const isCtxHere = e.surface === 'desktop' && isContextShown
    if (isCtxHere) isCtxDrawn = true
    const ctx = isCtxHere ? ctxChip(reading ?? {}) : ''
    // the prompt cache, the desktop's alone too: the terminal has it in its status line
    const isCacheHere = e.surface === 'desktop' && (await readTuning($)).flags.cache
    if (isCacheHere) isCacheDrawn = true
    const warm = isCacheHere ? await read($, cache) : null
    // the ⚙ opens the settings window where a click reaches it: the desktop, the terminal in fullscreen
    const hasGear = e.surface === 'desktop' || e.viewport?.isFullscreen === true
    return (
      <Box flexDirection="row" alignItems="center" gap={1}>
        {root ? (
          <Text key="sudo" color={root.color} dimColor={root.color === undefined}>
            {root.text}
          </Text>
        ) : null}
        {ctx !== '' ? <Button key="context-figure" plain dimColor={ctxFigure(reading ?? {}).level === 'normal'} label={ctx} onPress={() => openContextPane($)} /> : null}
        {warm ? (
          <Text key="cache" color={warm.color} dimColor={warm.color === undefined}>
            {warm.text}
          </Text>
        ) : null}
        {isSpeedShown && profile.speed ? <Text dimColor={!s.isLive}>{speedLabel(s)}</Text> : null}
        {hasGear ? <Button key="settings" plain dimColor label={e.surface !== 'desktop' ? '⚙' : GEAR_TEXT} onPress={() => openSettings($, e.surface)} /> : null}
        {below}
      </Box>
    )
  })

  // the settings window, laid out as Claude Desktop's own settings: two sections of rows, each a title and a line on
  // what it does with its control at the right, in the person's language (words). The desktop builds the window anew at
  // every redraw (the footer's figure, once a second while a response streams), which an open list or a half-typed
  // field would not survive: every control is a Button, over a picture where the surface draws one (switchSvg, segSvg)
  on('ui.render', { component: 'Pane', requestId: SETTINGS }, async ($, e) => {
    // the screen's profile may hide the speed figure whatever its own switch says
    const isSpeedDrawn = (await profileOf($, e.surface)).speed
    await read($, prefs)
    const t0 = await readTuning($)
    const tab = await read($, settingsTab)
    // the figure is on the first tab alone; the others need no redraw for it
    const s = tab === 'progress' ? await read($, speed) : { rate: null, isLive: false }
    const t = $.ui.resolve(e)
    const { Box, Button, Text } = t
    // the terminal's table carries an Svg too and draws it as nothing: the surface decides, not the table
    const Svg = e.surface !== 'terminal' && 'Svg' in t ? t.Svg : null
    const w = words
    const secs = Math.round(doneStaysMs / 1000)
    // /config takes any seconds: one the window has no cell for gets its own, picked
    const stays = STAYS.includes(secs) ? STAYS : [...STAYS, secs].sort((a, b) => a - b)
    const secsLabel = (n: number) => w.secs.replace('{n}', String(n))
    const stateWord = (isOn: boolean) => (isOn ? w.enabled : w.disabled)
    // the cells of the segmented controls: the seconds a finished bar stays, where next steps are suggested, how short an
    // answer gets none
    const stayCells: SegCell[] = stays.map(n => ({ key: `stay-${n}`, label: secsLabel(n), isPicked: n === secs, pick: () => setOption($, 'doneBarSeconds', n) }))
    const nextCells: SegCell[] = [
      { key: 'next-off', label: w.off, mode: 'off' as const },
      { key: 'next-terminal', label: w.term, mode: 'terminal' as const },
      { key: 'next-everywhere', label: w.every, mode: 'everywhere' as const },
    ].map(c => ({ key: c.key, label: c.label, isPicked: c.mode === nextStepsMode, pick: () => setNextSteps($, c.mode) }))
    const least = [40, 80, 200]
    const charCells: SegCell[] = (least.includes(minAnswerChars) ? least : [...least, minAnswerChars].sort((a, b) => a - b)).map(n => ({ key: `chars-${n}`, label: String(n), isPicked: n === minAnswerChars, pick: () => setOption($, 'minAnswerChars', n) }))
    const isNextLive = nextStepsMode !== 'off'
    // the first tab: this mod's bars, sounds and suggestions, the same on every screen
    const progressSections = (): { head: string; rows: SettingRow[] }[] => [
      {
        head: w.g1,
        rows: [
          { key: 'twinkle', title: w.fx, about: w.fxd, isOn: isTwinkling, press: () => setOption($, 'twinkle', !isTwinkling) },
          { key: 'speed', title: w.sp, about: isSpeedDrawn ? w.spd.replace('{v}', speedLabel(s).replaceAll(FIGURE_SPACE, '')) : `Off for this screen: see the ${e.surface === 'terminal' ? 'Terminal' : 'Desktop'} tab`, isOn: isSpeedShown, press: () => setChoice($, SPEED_SHOWN, !isSpeedShown) },
          ...(e.surface === 'desktop' ? [{ key: 'context', title: w.cx, about: w.cxd, isOn: isContextShown, press: () => setChoice($, CONTEXT_SHOWN, !isContextShown) }, flagRow($, 'cache', 'Prompt cache', 'In the footer, how long the conversation stays cached; once it is cold, your next message costs more')] : []),
          { key: TIME_GUESS, title: 'Haiku titles and time estimates', about: 'Each step and each agent has a small Haiku of its own that looks at it now and then (every 45 s to 3 min), apart from your conversation; off, the bars keep their own names and usual times', isOn: isGuessing, press: () => setChoice($, TIME_GUESS, !isGuessing) },
          ...(e.surface === 'desktop' ? [{ key: SHOULD_KNOW, title: 'You should know', about: 'On long tasks, a second look at the conversation flags what you might miss; it counts toward your usage', isOn: isKnowOn, press: () => setChoice($, SHOULD_KNOW, !isKnowOn) }] : []),
          { key: PROMPT_BUTTONS, title: w.pb, about: w.pbd, isOn: isPromptButtonsOn, press: () => setChoice($, PROMPT_BUTTONS, !isPromptButtonsOn) },
          ...(isVoiceShown ? [flagRow($, 'voice', 'Voice button', 'Beside the send button', isPromptButtonsOn)] : []),
          flagRow($, 'modelColors', 'Model colours', 'Bars and rows wear the colour of their model. Off, all wear one'),
          flagRow($, 'stepLine', 'Step at work', 'A line under the bar for what is worked on now'),
          flagRow($, 'agentsBar', 'Agents bar', 'A bar of their own for agents that work outside a task list'),
          pickRow('rows', 'Agent rows', 'The most under one bar; the rest fold into one line', ROW_COUNTS, t0.rowCount, String, rowCount => setTuning($, { rowCount })),
        ],
      },
      {
        head: w.g2,
        rows: [
          { key: AUTOCLOSE, title: w.ac, about: w.acd, isOn: isAutoClose, press: () => setChoice($, AUTOCLOSE, !isAutoClose) },
          { key: 'stays', title: w.st, about: w.std, cells: stayCells, isLive: isAutoClose },
          { key: 'sounds', title: w.sn, about: w.snd, isOn: isSoundOn, press: () => setChoice($, SOUNDS, !isSoundOn) },
          flagRow($, 'chimeAsk', 'Chime on a question', 'When Claude waits for you', isSoundOn),
          flagRow($, 'chimeDone', 'Chime on the finish', 'When a bar is done', isSoundOn),
          flagRow($, 'askAmber', 'Amber on a question', 'A bar turns amber when an answer ends on a question'),
          flagRow($, 'learn', 'Learn from past work', 'Keeps how long jobs and agents took on this computer, for better estimates'),
          { key: 'forget', title: 'What was learnt', about: `${getKnown().jobs.length} jobs and ${getKnown().agents.length} agents`, cells: [{ key: 'forget-now', label: 'Forget', isPicked: false, pick: () => forgetPast($) }], extra: 1.15 },
        ],
      },
      {
        head: 'Suggestions and questions',
        rows: [
          { key: NEXT_STEPS, title: w.ns, about: w.nsd, cells: nextCells, extra: 1.15 },
          pickRow('count', 'How many', 'The most suggestions on the card', COUNTS, t0.nextCount, String, nextCount => setTuning($, { nextCount }), { isLive: isNextLive }),
          flagRow($, 'nextActions', 'Buttons on the card', 'Send, Side chat, Add to box, Give to an agent, Copy, Remove, Other ideas', isNextLive),
          flagRow($, 'nextGhost', 'First one in the box', 'The first suggestion also stands dim in the message box', isNextLive),
          flagRow($, 'sideChat', 'Side chat', 'Ask about the conversation in a side pane, apart from it: /side'),
          { key: 'chars', title: 'Shortest answer', about: 'Characters an answer needs to get next steps', cells: charCells, isLive: isNextLive },
          { key: 'skills', title: 'Suggest commands', about: 'A next step may be a slash command', isOn: isSuggestingSkills, press: () => setOption($, 'suggestSkills', !isSuggestingSkills) },
        ],
      },
    ]
    const sections = tab === 'progress' ? progressSections() : tab === 'models' ? modelSections($) : tab === 'claude' ? await claudeSections($) : tab === 'backdrop' ? backdropSections($, await backdropOf($)) : displaySections($, tab, await profileOf($, tab === 'terminal' ? 'terminal' : 'desktop'), await backdropOf($), (await readSudo($)) !== null).concat(tab === 'terminal' ? await pictureSections($) : [])
    const rows = sections.flatMap(sec => sec.rows)
    // the cell a label needs on the desktop, the same for all of a control so the track is even: the widest of their Buttons
    // `extra` widens the cells of a control of words (Next steps): the measure runs short of a wide word in some languages
    // and the desktop cuts it with an ellipsis. The seconds keep the measure alone, as they did in 2.1
    const segWOf = (cells: SegCell[], extra = 1) => Math.max(44, ...cells.map(c => Math.ceil(buttonW(`${FIGURE_SPACE}${c.label}${FIGURE_SPACE}`) * extra)))
    // the terminal's switch reads ━━● On / ●━━ Off, the word padded so the brackets line up
    const wordCells = Math.max(columnsOf(w.enabled), columnsOf(w.disabled))
    const titleCells = Math.min(24, Math.max(...rows.map(r => columnsOf(r.title))) + 2)
    // a terminal pane too narrow for a title, its line and the widest control on one row (the dock beside a 110-column
    // transcript is 39) gives the line a row of its own under the title, so neither the title nor a control is cut.
    // A switch is [ ━━● On ], a seconds cell [ 30 s ]
    const controlCells = Math.max(
      wordCells + 8,
      ...rows.map(x => (x.isWide ? 0 : (x.cells ?? []).reduce((n, c) => n + columnsOf(c.label) + 4, 0))),
    )
    const isNarrow = e.props.bodyColumns < titleCells + 1 + 16 + 1 + controlCells
    // the seconds: on the desktop one track cut into cells, the picked one raised; on the terminal [ 10 s ][ 30 s ]..., the
    // picked one in the accent colour. Dim while auto-close is off, still pressable: they wait for it. The terminal
    // draws a dim Button grey whatever its variant, so there the picked one stays lit, or the pick would not show
    const segment = (cells: SegCell[], isLive: boolean, id: string, title: string, extra = 1) => {
      const segW = segWOf(cells, extra)
      // a terminal pane too narrow for the cells in a row: the picked one alone, and a press goes on to the next
      const at = cells.findIndex(c => c.isPicked)
      const now = cells[at]
      if (!Svg && id !== 'tabs' && now && cells.length > 1 && cells.reduce((n, c) => n + columnsOf(c.label) + 4, 0) > e.props.bodyColumns)
        return <Button key={`${id}-next`} variant="primary" label={`${now.label} ›`} onPress={() => cells[(at + 1) % cells.length]?.pick()} />
      return (
        <Box key={id} flexDirection="row" flexShrink={0}>
          {cells.map((c, i) => {
            // variant marks the picked one; plain draws it the same, the raised thumb under it shows it
            const marks = c.isPicked ? { variant: 'primary' as const } : {}
            const label = `${FIGURE_SPACE}${c.label}${FIGURE_SPACE}`
            return Svg ? (
              <Box key={`seg-${c.key}`} flexShrink={0} justifyContent="center" alignItems="center">
                <Svg source={segSvg(segW, i, cells.length, c.isPicked, isLive)} alt={`${title}: ${c.label}`} width={segW} height={SEG_H} />
                <Box position="absolute" top={0} left={0} right={0} bottom={0} justifyContent="center" alignItems="center">
                  <Button key={c.key} plain dimColor={!c.isPicked || !isLive} hover={NO_PLATE} {...marks} label={label} onPress={c.pick} />
                </Box>
              </Box>
            ) : (
              <Button key={c.key} dimColor={!isLive && !c.isPicked} {...marks} label={c.label} onPress={c.pick} />
            )
          })}
        </Box>
      )
    }
    const control = (r: SettingRow) => {
      if (r.cells) return segment(r.cells, r.isLive !== false, `cells-${r.key}`, r.title, r.extra)
      if (r.isOn === undefined) return null
      const press = () => r.press?.()
      // the picture says what the switch is and where it stands; the Button over it is blank
      if (Svg)
        return (
          <Box key={`switch-${r.key}`} flexShrink={0} justifyContent="center" alignItems="center">
            <Svg source={switchSvg(r.isOn, r.isLive !== false)} alt={`${r.title}: ${stateWord(r.isOn)}`} width={SWITCH_BOX} height={SWITCH_H} />
            <Box position="absolute" top={0} left={0} right={0} bottom={0} justifyContent="flex-end" alignItems="center">
              <Button key={r.key} plain hover={NO_PLATE} label={SWITCH_LABEL} onPress={press} />
            </Box>
          </Box>
        )
      // the terminal draws the children, ━━● On: no label, which it would draw instead. Its focus ring starts on
      // Auto-close, whose press reloads nothing
      return (
        <Button key={r.key} {...(e.surface === 'terminal' && r.key === AUTOCLOSE ? { autoFocus: true as const } : {})} onPress={press}>
          <Text color={r.isOn && r.isLive !== false ? 'suggestion' : undefined} dimColor={!r.isOn || r.isLive === false}>
            {r.isOn ? '━━●' : '●━━'}
          </Text>
          {` ${stateWord(r.isOn)}${' '.repeat(wordCells - columnsOf(stateWord(r.isOn)))}`}
        </Button>
      )
    }
    // a row's line, dim
    const about = (r: SettingRow, wrap: 'wrap' | 'truncate') => (
      <Text dimColor wrap={wrap}>
        {r.about}
      </Text>
    )
    const cellsWide = (r: SettingRow) => (r.cells ? r.cells.reduce((n, c) => n + columnsOf(c.label) + 4, 0) : wordCells + 8)
    const hasRoom = (r: SettingRow) => columnsOf(r.title) + 1 + cellsWide(r) <= e.props.bodyColumns
    // the desktop: a title over its line, the control at the right, a hairline between rows; the terminal: one line each,
    // or on a narrow pane the title with the control and the line under them
    const line = (r: SettingRow) =>
      r.isWide ? (
        <Box key={`row-${r.key}`} flexDirection="column">
          <Text>{r.title}</Text>
          {about(r, 'wrap')}
          {control(r)}
        </Box>
      ) : Svg ? (
        <Box key={`row-${r.key}`} flexDirection="row" alignItems="center" gap={2}>
          <Box flexDirection="column" flexGrow={1} flexShrink={1}>
            <Text>{r.title}</Text>
            {about(r, 'wrap')}
          </Box>
          {control(r)}
        </Box>
      ) : isNarrow ? (
        <Box key={`row-${r.key}`} flexDirection="column">
          {hasRoom(r) ? (
            <Box flexDirection="row" alignItems="center" gap={1}>
              <Box flexGrow={1} flexShrink={1}>
                <Text wrap="truncate">{r.title}</Text>
              </Box>
              {control(r)}
            </Box>
          ) : (
            // a control so wide that the title beside it would be cut goes under it
            <Box flexDirection="column">
              <Text wrap="truncate">{r.title}</Text>
              {control(r)}
            </Box>
          )}
          {about(r, 'truncate')}
        </Box>
      ) : (
        <Box key={`row-${r.key}`} flexDirection="row" alignItems="center" gap={1}>
          <Box width={titleCells} flexShrink={0}>
            <Text wrap="truncate">{r.title}</Text>
          </Box>
          <Box flexGrow={1} flexShrink={1}>
            {about(r, 'truncate')}
          </Box>
          {control(r)}
        </Box>
      )
    const isShort = !Svg && e.props.bodyColumns < TAB_CELLS
    const tabCells: SegCell[] = TABS.map(([id, label]) => ({ key: `tab-${id}`, label: isShort ? (SHORT_TABS[id] ?? label) : label, isPicked: id === (tab === 'backdrop' ? 'app' : tab), pick: () => update($, settingsTab, () => id) }))
    return (
      <Box flexDirection="column">
        {segment(tabCells, true, 'tabs', 'Settings tab', 1.15)}
        {sections.map((sec, i) => (
          <Box key={`section-${tab}-${i}`} flexDirection="column" marginTop={1}>
            <Text bold>{sec.head}</Text>
            {sec.rows.flatMap(r => [...(Svg ? [<Svg key={`rule-${r.key}`} source={RULE} alt="divider" height={13} />] : []), line(r)])}
          </Box>
        ))}
      </Box>
    )
  })

  on('ui.render', { component: 'BesidePrompt' }, async ($, e, next) => {
    // read, so the window's switch redraws the buttons at once
    await read($, prefs)
    if (!isPromptButtonsOn) return next(e)
    // a voice command that was missing or unreadable at session start is looked for again, at most once a minute
    if (!isVoiceShown) {
      const now = await $.clock.now()
      if (now - voiceCheckedAt >= VOICE_RECHECK_MS) {
        voiceCheckedAt = now
        isVoiceShown = (await hasVoiceCommand($)) === true
      }
    }
    // on the terminal the buttons float on the footer's row: they stand left of the figures SessionMode draws there
    let footer = 0
    if (e.surface === 'terminal') {
      const profile = await profileOf($, e.surface)
      const root = profile.sudo ? sudoFigure(await readSudo($)) : null
      const label = isSpeedShown && profile.speed ? speedLabel(await read($, speed)) : ''
      for (const text of [root?.text ?? '', label]) if (text !== '') footer += columnsOf(text) + 1
    }
    return renderButtons($, e, e.props.maxColumns, isVoiceShown && (await readTuning($)).flags.voice, footer) ?? next(e)
  })

  on('ui.message', async ($, e, next) => {
    if (e.component === 'BesidePrompt' && isPromptButtonsOn) {
      // a press waits for the session to be idle: the hook never holds the frame for it
      const logFail = (err: unknown) => void $.ui.log(`prompt button: ${err instanceof Error ? err.message : String(err)}`)
      if (e.element === 'send') void pressSend($).catch(logFail)
      else if (e.element === 'voice') void pressVoice($).catch(logFail)
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const { flags } = await readTuning($)
    const list = (await read($, plans)).filter(p => flags.agentsBar || p.id !== AGENTS)
    // read, so another model colours the bars at once
    sessionModel = await read($, mainModel)
    const profile = await profileOf($, e.surface)
    // with the agent rows off a bar has none to draw or fold
    const rowsOf = (p: Plan, now: number) => (profile.agents ? shownAgents(p, now, stripBudget(list.length)) : null)
    const isFoldable = (p: Plan, now: number) => profile.agents && canFold(p, now, stripBudget(list.length))
    const shownCard = await read($, nextSteps)
    const steps = shownCard && shownCard.items.length > 0 && !e.props.hasSurvey ? cardFor($, e, shownCard) : null
    const note = e.props.hasSurvey ? null : await renderNote($, e, isKnowOn)
    const card = steps && note ? $.ui.resolve(e).Box({ flexDirection: 'column', gap: 1, children: [note, steps] }) : (note ?? steps)
    if (list.length === 0 || !profile.bars || e.props.hasSurvey || !(await read($, isOpen))) {
      band = null
      if (!card) return next(e)
      const { Box } = $.ui.resolve(e)
      const under = await next(e)
      return under ? (
        <Box flexDirection="column" gap={hasContent(under) ? 1 : 0}>
          {card}
          {under}
        </Box>
      ) : (
        card
      )
    }
    if (e.surface === 'terminal') {
      const { Box, Button, Text, Raster } = $.ui.resolve(e)
      await read($, tick)
      const now = await $.clock.now()
      await (firstTint ??= readTint($, now, next.signal).then(() => void (isLight = tintIsLight())))
      const cols = Math.max(1, e.props.bodyColumns || 100)
      const hasClicks = e.viewport?.isFullscreen === true
      // where clicks land, a bar with agent strips gets a fold button before its ✕; every row keeps its cell, so the
      // rows still line up
      const hasFold = hasClicks && list.some(p => isFoldable(p, now))
      const rest = (hasClicks ? 15 : 13) + (hasFold ? 2 : 0)
      // in a narrow band the title gives way before the track: the track keeps 12 cells while the title shrinks, and
      // below 4 columns of title there is none (its cell and gap go to the track), so the row never runs past the band
      const fit = Math.min(Math.max(4, Math.min(Math.round(cols * 0.28), Math.max(...list.map(p => columnsOf(jobTitle(p)))))), cols - rest - 12)
      const titleW = fit >= 4 ? fit : 0
      const trackW = Math.max(4, Math.min(512, cols - titleW - rest + (titleW > 0 ? 0 : 1)))
      const under = titleW > 0 ? titleW + 3 : 2
      // the agent rows' gutter holds the row's number (the one /mel-agent takes): a pressable one where clicks land, dim
      // text on the main screen, nothing below 32 columns where the row's own words come first; wide enough for the
      // largest number and a space
      const nums = agentNumbers(list)
      const gutter = cols >= 32 && nums.size > 0 ? Math.max(2, String(nums.size).length + 1) : 2
      const rowCols = Math.max(4, cols - gutter)
      const hasSections = cols >= 40
      // the share stands in the pill of a bar with a time to tell; a track too short for both keeps it here
      const isShareOut = trackW < 28 || list.some(p => !hasShareInPill(p, now))
      band = { requestId: e.requestId, W: trackW, S: rowCols, list, hasRows: profile.agents, hasSections }
      refusedAt = null
      refusedInRow = 0
      const tree = (
        <Box flexDirection="column">
          {list.map(p => {
            const v = rowsOf(p, now)
            const strips = v ? stripCells(v, NO_NUMBERS, rowCols, now) : []
            const targets = v ? rowTargets(v) : []
            const pct = percent(p, now)
            return (
              <Box key={`bar-${p.id}`} flexDirection="column">
                <Box flexDirection="row" gap={1}>
                  <Text color={planWord(p)}>{STATE_GLYPH[p.state]}</Text>
                  {titleW > 0 ? (
                    <Box width={titleW} flexShrink={0}>
                      <Text wrap="truncate">{jobTitle(p)}</Text>
                    </Box>
                  ) : null}
                  <Raster key={`track-${p.id}`} columns={trackW} rows={1} cells={trackCells(p, trackW, now)} />
                  {isShareOut ? <Text dimColor>{trackW < 28 || !hasShareInPill(p, now) ? `${String(pct).padStart(3, FIGURE_SPACE)}%` : '    '}</Text> : null}
                  {hasFold ? (
                    <Box width={1} flexShrink={0}>
                      {isFoldable(p, now) ? <Button key={`fold-${p.id}`} plain dimColor label={p.isFolded ? '▸' : '▾'} onPress={() => foldPlan($, p.id)} /> : null}
                    </Box>
                  ) : null}
                  {hasClicks ? <Button key={`close-${p.id}`} plain dimColor label="✕" onPress={() => dropPlan($, p.id)} /> : null}
                </Box>
                {p.note && p.state !== 'running' ? (
                  <Box marginLeft={under}>
                    <Text color={planWord(p)} wrap="truncate">{p.note}</Text>
                  </Box>
                ) : null}
                {hasSections && hasSection(p) ? (
                  <Box flexDirection="row" height={1} flexShrink={0}>
                    <Box width={gutter} flexShrink={0} />
                    <Raster key={`section-${p.id}`} columns={rowCols} rows={1} cells={sectionCells(p, rowCols, now)} />
                  </Box>
                ) : null}
                {strips.length > 0 ? (
                  <Box flexDirection="column">
                    {strips.map((r, i) => {
                      const target = targets[i] ?? null
                      const row = v?.rows[i]
                      const n = row?.kind === 'agent' && cols >= 32 ? nums.get(row.a.id) : undefined
                      // no Button over the row's cells (the terminal draws a label over them): the press is the number's
                      // own Button in the gutter, and a team header's arrow
                      const label = n !== undefined ? String(n) : row?.kind === 'team' ? '▸' : ''
                      const mark =
                        label === '' ? null : hasClicks && target ? (
                          <Button key={target.key} plain dimColor label={label} onPress={() => pressRow($, target.id)} />
                        ) : n !== undefined ? (
                          <Text dimColor>{label}</Text>
                        ) : null
                      return (
                        <Box key={`row-${p.id}-${r.key}`} flexDirection="row" height={1} flexShrink={0}>
                          <Box width={gutter} flexShrink={0}>
                            {mark}
                          </Box>
                          <Raster key={`strip-${p.id}-${r.key}`} columns={rowCols} rows={1} cells={r.cells} />
                        </Box>
                      )
                    })}
                  </Box>
                ) : null}
              </Box>
            )
          })}
        </Box>
      )
      // the cells above start a glide where the bar moved; the frames that carry it start with them
      syncFrames($, now)
      // the engine keeps this tree, and a band folded and shown again mounts it anew, glide start and all (frames sent
      // while it was folded were refused): once the glides are over the band is drawn again standing, where they end
      const settleAt = Math.max(0, ...list.map(p => glide.get(p.id)).map(g => (g && g.from !== g.to ? g.at + GLIDE_MS + 100 : 0)))
      if (settleAt > 0) settleBy($, settleAt + 50, now)
      // what the host and the plugins after this one draw here stays, under the bars, next to the prompt (issue #15).
      // Asked last: a slow hook below would otherwise let an older draw set the band after a newer one
      const below = await next(e)
      // the gap only over something that shows; the drawing itself is never left out
      return below || card ? (
        <Box flexDirection="column" gap={hasContent(below) || card ? 1 : 0}>
          {tree}
          {card}
          {below}
        </Box>
      ) : (
        tree
      )
    }
    const t = $.ui.resolve(e)
    const { Box, Button, Text } = t
    const Svg = 'Svg' in t ? t.Svg : null
    const total = Math.max(320, (e.props.bodyColumns || 100) * 8)
    // a bar is a line of words (its title, its counts, the share, its buttons) with the track under it, as wide as the
    // band. Desktop reports ~8 CSS px per column; a few are kept so the picture never runs past the edge
    await read($, tick)
    // read for its redraws only: the footer's figure changing asks the whole session to draw again, and a band that read
    // nothing changed is handed back as it was last drawn. Rebuilt from that very source, a picture starts its glide
    // over (the pill went back to where it set off and slid again), and its clocks and stream run from the old time
    await read($, speed)
    const now = await $.clock.now()
    // a bar with agent strips gets a fold chevron before its ✕ (up folds, down shows), in a cell every row keeps so
    // the rows line up; wide enough for the desktop's own button, which a narrower cell squeezes to a dot
    const hasFold = list.some(p => isFoldable(p, now))
    const trackW = Math.min(1600, total - 12)
    // a hairline between task bars, so each bar and its agent strips read as one group
    const divider = `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="1"><rect width="${total}" height="1" fill="#808080" fill-opacity=".22"/></svg>`

    const bars = (
      <Box flexDirection="column" gap={1}>
        {list.flatMap((p, i) => {
          const v = rowsOf(p, now)
          const track = trackSvg(p, trackW, now)
          const rows = v && Svg ? stripsSvg(v, agentNumbers(list), trackW, now) : []
          const targets = v ? rowTargets(v) : []
          // a glide (as good as over at PICTURE_STAND_MS) or a strip's morph still running is drawn once more when it
          // is over, standing: timed from the move, not from this draw, so a draw late in the glide does not hold the
          // gliding picture on any longer. Each end on its own, the first one first: a strip's later morph does not
          // hold a glide on. A few ms past the end, so the draw it brings finds it over
          for (const end of [drawn.get(p.id)?.glideUntil ?? 0, ...rows.map(r => r.until)]) if (end > 0) settleBy($, end + 5, now)
          const hover = liveSource(track.overlay, now)
          const section = Svg && hasSection(p) ? sectionSvg(p, trackW, now) : null
          const strips = Svg
            ? rows.map((r, i) => {
                const target = targets[i] ?? null
                const picture = (
                  <Svg
                    key={`strip-${p.id}-${r.key}`}
                    source={liveSource(`<svg xmlns="http://www.w3.org/2000/svg" width="${trackW}" height="${r.height}">${isTwinkling ? STRIP_STYLE : STRIP_STILL}${r.html}</svg>`, now)}
                    alt={stripAlt(p, r.key, now, v?.hidden.length ?? 0)}
                    width={trackW}
                    height={r.height}
                  />
                )
                // a blank Button over the picture takes the press (the fold chip's way); figure spaces make it as wide as the row
                return target ? (
                  <Box key={`row-${p.id}-${r.key}`} flexShrink={0}>
                    {picture}
                    <Box position="absolute" top={0} left={0} right={0} bottom={0} justifyContent="center" alignItems="center">
                      <Button key={target.key} plain hover={NO_PLATE} label={ROW_LABEL(trackW)} onPress={() => pressRow($, target.id)} />
                    </Box>
                  </Box>
                ) : (
                  picture
                )
              })
            : []
          const agentsAlt = isFoldable(p, now) ? `; agents: ${(p.agents ?? []).map(a => `${a.title} ${a.state}`).join(', ')}` : ''
          const line = i > 0 && Svg ? [<Svg key={`div-${p.id}`} source={divider} alt="divider" width={total} height={1} />] : []
          const w = atHead(p)
          const pct = percent(p, now)
          const left = leftLabel(p, now)
          const color = planColor(p)
          const stageName = p.stages[w.stage]?.name ?? ''
          // the colour and the icon say a bar failed or waits on the person; the words say it too, note or not
          const failedAt = p.stages.flatMap(s => s.steps).find(st => st.status === 'error')?.title
          const stateAlt = p.state === 'needs_input' ? 'waiting for your answer, ' : p.state === 'error' ? `failed${failedAt ? ` at ${failedAt}` : ''}, ` : ''
          const alt =
            p.state === 'done'
              ? `${jobTitle(p)}: done, ${plural(w.total, 'step')}${p.endedAt ? ` in ${elapsed(p.endedAt - p.startedAt)}` : ''}`
              : `${jobTitle(p)}: ${stateAlt}${stageName}, step ${w.step} of ${w.stageSize}, ${pct}%${left ? `, about ${left.replace('~', '')}` : ''}${p.note ? ` — ${p.note}` : ''}${agentsAlt}`
          const bar = `${'━'.repeat(Math.round(pct / 4))}${'─'.repeat(25 - Math.round(pct / 4))}`

          return [
            ...line,
            <Box key={`bar-${p.id}`} flexDirection="column">
              <Box flexDirection="row" alignItems="center" gap={1}>
                <Text color={color}>{STATE_GLYPH[p.state]}</Text>
                <Text wrap="truncate">{jobTitle(p)}</Text>
                {total >= 480 ? (
                  <Box flexShrink={0}>
                    <Text dimColor>{countsText(p)}</Text>
                  </Box>
                ) : null}
                <Box flexGrow={1} />
                {Svg && left !== '' ? null : (
                  <Box flexShrink={0}>
                    <Text dimColor>{`${String(pct).padStart(3, FIGURE_SPACE)}%`}</Text>
                  </Box>
                )}
                {hasFold ? (
                  <Box width={5} flexShrink={0}>
                    {isFoldable(p, now) ? (
                      Svg ? (
                        <Box key={`foldchip-${p.id}`} width={5} height={1} justifyContent="center" alignItems="center">
                          <Svg source={foldChip(!!p.isFolded)} alt={p.isFolded ? 'show the agents' : 'fold the agents'} width={FOLD_W} height={FOLD_H} />
                          <Box position="absolute" top={0} left={0} right={0} bottom={0} justifyContent="center" alignItems="center">
                            <Button key={`fold-${p.id}`} plain label={'  '} onPress={() => foldPlan($, p.id)} />
                          </Box>
                        </Box>
                      ) : (
                        <Button key={`fold-${p.id}`} plain dimColor label={p.isFolded ? '⌄' : '⌃'} onPress={() => foldPlan($, p.id)} />
                      )
                    ) : null}
                  </Box>
                ) : null}
                <Button key={`close-${p.id}`} plain dimColor label="✕" onPress={() => dropPlan($, p.id)} />
              </Box>
              {Svg ? (
                <Box flexDirection="column" flexShrink={0}>
                  <Box key={`track-${p.id}`}>
                    <Svg source={liveSource(track.base, now)} alt={alt} width={trackW} height={TRACK_H} />
                    {track.clock ? (
                      // the pill's clock, shown by the desktop's own hover of this keyed Box: the pointer over the frame
                      // below is over the Box too. Under the frame, so the checkpoint tips still take the pointer; not
                      // placed itself, or the desktop would lift it out as a hover card
                      <Box position="absolute" top={0} left={0}>
                        <Box display="none" hover={{ display: 'flex' }}>
                          <Svg source={liveSource(track.clock, now)} alt={`${jobTitle(p)} has run for ${elapsed(now - p.startedAt)}`} width={trackW} height={TRACK_H} />
                        </Box>
                      </Box>
                    ) : null}
                    <Box position="absolute" top={0} left={0}>
                      <Svg source={hover} alt={timesAlt(p)} width={trackW} height={TRACK_H} isInteractive />
                    </Box>
                  </Box>
                  {section ? (
                    <Svg
                      key={`section-${p.id}`}
                      source={`<svg xmlns="http://www.w3.org/2000/svg" width="${trackW}" height="${section.height}">${STRIP_STILL}${section.html}</svg>`}
                      alt={`now: ${nowText(p)}`}
                      width={trackW}
                      height={section.height}
                    />
                  ) : null}
                  {strips}
                </Box>
              ) : (
                <Box flexDirection="column">
                  <Text>
                    <Text color={color}>{bar.replace(/─/g, '')}</Text>
                    <Text dimColor>{bar.replace(/━/g, '')}</Text>
                    <Text color={color}>{` ${left || `${stageName} ${w.step}/${w.stageSize}`}`}</Text>
                  </Text>
                  {hasSection(p) ? <Text dimColor wrap="truncate">{`▸ ${nowText(p)}`}</Text> : null}
                </Box>
              )}
            </Box>,
          ]
        })}
      </Box>
    )
    const below = await next(e)
    return below || card ? (
      <Box flexDirection="column" gap={hasContent(below) || card ? 1 : 0}>
        {bars}
        {card}
        {below}
      </Box>
    ) : (
      bars
    )
  })

  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    if (!('agentId' in started) || !started.agentId) return started
    const id = started.agentId
    const now = await $.clock.now()
    const parentHome = e.parentAgentId ? agentHome.get(e.parentAgentId) : undefined
    // an agent the main loop starts goes under the latest open bar
    const home = parentHome ?? [...(await read($, plans))].reverse().find(p => isOpenPlan(p))?.id ?? AGENTS
    const run: AgentRun = {
      id,
      // a teammate by its roster name, then the call's name, its description, its type
      title: nameOf(started.teammateId?.split('@')[0], e.name, e.description, e.subagentType) || 'Agent',
      state: 'running',
      tool: 'Starting',
      model: started.model,
      startedAt: now,
      endedAt: null,
      depth: 0,
    }
    // known only once its strip is stored, so the cleanup in the clock never sees a home without the agent
    agentHome.set(id, await placeRun($, run, home, e.parentAgentId, now))
    // after its row is stored: the clock forgets the notes of an agent no bar shows
    noteBrief(id, e.prompt, e.subagentType)
    await recordSpawn($, e, started).catch((err: unknown) => $.ui.log(`mels-better-claude: ${String(err)}`))

    return started
  })

  // an agent's strip turns amber only while a permission dialog for its call is really shown:
  // an ask the auto-mode classifier settles by itself raises no dialog and asks nobody
  on('classic.PermissionRequest', async ($, e, next) => {
    const agentId = e.agent_id
    // the request names no call: take that agent's oldest call of this tool not yet asked, else its oldest not asked
    const open = [...flights.values()].filter(f => f.agentId === agentId && !f.isAsked)
    const flight = open.find(f => f.tool === e.tool_name) ?? open[0]
    if (agentId && flight) {
      flight.isAsked = true
      await showAgent($, agentId)
    }
    const answer = await next(e)
    // a settings hook that answered the request leaves no dialog in front of the person
    if (agentId && flight && answer.decision) {
      flight.isAsked = false
      await showAgent($, agentId)
    }

    return answer
  })

  // allowed and about to run: the dialog is gone, so a long command does not go on saying it needs approval
  on('tool.run', async ($, e, next) => {
    const flight = e.tool_use_id ? flights.get(e.tool_use_id) : undefined
    if (flight?.isAsked) {
      flight.isAsked = false
      await showAgent($, flight.agentId).catch(() => {})
    }
    return next(e)
  })

  on('classic.PermissionDenied', async ($, e, next) => {
    const agentId = e.agent_id
    const flight = flights.get(e.tool_use_id) ?? [...flights.values()].find(f => f.agentId === agentId && f.isAsked)
    if (agentId && flight) {
      flight.isAsked = false
      await showAgent($, agentId)
    }

    return next(e)
  })

  // the first request of an agent's loop says what it runs on: the resolved model and its effort
  on('turn.step', async function* ($, e, next) {
    const agentId = e.agentId
    if (agentId && (await knowAgent($, agentId, true))) {
      const effort = e.effort === undefined ? undefined : String(e.effort)
      const known = (await read($, plans)).flatMap(p => p.agents ?? []).find(a => a.id === agentId)
      if (known && (known.model !== e.model || known.effort !== effort)) await editAgent($, agentId, a => ({ ...a, model: e.model, effort }))
      // a response of its own loop: it is no remote agent, and the usage of each response counts its tokens live
      await recordLoop($, agentId).catch(() => {})
    }
    if (agentId) {
      const own = next(e)
      let usage: TurnUsage | null = null
      let said = ''
      for await (const c of own) {
        if (c.kind === 'stop') usage = c.usage
        if (c.kind === 'text' && said.length < 1000) said += c.text
        yield c
      }
      noteWords(agentId, said)
      const result = await own.result
      await recordStepUsage($, agentId, usage).catch(() => {})
      return result
    }

    // the main conversation's response, timed piece by piece for the footer's tokens per second; the footer is written
    // at most once a second, and only when what it reads changes
    const m = newMeter()
    const show = (value: Speed, isFinal = false) => {
      const label = `${speedLabel(value)}|${value.isLive}`
      m.shown = label
      // the figure turned off in the window: only a response's final figure is written, so the desktop is not drawn
      // anew every second for a figure nobody sees
      if (!isSpeedShown && !isFinal) return
      const t = performance.now()
      if (label === lastSpeed.label || (!isFinal && t - lastSpeed.at < WRITE_EVERY_MS)) return
      lastSpeed.label = label
      lastSpeed.at = t
      void update($, speed, () => value).catch(() => {})
    }
    const stream = next(e)
    // no piece comes while the response waits, so a clock looks in: a wait dims the figure instead of leaving it bright
    // (written at once: the wait is seen only on this tick, so a write held back here would leave it bright)
    const wait = $.clock.every(SHOW_EVERY_MS, () => {
      const t = performance.now()
      if (!isWaiting(m, t)) return
      endStretch(m)
      if (m.shown !== '') show({ rate: average(e.model, sofar(m, t)), isLive: false }, true)
    })
    let stop: { tokens: number | null; t: number } | null = null
    let isStopped = false
    const texts = new Map<number, string>()
    try {
      for await (const c of stream) {
        if (c.kind === 'text') texts.set(c.index, (texts.get(c.index) ?? '') + c.text)
        const t = performance.now()
        if (c.kind === 'stop') {
          stop = { tokens: c.usage?.output_tokens ?? null, t }
        } else {
          see(m, c, t)
          if (t - m.shownAt >= SHOW_EVERY_MS) {
            const now = sofar(m, t)
            const rate = average(e.model, now)
            // live while the response's own writing is being measured; dim while it thinks out of sight
            if (rate !== null) {
              m.shownAt = t
              show({ rate, isLive: m.visibleFrom !== null })
            }
          }
        }
        yield c
      }
      const result = await stream.result
      noteStep(texts, result)
      if (stop) {
        // the tools the API ran itself are known once the response is whole, each with when it started and ended; one
        // whose result never came waited until the end
        const uses = result.serverToolUses ?? []
        const end = uses.length > 0 ? await $.clock.now() : 0
        const waited = uses.reduce((sum, u) => sum + (u.endedAt ?? end) - u.startedAt, 0)
        if (stop.tokens !== null) finish(m, e.model, stop.tokens, stop.t - waited, uses.length > 0)
        show({ rate: average(e.model), isLive: false }, true)
        isStopped = true
      }
      return result
    } finally {
      wait.cancel()
      // a response cut short leaves the average of those that finished, dimmed
      if (!isStopped && m.shown !== '') show({ rate: average(e.model), isLive: false }, true)
    }
  })

  on('turn.complete', async ($, e, next) => {
    const agentId = e.agentId
    if (!agentId) {
      if (e.reason === 'answer') await foldNotes($, e.answer).catch((err: unknown) => $.ui.log(`mels-better-claude: ${String(err)}`))
      isTurnLive = false
      // a glide still under way lands now: frames running on would go out with the engine's end-of-turn redraw
      for (const [id, g] of glide) glide.set(id, { ...g, from: g.to })
    }
    if (agentId) await recordTurnEnd($, e).catch((err: unknown) => $.ui.log(`mels-better-claude: ${String(err)}`))
    if (agentId && (await knowAgent($, agentId))) {
      const isFailed = e.reason !== 'answer'
      // a teammate's answer ends its turn, not its work: it rests until its next message
      const isRest = !isFailed && isTeammate(agentId)
      await endAgent($, agentId, isFailed, e.reason === 'aborted' ? 'Stopped' : isFailed ? 'Failed' : 'Done', false, isRest)
    }
    // a plan whose steps are all finished closes itself; a failed one or one waiting on the person stays as it is,
    // since it still asks for attention. Each is closed from the latest stored bar, so an agent's end written meanwhile
    // stays
    for (const p of await read($, plans)) {
      if (p.id === AGENTS || p.state !== 'running' || !isAllFinished(p)) continue
      const now = await $.clock.now()
      await editPlan($, p.id, prev => (prev?.state === 'running' && isAllFinished(prev) ? { ...prev, state: 'done', endedAt: now } : 'skip'))
    }

    const result = await next(e)
    if (!agentId && e.reason === 'answer') await watchTurn($, isKnowOn).catch(() => {})
    // a suggestion only for the main thread's own answer, and never for the turn end of our own fork
    if (!agentId && e.reason === 'answer' && turnByPerson && !forkInFlight()) {
      const seq = turnSeq
      const wasHandedOver = isHandedOver
      const session = await $.session.id().catch(() => '')
      $.clock.after(1, () => suggestNext($, e.answer, e.turnId, seq, wasHandedOver, session).catch(() => {}))
    }
    return result
  })

  // while the card is up its first row is also the box's dim suggestion: the engine's own guess after the turn gives way
  on('prompt.suggest', async ($, e, next) => {
    const shown = await read($, nextSteps)
    const first = shown?.items[0]?.text
    // only the engine's own guess gives way; another plugin's deliberate suggestion and ours stay
    if (!first || !tuned().flags.nextGhost || e.origin.kind !== 'suggestion') return next(e)
    return next({ ...e, text: first })
  })
}
