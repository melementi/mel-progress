// transpiles the real register.tsx (and the files of the mod it imports) into ES modules that import a stub engine library
const fs = require('fs')
const path = require('path')
const ts = require(process.env.TYPESCRIPT || 'typescript')
const [src, out] = process.argv.slice(2)
const done = new Set()
function build(from, to) {
  if (done.has(to)) return
  done.add(to)
  const code = fs.readFileSync(from, 'utf8')
  let js = ts.transpileModule(code, {
    // a .ts file is no JSX: a generic arrow in it reads as a tag otherwise
    fileName: from,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: 'h' },
  }).outputText.replace(/from ['"]claude-code['"]/g, "from './stub.mjs'")
  // a file of the mod beside it: built next to the output, import named with its extension
  js = js.replace(/from ['"]\.\/([\w/-]+)['"]/g, (_, name) => {
    const file = ['.ts', '.tsx'].map(x => path.join(path.dirname(from), name + x)).find(f => fs.existsSync(f))
    if (!file) throw new Error(`no file for ./${name} beside ${from}`)
    build(file, path.join(path.dirname(to), name + '.mjs'))
    return `from './${name}.mjs'`
  })
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.writeFileSync(to, js)
  console.log('compiled', to, js.length)
}
build(src, out)
