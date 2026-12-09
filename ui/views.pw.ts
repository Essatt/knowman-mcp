import { expect, test } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { connectHost, send } from './harness'
import { fixtures } from './fixtures'

const screenshots = '/Users/esatbalkir/.local/share/kn-orch/screens/views-all'
mkdirSync(screenshots, { recursive: true })

for (const [name, payload] of Object.entries(fixtures)) {
  test(`${name} renders in the built app`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.setViewportSize({ width: 390, height: 600 })
    await connectHost(page)
    await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: payload })
    const app = page.frameLocator('iframe').locator('#app')
    await expect(app).not.toBeEmpty()
    expect(await app.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    const height = await app.evaluate(el => Math.ceil(el.getBoundingClientRect().height))
    await page.screenshot({ path: `${screenshots}/${name}.png`, clip: { x: 0, y: 0, width: 390, height: Math.min(600, height + 16) } })
    expect(errors).toEqual([])
  })
}
