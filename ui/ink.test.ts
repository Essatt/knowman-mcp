import { expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { action, ensureContrast, nearestTarget } from './app/ink'

const luminance = (hex: string) => {
  const c = hex.match(/[0-9a-f]{2}/gi)!.map(x => parseInt(x, 16) / 255).map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  return c[0]! * 0.2126 + c[1]! * 0.7152 + c[2]! * 0.0722
}
test('source colours reach contrast in both themes', () => {
  for (const color of ['#4BA3EE', '#E39A4C', '#9A86F2', '#F07A63', '#2FB39E', '#E56BA6']) for (const bg of ['#FFFFFF', '#1E1E1E']) {
    const a = luminance(ensureContrast(color, bg)); const b = luminance(bg)
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(3)
  }
})
test('supports CSS rgb colors as well as hexadecimal', () => {
  const adjusted = ensureContrast('rgb(75, 163, 238)', 'rgb(255, 255, 255)')
  expect(adjusted).toMatch(/^#[0-9a-f]{6}$/i)
  expect((1.05) / (luminance(adjusted) + .05)).toBeGreaterThanOrEqual(3)
})
test('nearest target uses text-box distance', () => {
  const a = { left: 0, right: 20, top: 0, bottom: 10 }; const b = { left: 0, right: 20, top: 20, bottom: 30 }
  expect(nearestTarget([a, b], 10, 19)).toBe(b)
})
test('action has a minimum 44px hit box', () => {
  const dom = new JSDOM('<html></html>'); const old = globalThis.document; globalThis.document = dom.window.document
  try { const el = action('Open', () => {}); expect(el.style.minWidth).toBe('44px'); expect(el.style.minHeight).toBe('44px') } finally { globalThis.document = old; dom.window.close() }
})
