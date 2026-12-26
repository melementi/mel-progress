import type { ThemeBackdropGlass } from 'claude-code'

import type { BackdropName } from '../types'
import { blueprintSvg } from './scenes/blueprint'
import { brailleStarsSvg } from './scenes/braille-stars'
import { auroraSvg, deepWaterSvg, emberSvg } from './scenes/classic'
import { cozyDeskSvg } from './scenes/cozy-desk'
import { departureBoardSvg } from './scenes/departure-board'
import { ditherDunesNightSvg, ditherDunesSvg } from './scenes/dither-dunes'
import { halftoneDawnSvg, halftoneDuskSvg } from './scenes/halftone-dawn'
import { honuLagoonSvg } from './scenes/honu-lagoon'
import { koiMosaicSvg } from './scenes/koi-mosaic'
import { nightReefSvg } from './scenes/night-reef'
import { paperGardenKraftSvg, paperGardenSvg } from './scenes/paper-garden'
import { plotterTideNightSvg, plotterTideSvg } from './scenes/plotter-tide'
import { snowPinesSvg } from './scenes/snow-pines'
import { duckPondSvg } from './scenes/still/duck-pond'
import { fallingSandSvg } from './scenes/still/falling-sand'
import { fieldLinesSvg } from './scenes/still/field-lines'
import { gardenBeetlesSvg } from './scenes/still/garden-beetles'
import { koiPondSvg } from './scenes/still/koi-pond'
import { rippleTankSvg } from './scenes/still/ripple-tank'
import { seaSparkleSvg } from './scenes/still/sea-sparkle'
import { semicolonySvg } from './scenes/still/semicolony'
import { starChartSvg } from './scenes/still/star-chart'
import { teletextCloudsSvg } from './scenes/teletext-clouds'
import { vectorRangeSvg } from './scenes/vector-range'

// Pictures behind the desktop app's window. Cozy Desk is our own pixel art (art/cozy-desk.py draws it). The others
// are the scenes of Anthropic's theme-examples plugin 0.6.0 (Apache 2.0, scenes/LICENSE), files copied unchanged, with
// the glass that plugin gives each. They stand still unless the person turns motion on: `still` takes the animation out of
// a drawing, and the scenes that answer the pointer are shaders (moving.tsx) over still pictures of them (scenes/still).

// window: whether the picture is made for a dark or a light window; the app's own text follows it
export type Backdrop = { title: string; about: string; window: 'dark' | 'light'; glass: ThemeBackdropGlass; scene: () => string }

