import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'

const html = readFileSync(resolve(import.meta.dirname, 'research.html'), 'utf8')
/** `images` is the CSP source list the host lets the view load thumbnails from; `background` is the host's secondary background. */
export async function connectHost(page: Page, theme: 'light' | 'dark' = 'light', hostile = false, options: { images?: string; background?: string } = {}) {
  const policy = `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'${options.images ? `; img-src ${options.images}` : ''}`
  await page.route('http://mcp.test/app.html', route => route.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': policy }, body: html }))
  await page.route('http://mcp.test/host.html', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>body{margin:0}iframe{border:0;width:100%;height:900px}</style><iframe src="/app.html"></iframe>' }))
  await page.addInitScript(({ initialTheme, hostile, surface }) => {
    if (window !== window.top) return
    const received: any[] = []
    ;(window as any).__hostMessages = received
    window.addEventListener('message', event => {
      if (event.source !== document.querySelector('iframe')?.contentWindow || event.data?.jsonrpc !== '2.0') return
      received.push(event.data)
      if (event.data.method === 'ui/initialize') {
        ;(event.source as Window).postMessage({ jsonrpc: '2.0', id: event.data.id, result: { protocolVersion: event.data.params.protocolVersion, hostCapabilities: {}, hostInfo: { name: 'test-host', version: '1' }, hostContext: { theme: initialTheme, styles: { variables: { '--color-text-primary': hostile ? 'url(https://evil.test/initial)' : initialTheme === 'dark' ? '#eeeeee' : '#111111', '--color-background-secondary': hostile ? 'url(https://evil.test/background)' : surface } } } } }, '*')
      }
    })
  }, { initialTheme: theme, hostile, surface: options.background ?? '#f2f0ea' })
  await page.goto('http://mcp.test/host.html')
  await page.waitForFunction(() => (window as any).__hostMessages?.some((message: any) => message.method === 'ui/notifications/initialized'))
  await page.evaluate(() => document.querySelector('iframe')!.contentWindow!.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: {} } }, '*'))
}
export async function send(page: Page, method: string, params: unknown) {
  await page.evaluate(({ method, params }) => document.querySelector('iframe')!.contentWindow!.postMessage({ jsonrpc: '2.0', method, params }, '*'), { method, params })
}

export async function connectBridgeHost(page: Page, fullscreen: boolean) {
  const js = execFileSync('bun', ['build', resolve(import.meta.dirname, 'bridge-fixture.ts'), '--target', 'browser', '--minify'], { encoding: 'utf8', maxBuffer: 4_000_000 })
  await page.route('http://mcp.test/app.html', route => route.fulfill({ contentType: 'text/html', body: `<script type="module">${js.replaceAll('</script', '<\\/script')}</script>` }))
  await page.route('http://mcp.test/host.html', route => route.fulfill({ contentType: 'text/html', body: '<iframe src="/app.html"></iframe>' }))
  await page.addInitScript(({ fullscreen }) => {
    if (window !== window.top) return
    const messages: any[] = []; (window as any).__hostMessages = messages
    window.addEventListener('message', event => {
      if (event.source !== document.querySelector('iframe')?.contentWindow || event.data?.jsonrpc !== '2.0') return
      const message = event.data; messages.push(message)
      let result: unknown
      if (message.method === 'ui/initialize') result = { protocolVersion: message.params.protocolVersion, hostCapabilities: { openLinks: {}, serverTools: {} }, hostInfo: { name: 'test', version: '1' }, hostContext: { displayMode: 'inline', availableDisplayModes: fullscreen ? ['inline', 'fullscreen'] : ['inline'] } }
      if (message.method === 'ui/request-display-mode') result = { mode: 'inline' }
      if (message.method === 'ui/open-link') result = {}
      if (message.method === 'tools/call') result = { isError: true, content: [{ type: 'text', text: 'private detail' }] }
      if (result !== undefined) (event.source as Window).postMessage({ jsonrpc: '2.0', id: message.id, result }, '*')
    })
  }, { fullscreen })
  await page.goto('http://mcp.test/host.html')
  await page.waitForFunction(() => (window as any).__hostMessages?.some((m: any) => m.method === 'ui/notifications/initialized'))
}
