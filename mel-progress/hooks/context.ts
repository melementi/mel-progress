import type { AgentInfo } from 'claude-code'

import { formatTokens } from './rows'

// What the context bar and its pane say, apart from how they are drawn: no engine import, so a plugin test can read it.

export type CtxLevel = 'normal' | 'amber' | 'red'
// `window` is the model's whole context, `limit` the auto-compact window the session is measured against (never larger)
export type CtxReading = { tokens?: number; window?: number; percent?: number; limit?: number }
export type CtxAgentRow = { id: string; name: string; tokens: string; share: string; level: CtxLevel; model?: string }

// normal under 70 %, amber 70-89, red from 90
export function ctxLevel(percent: number): CtxLevel {
  return percent >= 90 ? 'red' : percent >= 70 ? 'amber' : 'normal'
}

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
const clampPct = (p: number) => Math.max(0, Math.min(100, Math.round(p)))

// what full means: the auto-compact window where it is known, else the model's; 0 when neither is
export function ctxMax(r: CtxReading): number {
  const window = isNum(r.window) ? r.window : 0
  const limit = isNum(r.limit) ? r.limit : 0
  return limit > 0 && window > 0 ? Math.min(limit, window) : limit || window
}

// the tokens in use, and their share of ctxMax with its level
export function ctxFigure(r: CtxReading): { hasBar: boolean; fill: number; text: string; level: CtxLevel } {
  const max = ctxMax(r)
  const text = isNum(r.tokens) ? formatTokens(r.tokens) : ''
  if (max === 0) return { hasBar: false, fill: 0, text, level: 'normal' }
  if (!isNum(r.tokens)) return { hasBar: true, fill: 0, text, level: 'normal' }
  // the engine's own percent is of the model's window, so it only serves when that is the measure
  const fill = clampPct(max === r.window && isNum(r.percent) ? r.percent : (r.tokens / max) * 100)
  return { hasBar: true, fill, text, level: ctxLevel(fill) }
}

export function ctxAgentRows(list: readonly AgentInfo[]): CtxAgentRow[] {
  return list
    .filter((a) => a.status === 'running' || a.status === 'waiting' || a.status === 'idle')
    .map((a) => {
      const w = a.contextWindowSize
      const hasTokens = isNum(a.tokenCount)
      const pct = isNum(w) && w > 0 && hasTokens ? clampPct((a.tokenCount / w) * 100) : undefined
      return {
        id: a.id,
        name: a.name ?? a.description ?? a.type,
        tokens: hasTokens ? formatTokens(a.tokenCount) : '—',
        share: pct === undefined ? '' : `${pct}%`,
        level: pct === undefined ? 'normal' : ctxLevel(pct),
        ...(a.model ? { model: a.model } : {}),
      }
    })
}

export function ctxMainLine(r: CtxReading): string {
  if (!isNum(r.tokens)) return '—'
  const f = ctxFigure(r)
  if (!f.hasBar) return f.text
  return `${f.text} / ${formatTokens(ctxMax(r))} (${f.fill}%)`
}

// the desktop footer's one chip: the tokens in use against what full means. A Button's label has no colour of its own, so
// a mark says how full it is: none, ▲ from 70 %, ⚠ from 90 %; '' while the tokens are unknown
const CTX_MARK: Record<CtxLevel, string> = { normal: '', amber: '▲ ', red: '⚠\uFE0E ' }
export function ctxChip(r: CtxReading): string {
  const f = ctxFigure(r)
  if (f.text === '') return ''
  return f.hasBar ? `${CTX_MARK[f.level]}${f.text} / ${formatTokens(ctxMax(r))}` : f.text
}
