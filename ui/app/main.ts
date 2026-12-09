import { applyDocumentTheme } from '@modelcontextprotocol/ext-apps'
import { createBridge } from './bridge'
import { route } from './router'
import { views } from './views'
import { applyHostTokens } from './tokens'
import { refreshResearchColors } from './render'

const root = document.getElementById('app')!
const bridge = createBridge()
const app = bridge.app
const applyContext = (context: ReturnType<typeof app.getHostContext>) => {
  if (context?.theme) applyDocumentTheme(context.theme)
  applyHostTokens(context)
  refreshResearchColors(root)
}
bridge.onResult(result => {
  const parsed = route(result.structuredContent)
  if (parsed.kind === 'view') (views[parsed.name].render as (root: HTMLElement, data: object, host: typeof bridge) => void)(root, parsed.data, bridge)
  else root.replaceChildren()
})
bridge.onHostContext(applyContext)
app.connect().then(() => applyContext(app.getHostContext())).catch(() => root.replaceChildren())
