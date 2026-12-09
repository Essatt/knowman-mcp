import { expect, test } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { connectHost, send } from './harness'

const screenshots = '/Users/esatbalkir/.local/share/kn-orch/qa/mcp6uikit'
mkdirSync(screenshots, { recursive: true })

const view = {
  view: 'research', v: 1, coverage: 'partial', memories: [], passages: [],
  paragraphs: [{ id: 'p1' }, { id: 'p2' }],
  citations: [
    { n: 1, itemId: 'one', title: 'A source', site: 'example.test', savedAt: 'Today', thumbUrl: null, quote: '<img src=x onerror=alert(1)> literal quote' },
    { n: 2, itemId: 'two', title: 'Another source', site: 'example.test', savedAt: 'Yesterday', thumbUrl: null, quote: 'Second side' },
  ],
  answer: [
    { type: 'text', text: 'First paragraph: ' , paragraphId: 'p1' },
    { type: 'mark', kind: 'source', text: 'first source', citation: 1, paragraphId: 'p1', renderState: 'closed' },
    { type: 'text', text: 'Second paragraph: ', paragraphId: 'p2' },
    { type: 'mark', kind: 'conflict', text: 'two sides', sides: [{ citation: 1, date: '1 Jan 2025', quote: 'Older side' }, { citation: 2, date: '1 Jan 2026', newer: true, quote: 'Newer side' }], paragraphId: 'p2' },
  ],
}

for (const width of [840, 390, 320]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`bridge and rendering at ${width}px in ${theme} theme`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await connectHost(page, theme)
      await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: view })
      const frame = page.frameLocator('iframe')
      await expect(frame.getByText('First paragraph:')).toBeVisible()
      await expect(frame.locator('img')).toHaveCount(0)
      await expect(frame.locator('html')).toHaveAttribute('data-theme', theme)
      await expect(frame.locator('#app')).toHaveCSS('color', theme === 'dark' ? 'rgb(238, 238, 238)' : 'rgb(17, 17, 17)')
      const first = frame.getByRole('button', { name: /From your saves/ })
      await first.focus()
      await expect(first).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(first).toHaveAttribute('aria-expanded', 'true')
      await expect(frame.locator('.quote').first()).toHaveText('<img src=x onerror=alert(1)> literal quote')
      await page.keyboard.press('Enter')
      await expect(first).toHaveAttribute('aria-expanded', 'false')
      await expect(first).toBeFocused()
      await frame.getByRole('button', { name: /disagree/ }).click()
      const sides = frame.locator('.side')
      const a = await sides.nth(0).boundingBox(); const b = await sides.nth(1).boundingBox()
      expect(a && b).toBeTruthy()
      if (width <= 390) expect(b!.y).toBeGreaterThan(a!.y + a!.height - 1)
      else expect(b!.x).toBeGreaterThan(a!.x + a!.width - 1)
      const screenshotPath = `${screenshots}/research-${width}-${theme}.png`
      await page.screenshot({ path: screenshotPath, fullPage: true })
      expect(await frame.locator('body').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    })
  }
}

test('empty and malformed tool results render no content', async ({ page }) => {
  await connectHost(page)
  await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: view })
  const frame = page.frameLocator('iframe')
  await expect(frame.getByText('First paragraph:')).toBeVisible()
  await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: { view: 'research', v: 1, coverage: 'none', memories: [], passages: [] } })
  await expect(frame.locator('#app')).toBeEmpty()
  expect(await frame.locator('#app').evaluate(el => el.getBoundingClientRect().height)).toBe(0)
  await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: { view: 'research', v: 1, extra: true } })
  await expect(frame.locator('#app')).toBeEmpty()
})

test('host colors cannot issue requests at initialization or update', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => { if (request.url().startsWith('https://evil.test/')) requests.push(request.url()) })
  await page.route('https://evil.test/**', route => route.abort())
  await connectHost(page, 'light', true)
  await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: view })
  const frame = page.frameLocator('iframe')
  await expect(frame.locator('#app')).toHaveCSS('color', 'rgb(20, 20, 19)')
  await frame.locator('.mk').first().click()
  await expect(frame.locator('.inset').first()).toHaveCSS('background-color', 'rgb(242, 240, 234)')
  await send(page, 'ui/notifications/host-context-changed', { styles: { variables: { '--color-text-primary': '#123456', '--color-background-secondary': '#abcdef' } } })
  await expect(frame.locator('#app')).toHaveCSS('color', 'rgb(18, 52, 86)')
  await expect(frame.locator('.inset').first()).toHaveCSS('background-color', 'rgb(171, 205, 239)')
  await send(page, 'ui/notifications/host-context-changed', { styles: { variables: { '--color-text-primary': 'url(https://evil.test/update)', '--color-background-secondary': 'url(https://evil.test/update-bg)' } } })
  await expect(frame.locator('#app')).toHaveCSS('color', 'rgb(20, 20, 19)')
  await expect(frame.locator('.inset').first()).toHaveCSS('background-color', 'rgb(242, 240, 234)')
  expect(requests).toEqual([])
})

test('accessible names begin with the visible text for every mark kind', async ({ page }) => {
  await connectHost(page)
  const answer = [
    { type: 'mark', kind: 'source', text: 'Source visible', citation: 1 },
    { type: 'mark', kind: 'single', text: 'Single visible', citation: 1, accessibleLabel: 'Custom source' },
    { type: 'mark', kind: 'memory', text: 'Memory visible', memoryId: 'm' },
    { type: 'mark', kind: 'conflict', text: 'Conflict visible', sides: [{ citation: 1, date: '2025' }, { citation: 2, date: '2026' }], accessibleLabel: 'Custom conflict' },
  ]
  await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: { ...view, answer } })
  const frame = page.frameLocator('iframe')
  for (const name of ['Source visible', 'Single visible', 'Memory visible', 'Conflict visible']) {
    const button = frame.getByRole('button', { name: new RegExp(`^${name} `) })
    await expect(button).toBeVisible()
    await expect(button).toHaveText(name)
  }
})

test('host context changes and reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await connectHost(page)
  await send(page, 'ui/notifications/host-context-changed', { theme: 'dark', containerDimensions: { maxWidth: 320, maxHeight: 900 }, styles: { variables: { '--color-text-primary': '#eeeeee' } } })
  await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: view })
  const frame = page.frameLocator('iframe')
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(frame.getByText('First paragraph:')).toBeVisible()
  expect(await frame.locator('.mk').first().evaluate(el => getComputedStyle(el).transitionDuration)).toBe('0s')
  await expect.poll(() => page.evaluate(() => (window as any).__hostMessages.some((message: any) => message.method === 'ui/notifications/size-changed'))).toBe(true)
})
