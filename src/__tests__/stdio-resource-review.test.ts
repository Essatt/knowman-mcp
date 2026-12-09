import { expect, test } from 'bun:test'
import { readItemResource } from '../item-resources'
import { apiEndpoint } from '../client'

test('item resource preserves configured API prefix', async () => {
  let path = ''
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(request) {
    path = new URL(request.url).pathname
    return Response.json({ result: { contents: [] } })
  } })
  try {
    for (const suffix of ['', '/']) {
      await readItemResource('knowman://items/12345678-1234-4234-8234-123456789abc/content', { apiUrl: `http://127.0.0.1:${server.port}/knowman${suffix}`, apiKey: 'test-key' }, AbortSignal.timeout(1000))
      expect(path).toBe('/knowman/mcp')
    }
  } finally { server.stop(true) }
})

test('rejects query and fragment delimiters before contacting either endpoint', async () => {
  let hits = 0
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch() { hits++; return Response.json({ result: { contents: [] } }) } })
  try {
    for (const suffix of ['?', '#', '?x=1', '#x']) {
      const apiUrl = `http://127.0.0.1:${server.port}/knowman${suffix}`
      expect(() => apiEndpoint(apiUrl, '/mcp')).toThrow()
      await expect(readItemResource('knowman://items/12345678-1234-4234-8234-123456789abc/content', { apiUrl, apiKey: 'test-key' }, AbortSignal.timeout(1000))).rejects.toThrow()
    }
    expect(hits).toBe(0)
  } finally { server.stop(true) }
})

test('retains only the pagination metadata from the upstream response', async () => {
  const next = 'knowman://items/12345678-1234-4234-8234-123456789abc/content?cursor=a.b'
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch() { return Response.json({ result: { contents: [], _meta: { 'knowman/nextUri': next, 'io.modelcontextprotocol/serverInfo': { name: 'remote' }, extra: 'untrusted' } } }) } })
  try {
    const result = await readItemResource(next, { apiUrl: `http://127.0.0.1:${server.port}`, apiKey: 'test-key' }, AbortSignal.timeout(1000))
    expect(result?._meta).toEqual({ 'knowman/nextUri': next })
  } finally { server.stop(true) }
})

test('resource transport classifies failures without exposing upstream data', async () => {
  let status = 401
  let rpcError: unknown = undefined
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch() {
    return rpcError ? Response.json({ error: rpcError }) : new Response('secret-test-key upstream-body', { status })
  } })
  const config = { apiUrl: `http://127.0.0.1:${server.port}`, apiKey: 'secret-test-key' }
  const uri = 'knowman://items/12345678-1234-4234-8234-123456789abc/content'
  try {
    for (const [code, expected] of [[401, 're-authenticate'], [429, 'retry later'], [503, 'temporarily unavailable']] as const) {
      status = code
      try { await readItemResource(uri, config, AbortSignal.timeout(1000)); throw new Error('expected failure') } catch (error) {
        expect(String(error)).toContain(expected)
        expect(String(error)).not.toContain(config.apiKey)
        expect(String(error)).not.toContain(config.apiUrl)
        expect(String(error)).not.toContain('upstream-body')
      }
    }
    rpcError = { code: -32603, message: 'Request limit reached. Please try again later.' }
    await expect(readItemResource(uri, config, AbortSignal.timeout(1000))).rejects.toThrow('retry later')
  } finally { server.stop(true) }
})
