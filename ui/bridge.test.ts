import { expect, test } from 'bun:test'
import { createBridge } from './app/bridge'

test('limits links and fullscreen, and passes tool arguments', async () => {
  const calls: unknown[] = []
  const app = { getHostContext: () => ({ displayMode: 'inline', availableDisplayModes: ['inline'] }), openLink: async (p: unknown) => { calls.push(p) }, requestDisplayMode: async (p: unknown) => { calls.push(p); return { mode: 'fullscreen' } }, callServerTool: async (p: unknown) => { calls.push(p); return { content: [{ type: 'text', text: 'ok' }], structuredContent: { a: 1 } } } }
  const bridge = createBridge(app as never)
  await bridge.openLink('http://example.com'); await bridge.openLink('javascript:alert(1)'); expect(calls).toEqual([])
  await bridge.openLink('https://example.com'); expect(calls).toEqual([{ url: 'https://example.com' }])
  expect(await bridge.requestFullscreen()).toBe('inline'); expect(calls).toHaveLength(1)
  expect(await bridge.callTool('abc', { a: 1 })).toEqual({ ok: true, structuredContent: { a: 1 }, text: 'ok' })
  expect(calls[1]).toEqual({ name: 'abc', arguments: { a: 1 } })
})

test('returns the host-selected display mode and hides tool error details', async () => {
  const calls: unknown[] = []
  const app = { getHostContext: () => ({ displayMode: 'inline', availableDisplayModes: ['inline', 'fullscreen'] }), requestDisplayMode: async (p: unknown) => { calls.push(p); return { mode: 'inline' } }, callServerTool: async () => ({ isError: true, content: [{ type: 'text', text: 'private details' }] }) }
  const bridge = createBridge(app as never)
  expect(await bridge.requestFullscreen()).toBe('inline')
  expect(calls).toEqual([{ mode: 'fullscreen' }])
  expect(await bridge.callTool('x', {})).toEqual({ ok: false, message: 'Unable to complete the request.' })
})
