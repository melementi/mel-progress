// draws the band for a browser, as the desktop and the terminal lay it out: node -r ./b64-polyfill.cjs look.mjs writes look.html
import fs from 'node:fs'
import { boot } from './engine.mjs'
const SAID = {
  job: { title: 'Progress bars rework', now: 'Drawing the lanes and testing both screens' },
  steps: { 'Read the mod': 'Read code', 'Write the parser': 'Parser', 'Build the new bars': 'Build bars', 'Test both screens': 'Test', 'Review the code': 'Review', 'Deploy it': 'Deploy', 'Update the docs': 'Docs' },
  agents: { 'fix: parser': ['Parser fixes', 95], 'fix: settings page': ['Settings page fixes', 160], 'fix: page wiring': ['Page wiring', 40], 'review: parser again': ['Second look at the parser', 210] },
}
globalThis.SCOUT = req => {
  const b = JSON.parse(req.prompt.slice(req.prompt.indexOf('{')))
  return JSON.stringify({ ...SAID.job, steps: (b.steps ?? []).filter(s => !s.done).map(s => [s.n, SAID.steps[s.step] ?? s.step, 90 + 40 * s.n]), agents: (b.agents ?? []).map(a => [a.n, ...(SAID.agents[a.task] ?? [a.task, 60])]) })
}
const settle = () => new Promise(r => setTimeout(r, 5))
const wait = async (E, s) => { for (let i = 0; i < s; i++) { E.tick(1000); await E.everyTick(); if (i % 5 === 0) await settle() } }
const items = (n, names) => names.map((content, i) => ({ content, status: i < n ? 'completed' : i === n ? 'in_progress' : 'pending' }))
const NAMES = Object.keys(SAID.steps)

