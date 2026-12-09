import { expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { applyHostTokens, safeCssValue } from './app/tokens'

test('accepts only safe host values and removes rejected overrides', () => {
  expect(safeCssValue('#abc', 'color')).toBe(true)
  expect(safeCssValue('12px', 'length')).toBe(true)
  expect(safeCssValue('"Some Font", sans-serif', 'font')).toBe(true)
  for (const bad of ['url(x)', 'red;}', 'a'.repeat(300), 'red\\x', '<red>']) for (const kind of ['color', 'length', 'font'] as const) expect(safeCssValue(bad, kind)).toBe(false)
  const dom = new JSDOM('<html></html>'); const old = globalThis.document; globalThis.document = dom.window.document
  try {
    applyHostTokens({ styles: { variables: { '--color-text-primary': '#123456' } }, safeAreaInsets: { top: 47, bottom: 34, left: 0, right: 0 } } as never)
    expect(document.documentElement.style.getPropertyValue('--kn-safe-top')).toBe('47px')
    expect(document.documentElement.style.getPropertyValue('--kn-color-text-primary')).toBe('#123456')
    applyHostTokens({ styles: { variables: { '--color-text-primary': 'red;}' } } } as never)
    expect(document.documentElement.style.getPropertyValue('--kn-color-text-primary')).toBe('')
  } finally { globalThis.document = old; dom.window.close() }
})

test('font stacks are checked one family at a time', () => {
  // A trailing comma was accepted before and stays accepted, so a host font never drops for that.
  for (const good of ['system-ui', '"Some Font", sans-serif', 'A , B ,C', "  'X Y'  ,  serif  ", '"Space Font", ui-sans-serif', 'a,', '"a" , ']) expect(safeCssValue(good, 'font')).toBe(true)
  for (const bad of ['', '   ', ',', 'a,,b', 'a,,', ',a', 'a, b!', '"a,b", c', '"Unclosed', "Single'", 'a; color: red', 'a\nb', '"a" b']) expect(safeCssValue(bad, 'font')).toBe(false)
  // uikit-sol finding: spaces beside each comma can be split two ways per comma, so one repeated group backtracked exponentially.
  const started = Date.now()
  expect(safeCssValue(`${'a  ,  '.repeat(20)}!`, 'font')).toBe(false)
  expect(Date.now() - started).toBeLessThan(1000)
})
