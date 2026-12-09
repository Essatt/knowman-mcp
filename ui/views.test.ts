import { afterAll, expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { route } from './app/router'
import { views } from './app/views'
import { fixtures } from './fixtures'
import { BOARD_COPY } from '../src/view-constants'

const previousDocument = globalThis.document
const roots: HTMLElement[] = []
// Detach every view, so a pending save check stops instead of firing during another file.
afterAll(() => { for (const root of roots) root.replaceChildren(); globalThis.document = previousDocument })
const calls: unknown[] = []
const bridge = {
  callTool: async (name: string, args: unknown) => { calls.push([name, args]); return { ok: true, structuredContent: undefined, text: '' } },
  openLink: async (url: string) => { calls.push(url) },
  requestFullscreen: async () => 'inline',
}

function draw(payload: unknown): HTMLElement {
  const dom = new JSDOM('<main></main>')
  globalThis.document = dom.window.document
  const root = dom.window.document.querySelector('main')!
  roots.push(root)
  const parsed = route(payload)
  if (parsed.kind === 'view') (views[parsed.name].render as any)(root, parsed.data, bridge)
  return root
}
const word = (root: HTMLElement, label: string) => [...root.querySelectorAll('button')].find(b => b.textContent === label)!

test('every fixture renders, and an unknown key renders nothing', () => {
  for (const [name, payload] of Object.entries(fixtures)) {
    expect(draw(payload).textContent, name).not.toBe('')
    expect(draw({ ...payload, extra: 1 }).textContent, name).toBe('')
    expect(draw({ ...payload, v: 2 }).textContent, name).toBe('')
  }
})

test('browser targets outside KnowMan and ranges past the text are refused', () => {
  for (const confirmUrl of ['http://app.knowman.io/settings', 'https://evil.test/settings', 'https://app.knowman.io.evil.test/', 'javascript:alert(1)']) {
    expect(route({ ...fixtures.export, confirmUrl })).toEqual({ kind: 'empty' })
  }
  expect(route({ ...fixtures.reader, highlights: [{ start: 0, end: 9999 }] })).toEqual({ kind: 'empty' })
})

test('supplied text is never markup', () => {
  const unsafe = '<img src=x onerror=alert(1)>'
  const root = draw({ ...fixtures['remember-offer'], text: unsafe })
  expect(root.querySelector('img')).toBeNull()
  expect(root.textContent).toContain(unsafe)
})

test('confirm actions open the browser and others call the named tool', async () => {
  calls.length = 0
  word(draw(fixtures.memories), 'Forget').click()
  word(draw(fixtures.export), 'Download').click()
  word(draw(fixtures.rule), 'Turn on').click()
  word(draw(fixtures.feeds), 'on').click()
  word(draw(fixtures.inbox), 'Archive').click()
  await Promise.resolve()
  expect(calls).toEqual([
    'https://app.knowman.io/memories/m1',
    'https://app.knowman.io/settings?format=markdown',
    'https://app.knowman.io/settings?source=github.blog&folder=f1',
    'https://app.knowman.io/feeds?id=a&set=off',
    ['kb_move', { itemId: 'i1', location: 'archive' }],
  ])
})

test('a selection in the reader is sent as an offset in the whole item', async () => {
  calls.length = 0
  const text = 'Add up. Then add up.'
  const root = draw({ ...fixtures.reader, text, highlights: [], focus: undefined, offset: 500 })
  const range = document.createRange()
  range.setStart(root.querySelector('.kn-reader')!.firstChild!, 13)
  range.setEnd(root.querySelector('.kn-reader')!.firstChild!, 20)
  const selection = { rangeCount: 1, isCollapsed: false, getRangeAt: () => range }
  document.getSelection = () => selection as unknown as Selection
  document.dispatchEvent(new (document.defaultView!.Event)('selectionchange'))
  word(root, BOARD_COPY.highlight).click()
  await Promise.resolve()
  expect(calls).toEqual([['kb_highlight_create', { itemId: 'i1', start: 513, end: 520, text: 'add up.' }]])
})