const PICTURES: Record<string, Backdrop> = {
  cozy: { title: 'Cozy Desk', about: 'A lamplit room on a snowy night, a little Claude Code at the desk', window: 'dark', glass: { blur: 18, tint: '#231a22', opacity: 0.5 }, scene: cozyDeskSvg },
  'halftone-dusk': { title: 'Halftone Dusk', about: 'An ember sun in dots on night blue', window: 'dark', glass: { blur: 14, tint: '#1f2336', opacity: 0.5 }, scene: halftoneDuskSvg },
  'plotter-tide-night': { title: 'Plotter Tide, Night', about: 'Tide lines in pale ink on night paper', window: 'dark', glass: { blur: 0, tint: '#141a27', opacity: 0.32 }, scene: plotterTideNightSvg },
  'dither-dunes-night': { title: 'Dither Dunes Night', about: 'Dotted dunes after dark, an ember sun', window: 'dark', glass: { blur: 18, tint: '#1c1712', opacity: 0.4 }, scene: ditherDunesNightSvg },
  'paper-garden-kraft': { title: 'Paper Garden, Kraft', about: 'Cut-paper leaves on dark kraft, one coral bloom', window: 'dark', glass: { blur: 16, tint: '#35312a', opacity: 0.5 }, scene: paperGardenKraftSvg },
  'night-reef': { title: 'Night Reef', about: 'A glowing turtle and ray in a dark lagoon', window: 'dark', glass: { blur: 14, tint: '#0a1430', opacity: 0.4 }, scene: nightReefSvg },
  'snow-pines': { title: 'Snow Pines', about: 'A snowy pixel pine forest at dusk', window: 'dark', glass: { blur: 16, tint: '#14143a', opacity: 0.5 }, scene: snowPinesSvg },
  'braille-stars': { title: 'Braille Stars', about: 'A night sky and milky way in braille dots', window: 'dark', glass: { blur: 20, tint: '#0a1430', opacity: 0.3 }, scene: brailleStarsSvg },
  'teletext-clouds': { title: 'Block Clouds', about: 'Blocky blue night clouds and a yellow moon', window: 'dark', glass: { blur: 12, tint: '#0d173f', opacity: 0.34 }, scene: teletextCloudsSvg },
  'vector-range': { title: 'Vector Range', about: 'Green line-drawn mountains on black', window: 'dark', glass: { blur: 22, tint: '#0e2f27', opacity: 0.42 }, scene: vectorRangeSvg },
  'departure-board': { title: 'Departure Board', about: 'An amber LED board at the right edge', window: 'dark', glass: { blur: 14, tint: '#1a120b', opacity: 0.34 }, scene: departureBoardSvg },
  'blueprint': { title: 'Blueprint', about: 'A plotted orbit on a blueprint sheet', window: 'dark', glass: { blur: 14, tint: '#0c2444', opacity: 0.42 }, scene: blueprintSvg },
  'deep-water': { title: 'Deep Water', about: 'Light falling through deep blue water', window: 'dark', glass: { blur: 14, tint: '#062c3a', opacity: 0.34 }, scene: deepWaterSvg },
  'aurora': { title: 'Aurora', about: 'Northern lights over a dark ridge', window: 'dark', glass: { blur: 18, tint: '#14123a', opacity: 0.3 }, scene: auroraSvg },
  'ember': { title: 'Ember', about: 'A warm glow in the corners', window: 'dark', glass: { blur: 12, tint: '#2a0d12', opacity: 0.3 }, scene: emberSvg },
  'duck-pond-night': { title: 'Duck Pond, Night', about: 'Rubber ducks on a pixel pond', window: 'dark', glass: { blur: 16, tint: '#0f2433', opacity: 0.6 }, scene: duckPondSvg },
  'falling-sand-night': { title: 'Falling Sand, Night', about: 'Pixel sand on stone shelves', window: 'dark', glass: { blur: 16, tint: '#1c1424', opacity: 0.6 }, scene: fallingSandSvg },
  'field-lines-night': { title: 'Field Lines, Night', about: 'A magnetic field in short dashes', window: 'dark', glass: { blur: 16, tint: '#22282b', opacity: 0.6 }, scene: fieldLinesSvg },
  'garden-beetles-night': { title: 'Garden Beetles, Night', about: 'Pixel beetles on a garden path', window: 'dark', glass: { blur: 16, tint: '#27393a', opacity: 0.6 }, scene: gardenBeetlesSvg },
  'koi-pond-night': { title: 'Koi Pond, Night', about: 'Koi among lily pads, from above', window: 'dark', glass: { blur: 16, tint: '#0e1824', opacity: 0.6 }, scene: koiPondSvg },
  'ripple-tank-night': { title: 'Ripple Tank, Night', about: 'Water striders on a printed pond', window: 'dark', glass: { blur: 16, tint: '#112e34', opacity: 0.6 }, scene: rippleTankSvg },
  'sea-sparkle-night': { title: 'Sea Sparkle, Night', about: 'A ray and plankton in a three-ink sea', window: 'dark', glass: { blur: 16, tint: '#090e1c', opacity: 0.6 }, scene: seaSparkleSvg },
  'semicolony-night': { title: 'Semicolony, Night', about: 'Code punctuation as small creatures', window: 'dark', glass: { blur: 16, tint: '#13161c', opacity: 0.6 }, scene: semicolonySvg },
  'star-chart-night': { title: 'Star Chart, Night', about: 'An engraved map of the stars', window: 'dark', glass: { blur: 16, tint: '#101b30', opacity: 0.6 }, scene: starChartSvg },
  'honu-lagoon': { title: 'Honu Lagoon', about: 'A tile turtle by a sand island in a bright lagoon', window: 'light', glass: { blur: 7, tint: '#e6fbff', opacity: 0.42 }, scene: honuLagoonSvg },
  'koi-mosaic': { title: 'Koi Mosaic', about: 'A tiled koi pond from above', window: 'light', glass: { blur: 12, tint: '#eef8f1', opacity: 0.36 }, scene: koiMosaicSvg },
  'halftone-dawn': { title: 'Halftone Dawn', about: 'A sunrise in two inks and dots', window: 'light', glass: { blur: 14, tint: '#f6ead9', opacity: 0.55 }, scene: halftoneDawnSvg },
  'plotter-tide': { title: 'Plotter Tide', about: 'Tide lines in fine pen on warm paper', window: 'light', glass: { blur: 0, tint: '#f4efe4', opacity: 0.32 }, scene: plotterTideSvg },
  'dither-dunes': { title: 'Dither Dunes', about: 'Dotted dunes on sand paper, a terracotta sun', window: 'light', glass: { blur: 18, tint: '#f1e8d6', opacity: 0.34 }, scene: ditherDunesSvg },
  'paper-garden': { title: 'Paper Garden', about: 'Cut-paper leaves on warm white, one coral bloom', window: 'light', glass: { blur: 16, tint: '#fbf6ec', opacity: 0.5 }, scene: paperGardenSvg },
  'duck-pond': { title: 'Duck Pond', about: 'Rubber ducks on a pixel pond', window: 'light', glass: { blur: 16, tint: '#e8ecd9', opacity: 0.6 }, scene: duckPondSvg },
  'falling-sand': { title: 'Falling Sand', about: 'Pixel sand on stone shelves', window: 'light', glass: { blur: 16, tint: '#f5ebd6', opacity: 0.6 }, scene: fallingSandSvg },
  'field-lines': { title: 'Field Lines', about: 'A magnetic field in short dashes', window: 'light', glass: { blur: 16, tint: '#f3f1e7', opacity: 0.6 }, scene: fieldLinesSvg },
  'garden-beetles': { title: 'Garden Beetles', about: 'Pixel beetles on a garden path', window: 'light', glass: { blur: 16, tint: '#ece5d3', opacity: 0.6 }, scene: gardenBeetlesSvg },
  'koi-pond': { title: 'Koi Pond', about: 'Koi among lily pads, from above', window: 'light', glass: { blur: 16, tint: '#d7e4e0', opacity: 0.6 }, scene: koiPondSvg },
  'ripple-tank': { title: 'Ripple Tank', about: 'Water striders on a printed pond', window: 'light', glass: { blur: 16, tint: '#d6e7e0', opacity: 0.6 }, scene: rippleTankSvg },
  'sea-sparkle': { title: 'Sea Sparkle', about: 'A ray and plankton in a three-ink sea', window: 'light', glass: { blur: 16, tint: '#ecf0ee', opacity: 0.6 }, scene: seaSparkleSvg },
  'semicolony': { title: 'Semicolony', about: 'Code punctuation as small creatures', window: 'light', glass: { blur: 16, tint: '#f1ece0', opacity: 0.6 }, scene: semicolonySvg },
  'star-chart': { title: 'Star Chart', about: 'An engraved map of the stars', window: 'light', glass: { blur: 16, tint: '#ece2ca', opacity: 0.6 }, scene: starChartSvg },
}

