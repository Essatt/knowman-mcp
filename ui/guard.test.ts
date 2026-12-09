import { expect, test } from 'bun:test'
import { assertSafeUi } from '../scripts/ui-guard'

test('rejects dynamic code, external targets, and inline handlers', () => {
  for (const unsafe of ['new Function("")', 'const F = Function; new F("")', 'eval("1")', 'setTimeout("x", 1)', 'setInterval("x", 1)', 'fetch("https://example.test")', '"https://json-schema.org/draft-07/schema/evil"', '<img onerror="x">']) {
    expect(() => assertSafeUi(unsafe)).toThrow()
  }
  expect(() => assertSafeUi('<svg xmlns="http://www.w3.org/2000/svg"></svg>')).not.toThrow()
})

test('accepts inert IPv6 templates without accepting remote targets', () => {
  expect(() => assertSafeUi('`http://[${longer.value}]`')).not.toThrow()
  expect(() => assertSafeUi('fetch(`http://[${longer.value}]`)')).toThrow()
  expect(() => assertSafeUi('"http://example.test"')).toThrow()
})
