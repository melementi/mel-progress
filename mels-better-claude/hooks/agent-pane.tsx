import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { agentMeta, readDetails } from './agents'
import { MODEL_WORD, familyOf, modelName } from './models'
import { elapsed, formatTokens, toolWord } from './rows'
import type { AgentDetail, AgentRun, Plan, PlanStep } from '../types'

// The side pane of one agent, the /mel-agents and /mel-agent commands, and the order both number the agents in. The rows of
// register.tsx press into openAgentPane; the pane follows the agent's detail record, so it stays live while the agent
// works and keeps its last data after the agent ends or its strip folds away.

export const AGENT_PANE = 'mels-better-claude-agent'
export const NO_DETAIL = 'No local detail for this agent.'
const TASK_CHARS = 300
// the timeline shows its latest calls: what is happening now is at the bottom, older ones are counted
export const TIMELINE_SHOWN = 12

// the agent the pane shows; a press on another row retargets it
export const paneAgent = atom({ plugin: 'mels-better-claude', key: 'paneAgent' } as const, null as string | null)

export type Listed = { id: string; name: string; status: string; run?: AgentRun; detail?: AgentDetail }

const STATUS_WORD: Record<AgentDetail['status'], string> = { running: 'running', idle: 'idle', waiting: 'waiting for a message', done: 'done', failed: 'failed' }
const RUN_WORD: Record<AgentRun['state'], string> = { running: 'running', waiting: 'waiting', done: 'done', error: 'failed' }

// every strip's agent in numbering order, once each: the newest bar first, each bar's strips in their own order
function orderedRuns(bars: readonly Plan[]): AgentRun[] {
  const seen = new Set<string>()
  const out: AgentRun[] = []
  for (const p of [...bars].reverse()) {
    for (const run of p.agents ?? []) {
      if (seen.has(run.id)) continue
      seen.add(run.id)
      out.push(run)
    }
  }
  return out
}

// the number each strip's agent carries, 1 up: the n of /mel-agent n
export function agentNumbers(bars: readonly Plan[]): Map<string, number> {
  return new Map(orderedRuns(bars).map((run, i) => [run.id, i + 1]))
}

// every agent there is a trace of, numbered by this order: the newest bar's strips first, each bar's in its own order
// (the numbers every row carries, on every surface), then the agents whose strip went with an older batch, the latest
// heard of first
export async function listAgents($: EngineInterface, bars: readonly Plan[]): Promise<Listed[]> {
  const rec = await readDetails($)
  const out: Listed[] = []
  const seen = new Set<string>()
  for (const run of orderedRuns(bars)) {
    seen.add(run.id)
    const d = rec[run.id]
    out.push({ id: run.id, name: d?.name || run.title, status: d ? STATUS_WORD[d.status] : RUN_WORD[run.state], run, ...(d ? { detail: d } : {}) })
  }
  const rest = Object.values(rec)
    .filter(d => !seen.has(d.id))
    .sort((a, b) => b.touchedAt - a.touchedAt)
  for (const d of rest) out.push({ id: d.id, name: d.name, status: STATUS_WORD[d.status], detail: d })
  return out
}

// sets the agent the pane shows and opens it (a pane already open is retargeted and retitled); the title is the name the
// record kept, which a folded agent still has
export async function openAgentPane($: EngineInterface, agentId: string) {
  const d = (await readDetails($))[agentId]
  await update($, paneAgent, () => agentId)
  return $.ui.open({ id: AGENT_PANE, title: d?.name || agentId, rows: 14 })
}

// "1. Name — status" a line, for /mel-agents
export async function agentsText($: EngineInterface, bars: readonly Plan[]): Promise<string> {
  const list = await listAgents($, bars)
  if (list.length === 0) return 'No agents yet.'
  return list.map((a, i) => `${i + 1}. ${a.name} — ${a.status}`).join('\n')
}

// /mel-agent <n>: opens the pane of the n-th agent of /mel-agents
export async function agentCommand($: EngineInterface, bars: readonly Plan[], args: string): Promise<string> {
  const list = await listAgents($, bars)
  const n = Number.parseInt(args.trim(), 10)
  if (!Number.isInteger(n) || String(n) !== args.trim()) return list.length === 0 ? 'No agents yet. Usage: /mel-agent <n>' : 'Usage: /mel-agent <n> (the number /mel-agents shows)'
  const target = list[n - 1]
  if (!target) return list.length === 0 ? `No agent ${n}: there are no agents yet.` : `No agent ${n}: /mel-agents lists ${list.length}.`
  const opened = await openAgentPane($, target.id).catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
  if (typeof opened === 'string') return `The pane did not open: ${opened}`
  return opened.isPlaced ? `Opened ${target.name}.` : `${target.name} waits for room: ${opened.reason}`
}

