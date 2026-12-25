// The mod was named mel-progress until 4.0, and the engine keeps a plugin's store in a file under its name. An installed
// copy whose own store is empty takes over what the old one held: choices, notes, the times learnt, saved bars.
import type { EngineInterface } from 'claude-code'

const OLD = 'mel-progress'

// <config folder>/plugins/cache/<marketplace>/<plugin>/<version> -> where the stores are, and the marketplace
export function storePlace(root: string): { folder: string; market: string } | null {
  const m = /^(.*[\\/]plugins)[\\/]cache[\\/]([^\\/]+)[\\/][^\\/]+/.exec(root)
  return m ? { folder: `${m[1]}/store`, market: m[2] ?? '' } : null
}

export function heldIn(text: string): [string, unknown][] {
  try {
    const all: unknown = JSON.parse(text)
    return all !== null && typeof all === 'object' && !Array.isArray(all) ? Object.entries(all).filter(([, v]) => v !== undefined && v !== null) : []
  } catch {
    return []
  }
}

// true when something was taken over. The old file stays as it is
export async function moveIn($: EngineInterface): Promise<boolean> {
  const place = storePlace($.plugin.root)
  if (!place || (await $.store.keys()).length > 0) return false
  const name = (await $.fs.list(place.folder)).filter(f => f.kind === 'file').map(f => f.name)
    .find(n => n.startsWith(`${OLD}_${place.market}-`) && n.endsWith('.json'))
  if (!name) return false
  const held = heldIn(await $.fs.read(`${place.folder}/${name}`))
  for (const [key, value] of held) await $.store.set(key, value as never)
  return held.length > 0
}
