// The backdrops that answer the pointer: a shader of theme-examples (scenes/live, files copied unchanged) over its still
// picture. The desktop plays it and feeds it the pointer itself; under Reduce Motion, or where no shader plays, the still
// shows alone. The engine finds a shader by reading this source, so each path is written out in an element named Shader.
import type { ElementConstructor, RenderElement, ShaderProps } from 'claude-code'

export function overShader(Shader: ElementConstructor<ShaderProps> | undefined, live: string | null, still: RenderElement): RenderElement {
  if (Shader === undefined) return still
  switch (live) {
    case 'duck-pond':
      return <Shader module="./scenes/live/duck-pond.ts">{still}</Shader>
    case 'falling-sand':
      return <Shader module="./scenes/live/falling-sand.ts">{still}</Shader>
    case 'field-lines':
      return <Shader module="./scenes/live/field-lines.ts">{still}</Shader>
    case 'garden-beetles':
      return <Shader module="./scenes/live/garden-beetles.ts">{still}</Shader>
    case 'koi-pond':
      return <Shader module="./scenes/live/koi-pond.ts">{still}</Shader>
    case 'ripple-tank':
      return <Shader module="./scenes/live/ripple-tank.ts">{still}</Shader>
    case 'sea-sparkle':
      return <Shader module="./scenes/live/sea-sparkle.ts">{still}</Shader>
    case 'semicolony':
      return <Shader module="./scenes/live/semicolony.ts">{still}</Shader>
    case 'star-chart':
      return <Shader module="./scenes/live/star-chart.ts">{still}</Shader>
    default:
      return still
  }
}