const TASK_MARK: Record<PlanStep['status'], string> = { pending: '○', active: '●', done: '✓', error: '✗', skipped: '–' }
const mark = (l: AgentDetail['log'][number]) => (l.endedAt === null ? '●' : l.isError ? '✗' : '✓')

// the pane's body: one Text per fact, so it reads the same wherever it is drawn
export async function renderAgentPane($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0], bars: readonly Plan[], shade: 'light' | 'dark' = 'dark') {
  const id = await read($, paneAgent)
  const { Box, Text } = $.ui.resolve(e)
  const now = await $.clock.now()
  if (id === null) return <Text dimColor>Press an agent row, or use /mel-agent n.</Text>
  const rec = await readDetails($)
  const d = rec[id]
  const run = bars.flatMap(p => p.agents ?? []).find(a => a.id === id)
  const name = d?.name || run?.title || id
  // a remote agent, or one nothing was recorded of, has no local detail (one whose loop was heard has, whatever it was first)
  if (!d || (d.kind === 'remote' && d.log.length === 0 && !d.answer)) {
    return (
      <Box flexDirection="column">
        <Text bold>{name}</Text>
        <Text dimColor>{NO_DETAIL}</Text>
      </Box>
    )
  }
  const live = d.status === 'running' || d.status === 'waiting'
  // the strip may be gone (a later batch cleared it): the first call and the last word of the record stand in
  const began = run?.startedAt ?? d.startedAt ?? d.log[0]?.startedAt
  const took = began === undefined ? '' : elapsed((run?.endedAt ?? (live ? now : d.touchedAt)) - began)
  const model = run?.model ?? agentMeta(id).model
  const family = familyOf(model)
  const spec = [model ? modelName(model) : '', run?.effort ?? agentMeta(id).effort].filter(Boolean).join(' · ')
  const tokens = `${formatTokens(d.tokens)} tokens${d.cacheTokens > 0 ? ` (cache ${formatTokens(d.cacheTokens)})` : ''}`
  // once it has answered, the answer is what the person came for: it comes before the timeline
  const isOver = d.status === 'done' || d.status === 'idle' || d.status === 'failed'
  const answer = (
    <Box flexDirection="column" marginTop={1}>
      <Text bold>Answer</Text>
      <Text>{d.answer}</Text>
    </Box>
  )
  const steps = d.list?.stages.flatMap(st => st.steps) ?? []
  const facts = [d.kind, d.team ? `team ${d.team}` : ''].filter(Boolean).join(' · ')
  const stats = [STATUS_WORD[d.status], `${d.steps} ${d.steps === 1 ? 'step' : 'steps'}`, took, tokens].filter(Boolean).join(' · ')
  return (
    <Box flexDirection="column">
      <Text bold>{name}</Text>
      <Text>
        <Text dimColor>{spec ? `${facts} · ` : facts}</Text>
        {spec ? <Text color={family ? MODEL_WORD[shade][family] : undefined}>{spec}</Text> : null}
      </Text>
      <Text>{stats}</Text>
      {d.task ? <Text>{`Task: ${d.task.slice(0, TASK_CHARS)}`}</Text> : null}
      {d.label ? <Text dimColor>{`Now: ${d.label}`}</Text> : null}
      {isOver && d.answer ? answer : null}
      {steps.length > 0 ? (
        <Box flexDirection="column" marginTop={1}>
          <Text bold>{`Tasks · ${steps.filter(st => st.status === 'done' || st.status === 'skipped').length}/${steps.length}`}</Text>
          {steps.map((st, i) => (
            <Text key={`task-${i}`} wrap="truncate" dimColor={st.status === 'done' || st.status === 'skipped' || st.status === 'pending'}>
              {`${TASK_MARK[st.status]} ${st.title}`}
            </Text>
          ))}
        </Box>
      ) : null}
      {d.log.length > 0 ? (
        <Box flexDirection="column" marginTop={1}>
          <Text bold>Timeline</Text>
          {d.steps > TIMELINE_SHOWN ? <Text dimColor>{`… ${d.steps - TIMELINE_SHOWN} earlier`}</Text> : null}
          {d.log.slice(-TIMELINE_SHOWN).map((l, i) => (
            <Text key={`log-${d.log.length - Math.min(TIMELINE_SHOWN, d.log.length) + i}`} wrap="truncate" dimColor={l.endedAt !== null && !l.isError}>
              {`${mark(l)} ${toolWord(l.tool)}${l.endedAt === null ? '' : ` · ${elapsed(l.endedAt - l.startedAt)}`}`}
            </Text>
          ))}
        </Box>
      ) : null}
      {d.kind === 'teammate' && d.messages.length > 0 ? (
        <Box flexDirection="column" marginTop={1}>
          <Text bold>Messages</Text>
          {d.messages.map((m, i) => (
            <Text key={`msg-${i}`}>{`${m.from === 'main' ? '→' : '←'} ${m.text}`}</Text>
          ))}
        </Box>
      ) : null}
    </Box>
  )
}