export const BACKDROP_NAMES: readonly BackdropName[] = Object.keys(PICTURES)
export const DEFAULT_BACKDROP: BackdropName = 'off'
// null for `off`, and for a name no picture has
export const backdropNamed = (name: BackdropName): Backdrop | null => (Object.hasOwn(PICTURES, name) ? (PICTURES[name] ?? null) : null)
export const backdropTitle = (name: BackdropName) => backdropNamed(name)?.title ?? 'Off'

// the names of 2.4 and 2.5, which a store may hold
const OLD: Record<string, BackdropName> = { dunes: 'dither-dunes-night', 'night-dunes': 'dither-dunes-night', pines: 'snow-pines', range: 'vector-range', halftone: 'halftone-dusk', reef: 'night-reef', day: 'dither-dunes' }

export function asBackdrop(value: unknown): BackdropName {
  if (typeof value !== 'string') return DEFAULT_BACKDROP
  const name = Object.hasOwn(OLD, value) ? (OLD[value] ?? DEFAULT_BACKDROP) : value
  return name === 'off' || backdropNamed(name) ? name : DEFAULT_BACKDROP
}

// The drawing with every keyframe block and animation declaration gone: each part rests where its plain markup puts it
export function still(svg: string): string {
  return svg
    .replace(/@keyframes\s+[\w-]+\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
    .replace(/(?<=[;{"\s])(?:animation|transition)(?:-[a-z-]+)?\s*:[^;}"]*;?/g, '')
}

// what a picture does once motion is on. A scene that answers the pointer is one shader for its dark and its light entry
const LIVE = new Set(['duck-pond', 'falling-sand', 'field-lines', 'garden-beetles', 'koi-pond', 'ripple-tank', 'sea-sparkle', 'semicolony', 'star-chart'])
export const liveScene = (name: BackdropName): string | null => {
  const base = name.replace(/-night$/, '')
  return LIVE.has(base) ? base : null
}
export type Motion = 'interactive' | 'animated' | 'still'
export const motionOf = (name: BackdropName): Motion => (liveScene(name) ? 'interactive' : name === 'cozy' ? 'still' : 'animated')

const built = new Map<string, string>()

export function backdropSvg(name: BackdropName, isMoving = false): string {
  const key = `${name} ${isMoving}`
  let svg = built.get(key)
  if (svg === undefined) {
    const drawing = backdropNamed(name)?.scene() ?? ''
    built.set(key, (svg = isMoving ? drawing : still(drawing)))
  }
  return svg
}
