import type { EngineInterface } from 'claude-code'

import { clean } from './agents'
import { ctxMainLine } from './context'
import { MODEL_WORD, familyOf, modelName } from './models'
import type { CtxAgentRow, CtxReading } from './context'

// The Context pane: the session's tokens against its auto-compact window, then each live agent's tokens and share. The reading and the rows come
// from the caller (the atoms the 1 s tick keeps).
export async function renderContextPane($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0], reading: CtxReading | null, rows: readonly CtxAgentRow[], shade: 'light' | 'dark' = 'dark') {
  const { Box, Text } = $.ui.resolve(e)
  return (
    <Box flexDirection="column">
      <Text bold>Session</Text>
      <Text>{ctxMainLine(reading ?? {})}</Text>
      <Box flexDirection="column" marginTop={1}>
        <Text bold>Agents · context in use</Text>
        {rows.length === 0 ? (
          <Text dimColor>No agents running</Text>
        ) : (
          rows.map((r) => {
            const family = familyOf(r.model)
            return (
              <Text key={r.id} wrap="truncate">
                {r.model && family ? <Text color={MODEL_WORD[shade][family]}>{`● ${modelName(r.model)} · `}</Text> : null}
                <Text color={r.level === 'red' ? 'red' : r.level === 'amber' ? 'yellow' : undefined}>
                  {`${clean(r.name)} · ${r.tokens}${r.share ? ` · ${r.share}` : ''}`}
                </Text>
              </Text>
            )
          })
        )}
      </Box>
    </Box>
  )
}
