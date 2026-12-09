import { expect, test } from 'bun:test'
import { statSync } from 'node:fs'
test('bundle leaves room for future views', () => {
  expect(statSync(new URL('./research.html', import.meta.url)).size).toBeLessThanOrEqual(342999)
})
