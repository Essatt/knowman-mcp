import { App } from '@modelcontextprotocol/ext-apps'

export function createBridge(app = new App({ name: 'KnowMan', version: '1.0.0' }, {}, { autoResize: true })) {
  return {
    app,
    onResult(handler: NonNullable<App['ontoolresult']>) { app.ontoolresult = handler },
    onHostContext(handler: NonNullable<App['onhostcontextchanged']>) { app.onhostcontextchanged = handler },
    async callTool(name: string, args: Record<string, unknown>): Promise<{ ok: true; structuredContent: unknown; text: string } | { ok: false; message: string }> {
      try {
        const result = await app.callServerTool({ name, arguments: args })
        if (result.isError) return { ok: false, message: 'Unable to complete the request.' }
        const text = result.content.filter(item => item.type === 'text').map(item => item.text).join('\n')
        return { ok: true, structuredContent: result.structuredContent, text }
      } catch { return { ok: false, message: 'Unable to complete the request.' } }
    },
    async openLink(url: string): Promise<void> {
      try { if (new URL(url).protocol === 'https:') await app.openLink({ url }) } catch { /* no navigation */ }
    },
    async requestFullscreen() {
      const context = app.getHostContext()
      if (!context?.availableDisplayModes?.includes('fullscreen')) return context?.displayMode ?? 'inline'
      try { return (await app.requestDisplayMode({ mode: 'fullscreen' })).mode } catch { return context.displayMode ?? 'inline' }
    },
  }
}
