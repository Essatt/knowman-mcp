import { readFile, writeFile } from 'node:fs/promises'
import { assertSafeUi } from './ui-guard'

const output = new URL('../ui/research.html', import.meta.url)
// RULINGS #11: the official ext-apps SDK is included in the 400 KiB budget.
const UI_BUNDLE_BUDGET_BYTES = 400 * 1024
// Zod's object JIT contains dynamic constructors even when disabled at runtime.
// Remove both JIT entry points from this browser-only build; schema parsing uses its interpreter.
const result = await Bun.build({ entrypoints: [new URL('../ui/app/main.ts', import.meta.url).pathname], target: 'browser', minify: true, plugins: [{
  name: 'zod-no-jit', setup(build) {
    build.onLoad({ filter: /[/\\]zod[/\\]v4[/\\]core[/\\](?:doc|util)\.js$/ }, async ({ path }) => {
      let source = await readFile(path, 'utf8')
      if (path.endsWith('/doc.js')) {
        const original = source
        source = source.replace(/    compile\(\) \{[\s\S]*?\n    \}\n\}/, "    compile() { throw new Error('Zod JIT is disabled'); }\n}")
        if (source === original) throw new Error('Zod Doc JIT signature changed')
      } else {
        const original = source
        source = source.replace(/export const allowsEval = cached\(\(\) => \{[\s\S]*?\n\}\);/, 'export const allowsEval = cached(() => false);')
        if (source === original) throw new Error('Zod eval probe signature changed')
      }
      return { contents: source, loader: 'js' }
    })
  },
}] })
if (!result.success) throw new Error(result.logs.join('\n'))
const js = await result.outputs[0]!.text()
const css = await readFile(new URL('../ui/app/style.css', import.meta.url), 'utf8')
const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><main id="app"></main><script type="module">${js.replaceAll('</script', '<\\/script')}</script></body></html>\n`
assertSafeUi(html)
if (Buffer.byteLength(html) > UI_BUNDLE_BUDGET_BYTES) throw new Error(`UI bundle exceeds ${UI_BUNDLE_BUDGET_BYTES} bytes: ${Buffer.byteLength(html)} bytes`)
if (process.argv.includes('--check')) {
  if (await readFile(output, 'utf8').catch(() => '') !== html) throw new Error('UI bundle is stale')
} else await writeFile(output, html)
console.log(`UI bundle: ${Buffer.byteLength(html)} bytes`)
