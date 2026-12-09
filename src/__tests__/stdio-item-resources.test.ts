import { expect, test } from 'bun:test'
import { toolResultFor } from '../register'
import { TOOL_DEFINITIONS } from '../tools'
import { readItemResource } from '../item-resources'

test('modern truncated item has a resource link while legacy remains unchanged', () => {
  const def = TOOL_DEFINITIONS.find((tool) => tool.name === 'kb_get_item')!
  const item = { id: '12345678-1234-4234-8234-123456789abc', truncated: true, content: 'text' }
  const legacy = toolResultFor(def, item, { prettyJson: true })
  const modern = toolResultFor(def, item, { prettyJson: true, modernStdio: true })
  const uri = `knowman://items/${item.id}/content`
  expect(modern.content[0]).toEqual(legacy.content[0])
  expect(modern.content[1]).toEqual({ type: 'resource_link', uri, name: 'item-content', mimeType: 'text/plain' })
  expect(modern.structuredContent).toEqual({ ...item, resourceUri: uri })
  expect(legacy.content).toHaveLength(1)
  expect(toolResultFor(def, { ...item, truncated: false }, { modernStdio: true }).content).toHaveLength(1)
})

test('resource transport rejects revoked keys and redirects without leaking credentials', async () => {
  let destinationHits = 0
  let revoked = false
  const destination = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch() { destinationHits++; return new Response('unexpected') } })
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch() {
    return revoked ? new Response('', { status: 401 }) : Response.redirect(`http://127.0.0.1:${destination.port}/`, 302)
  } })
  const key = 'secret-test-key'
  const config = { apiUrl: `http://127.0.0.1:${server.port}`, apiKey: key }
  try {
    await expect(readItemResource('knowman://items/test/content', config, AbortSignal.timeout(1000))).rejects.toThrow('temporarily unavailable')
    expect(destinationHits).toBe(0)
    revoked = true
    await expect(readItemResource('knowman://items/test/content', config, AbortSignal.timeout(1000))).rejects.toThrow('re-authenticate')
    const controller = new AbortController()
    controller.abort(new Error(key))
    try { await readItemResource('knowman://items/test/content', config, controller.signal); throw new Error('expected rejection') } catch (error) {
      expect(String(error)).not.toContain(key)
      expect(String(error)).toContain('temporarily unavailable')
    }
  } finally { server.stop(true); destination.stop(true) }
})

test('cancelling an in-flight resource request returns a sanitized error', async () => {
  let started!: () => void
  const received = new Promise<void>((resolve) => { started = resolve })
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    started()
    await new Promise<void>((resolve) => request.signal.addEventListener('abort', () => resolve(), { once: true }))
    return new Response('cancelled')
  } })
  const controller = new AbortController()
  try {
    const read = readItemResource('knowman://items/test/content', { apiUrl: `http://127.0.0.1:${server.port}`, apiKey: 'secret-test-key' }, controller.signal)
    await received
    controller.abort(new Error('secret-test-key'))
    await expect(read).rejects.toThrow('temporarily unavailable')
  } finally { server.stop(true) }
})