async function busy() {
  const E = await boot('./register.mjs')
  await E.sessionStart(); await E.turnStart()
  await E.updatePlan({ scope: 'first_task', intro: 'I will rework the progress bars and deploy them.', items: items(0, NAMES) })
  await wait(E, 60); await E.updatePlan({ advance: true }); await wait(E, 110); await E.updatePlan({ advance: true })
  await E.spawn('a1', 'fix: parser', undefined, 'claude-opus-5-6')
  await wait(E, 40)
  await E.spawn('a2', 'fix: settings page', undefined, 'claude-opus-5-6'); await E.spawn('a3', 'fix: page wiring', undefined, 'claude-sonnet-5-6'); await E.spawn('a4', 'review: parser again', undefined, 'claude-haiku-5-5')
  for (const a of ['a1', 'a2', 'a3', 'a4']) for (const t of ['Read', 'Bash', 'Edit']) await E.agentTool(a, t)
  await wait(E, 70); await E.turnComplete('a1'); await wait(E, 2)
  return E
}
async function batch() {
  const E = await boot('./register.mjs')
  await E.sessionStart(); await E.turnStart()
  for (const [i, d] of Object.keys(SAID.agents).entries()) await E.spawn(`b${i}`, d, undefined, ['claude-opus-5-6', 'claude-sonnet-5-6'][i % 2])
  await wait(E, 45); await E.turnComplete('b0', 'error'); await wait(E, 3)
  return E
}
async function ended() {
  const E = await boot('./register.mjs')
  await E.sessionStart(); await E.turnStart()
  await E.updatePlan({ intro: 'Tidy the notes', items: items(1, ['Read', 'Write', 'Tell']) }); await wait(E, 95)
  await E.updatePlan({ items: items(3, ['Read', 'Write', 'Tell']) })
  return E
}
async function asking() {
  const E = await boot('./register.mjs')
  await E.sessionStart(); await E.turnStart()
  await E.updatePlan({ intro: 'Pick a design', items: items(1, NAMES.slice(0, 4)) }); await wait(E, 50)
  await E.stop('Which one?')
  return E
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
const px = v => (typeof v === 'number' ? `${v * 8}px` : v)
function dom(n) {
  if (n === null || n === undefined || n === false) return ''
  if (Array.isArray(n)) return n.map(dom).join('')
  if (typeof n !== 'object') return esc(n)
  const p = n.props, kids = () => dom(n.children)
  if (n.type === 'Svg') return `<img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(p.source)}" width="${p.width}" height="${p.height}" style="display:block">`
  if (n.type === 'Text') return `<span style="${p.color ? `color:${p.color};` : ''}${p.dimColor ? 'opacity:.6;' : ''}white-space:pre;overflow:hidden;text-overflow:ellipsis;min-width:0">${kids()}</span>`
  if (n.type === 'Button') return `<button style="all:unset;font:inherit;padding:0 6px;opacity:.6;white-space:pre;overflow:hidden;text-overflow:ellipsis;max-width:100%;box-sizing:border-box">${esc(p.label)}</button>`
  if (p.display === 'none') return ''
  const abs = p.position === 'absolute' ? `position:absolute;${['top', 'left', 'right', 'bottom'].map(k => (p[k] === undefined ? '' : `${k}:0;`)).join('')}` : 'position:relative;'
  return `<div style="display:flex;min-width:0;${abs}flex-direction:${p.flexDirection ?? 'row'};gap:${px(p.gap ?? 0)};${p.flexGrow ? 'flex-grow:1;' : ''}${p.flexShrink === 0 ? 'flex-shrink:0;' : ''}${p.width ? `width:${px(p.width)};` : ''}align-items:${p.alignItems ?? 'stretch'};justify-content:${p.justifyContent ?? 'flex-start'}">${kids()}</div>`
}
const css = c => (c === 0x01000000 ? 'inherit' : `#${c.toString(16).padStart(6, '0')}`)
function term(n) {
  if (n === null || n === undefined || n === false) return ''
  if (Array.isArray(n)) return n.map(term).join('')
  if (typeof n !== 'object') return esc(n)
  const p = n.props
  if (n.type === 'Raster') {
    const w = new Uint32Array(Uint8Array.from(Buffer.from(p.cells, 'base64')).buffer)
    let out = ''
    for (let i = 0; i < w.length; i += 3) out += `<i style="color:${css(w[i + 1])};background:${w[i + 2] === 0x01000000 ? 'none' : css(w[i + 2])}">${esc(String.fromCodePoint(w[i]))}</i>`
    return `<span class="r">${out}</span>`
  }
  if (n.type === 'Button') return `<span style="opacity:.6">${esc(p.label)}</span>`
  if (n.type === 'Text') return `<span style="${p.color ? `color:${p.color};` : ''}${p.dimColor ? 'opacity:.6;' : ''}overflow:hidden;white-space:pre">${term(n.children)}</span>`
  return `<div style="display:flex;flex-shrink:${p.flexShrink ?? 1};flex-direction:${p.flexDirection ?? 'row'};gap:${p.flexDirection === 'column' ? `${p.gap ?? 0}lh` : `${p.gap ?? 0}ch`};${p.width ? `width:${p.width}ch;` : ''}${p.marginLeft ? `margin-left:${p.marginLeft}ch;` : ''}">${term(n.children)}</div>`
}
let html = ''
const IS_LIGHT = process.env.LIGHT === '1'
if (IS_LIGHT) globalThis.THEME = 'light'
for (const [name, make] of Object.entries({ busy, batch, ended, asking })) {
  const E = await make()
  for (const cols of name === 'busy' ? [84, 130, 50] : [84]) html += `<h4>${name}, desktop ${cols * 8} px</h4><div class="d" style="width:${cols * 8}px">${dom(await E.tree('desktop', cols))}</div>`
  for (const cols of name === 'busy' ? [120, 80, 50] : [100]) html += `<h4>${name}, terminal ${cols}</h4><div class="t" style="width:${cols}ch">${term(await E.tree('terminal', cols))}</div>`
}
fs.writeFileSync('look.html', `<!doctype html><html style="color-scheme:${IS_LIGHT ? 'light' : 'dark'}"><head><meta charset="utf-8"><style>body{background:${IS_LIGHT ? '#fff' : '#1f1e1d'};color:${IS_LIGHT ? '#222' : '#eee'};padding:10px}h4{font:11px sans-serif;opacity:.5;margin:14px 0 4px}.d{font:13px 'Segoe UI',system-ui,sans-serif;outline:1px dashed #8883}.t{font:14px/1.25 'DejaVu Sans Mono',monospace;outline:1px dashed #8883}.t i{font-style:normal}.r{white-space:pre;display:inline-block}</style></head><body>${html}</body></html>`)
