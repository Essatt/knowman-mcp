import { expect, test } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { connectBridgeHost, connectHost, send } from './harness'

for (const width of [320, 390]) test(`marks have usable targets at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 }); await connectHost(page)
  const citation = (n: number) => ({ n, itemId: `${n}`, title: `Title ${n}`, site: null, savedAt: '', thumbUrl: null, quote: `Quote ${n}` })
  await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: { view: 'research', v: 1, coverage: 'partial', memories: [], passages: [], citations: [citation(1), citation(2)], answer: [{ type: 'mark', kind: 'source', text: 'First', citation: 1 }, { type: 'text', text: ' ' }, { type: 'mark', kind: 'source', text: 'Second', citation: 2 }] } })
  const buttons = page.frameLocator('iframe').locator('.mk')
  await expect(buttons).toHaveCount(2)
  for (const button of await buttons.all()) { const box = await button.boundingBox(); expect(box!.width).toBeGreaterThanOrEqual(44); expect(box!.height).toBeGreaterThanOrEqual(44) }
  await buttons.evaluateAll(els => { els.forEach(el => { const button = el as HTMLElement; button.style.display = 'block'; button.style.marginTop = '-20px' }) })
  const first = await buttons.nth(0).boundingBox(); const second = await buttons.nth(1).boundingBox()
  expect(Math.min(first!.y + first!.height, second!.y + second!.height)).toBeGreaterThan(second!.y)
  await page.mouse.click(second!.x + second!.width / 2, Math.min(first!.y + first!.height, second!.y + second!.height) - 1)
  await expect(buttons.nth(1)).toHaveAttribute('aria-expanded', 'true')
  const dir = '/Users/esatbalkir/.local/share/kn-orch/qa/mcp6uikit'; mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: `${dir}/kit-${width}.png` })
})

test('host insets and invalid payloads', async ({ page }) => {
  const errors: string[] = []; page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await connectHost(page)
  await send(page, 'ui/notifications/host-context-changed', { safeAreaInsets: { top: 47, bottom: 34, left: 0, right: 0 } })
  const frame = page.frameLocator('iframe')
  await expect(frame.locator('#app')).toHaveCSS('padding-top', '47px')
  await expect(frame.locator('#app')).toHaveCSS('padding-bottom', '34px')
  for (const payload of [{}, { view: 'wrong', v: 1 }, { view: 'research', v: 1 }]) {
    await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: payload })
    await expect(frame.locator('#app')).toBeEmpty()
  }
  expect(errors).toEqual([])
})

test('hostile style updates never become CSS or remote requests', async ({ page }) => {
  const requests: string[] = []; page.on('request', request => { if (request.url().startsWith('https://')) requests.push(request.url()) })
  await connectHost(page)
  for (const value of ['url(https://evil.test/x)', 'red;}', 'x'.repeat(300)]) {
    await send(page, 'ui/notifications/host-context-changed', { styles: { variables: { '--color-text-primary': value } } })
    await expect(page.frameLocator('iframe').locator('#app')).toHaveCSS('color', 'rgb(20, 20, 19)')
    expect(await page.frameLocator('iframe').locator('html').evaluate(el => (el as HTMLElement).style.getPropertyValue('--kn-color-text-primary'))).toBe('')
  }
  expect(requests).toEqual([])
})

for (const theme of ['light', 'dark'] as const) test(`six source colours have contrast in ${theme}`, async ({ page }) => {
  await connectHost(page, theme)
  const citations = Array.from({ length: 6 }, (_, i) => ({ n: i + 1, itemId: `${i}`, title: '', site: null, savedAt: '', thumbUrl: null, quote: 'quote' }))
  const answer = citations.map(c => ({ type: 'mark', kind: 'single', text: `Source ${c.n}`, citation: c.n }))
  await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: { view: 'research', v: 1, coverage: 'partial', memories: [], passages: [], citations, answer } })
  const buttons = page.frameLocator('iframe').locator('.mk'); await expect(buttons).toHaveCount(6)
  const ratios = await buttons.evaluateAll((els, theme) => {
    const luminance = (color: string) => { const hex = color.match(/[\da-f]{2}/gi)!; const c = hex.map(v => parseInt(v, 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * c[0]! + .7152 * c[1]! + .0722 * c[2]! }
    const bg = luminance(theme === 'dark' ? '#1E1E1E' : '#FFFFFF')
    return els.map(el => { const fg = luminance((el as HTMLElement).style.getPropertyValue('--source')); return (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05) })
  }, theme)
  for (const ratio of ratios) expect(ratio).toBeGreaterThanOrEqual(3)
})

test('source colour is adjusted against the resolved background', async ({ page }) => {
  await connectHost(page)
  await page.frameLocator('iframe').locator('body').evaluate(el => { el.style.backgroundColor = '#808080' })
  await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: { view: 'research', v: 1, coverage: 'partial', memories: [], passages: [], citations: [{ n: 1, itemId: 'a', title: '', site: null, savedAt: '', thumbUrl: null, quote: 'q' }], answer: [{ type: 'mark', kind: 'single', text: 'Source', citation: 1 }] } })
  const button = page.frameLocator('iframe').locator('.mk'); await expect(button).toHaveCount(1)
  const source = await button.evaluate(el => (el as HTMLElement).style.getPropertyValue('--source'))
  const lum = (color: string) => { const c = color.match(/[\da-f]{2}/gi)!.map(v => parseInt(v, 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return c[0]! * .2126 + c[1]! * .7152 + c[2]! * .0722 }
  const a = lum(source), b = lum('#808080'); expect((Math.max(a, b) + .05) / (Math.min(a, b) + .05)).toBeGreaterThanOrEqual(3)
})

test('theme changes keep rendered source colours legible', async ({ page }) => {
  await connectHost(page, 'dark')
  await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: { view: 'research', v: 1, coverage: 'partial', memories: [], passages: [], citations: [{ n: 1, itemId: 'a', title: '', site: null, savedAt: '', thumbUrl: null, quote: 'q' }], answer: [{ type: 'mark', kind: 'single', text: 'Source', citation: 1 }] } })
  const button = page.frameLocator('iframe').locator('.mk'); await expect(button).toHaveCount(1)
  await send(page, 'ui/notifications/host-context-changed', { theme: 'light' })
  await expect(page.frameLocator('iframe').locator('html')).toHaveAttribute('data-theme', 'light')
  const source = await button.evaluate(el => (el as HTMLElement).style.getPropertyValue('--source'))
  const c = source.match(/[\da-f]{2}/gi)!.map(v => parseInt(v, 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
  expect(1.05 / (c[0]! * .2126 + c[1]! * .7152 + c[2]! * .0722 + .05)).toBeGreaterThanOrEqual(3)
})

for (const offered of [false, true]) test(`bridge display mode and actions when fullscreen is ${offered ? 'offered' : 'unavailable'}`, async ({ page }) => {
  await connectBridgeHost(page, offered)
  const frame = page.frame({ url: 'http://mcp.test/app.html' })!
  const result = await frame.evaluate(async () => {
    const bridge = (window as any).testBridge
    const mode = await bridge.requestFullscreen()
    await bridge.openLink('https://example.test/path')
    await bridge.openLink('http://example.test/')
    await bridge.openLink('javascript:alert(1)')
    const tool = await bridge.callTool('sample', { id: 7 })
    return { mode, tool, body: document.body.textContent, hsl: (window as any).testContrast('hsl(206 83% 61%)', '#ffffff') }
  })
  expect(result.mode).toBe('inline')
  expect(result.tool.ok).toBe(false)
  expect(result.body).not.toContain('private detail')
  expect(result.hsl).toMatch(/^#[0-9a-f]{6}$/i)
  const messages = await page.evaluate(() => (window as any).__hostMessages)
  expect(messages.filter((m: any) => m.method === 'ui/request-display-mode')).toHaveLength(offered ? 1 : 0)
  expect(messages.filter((m: any) => m.method === 'ui/open-link').map((m: any) => m.params)).toEqual([{ url: 'https://example.test/path' }])
  expect(messages.filter((m: any) => m.method === 'tools/call').map((m: any) => ({ name: m.params.name, arguments: m.params.arguments }))).toEqual([{ name: 'sample', arguments: { id: 7 } }])
})
