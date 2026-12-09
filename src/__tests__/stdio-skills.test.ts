import { beforeAll, expect, it } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { SKILLS, listSkillResources } from '../skills'
import { KNOWMAN_SERVER_INSTRUCTIONS } from '../instructions'
import pkg from '../../package.json'

const cwd = resolve(import.meta.dir, '../..')
const modernMeta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} }
const entries = [
  { command: 'bun', args: ['src/index.ts'] },
  { command: 'node', args: ['dist/index.js'] },
]

beforeAll(() => {
  const build = spawnSync('bun', ['run', 'build'], { cwd, encoding: 'utf8', timeout: 30000 })
  if (build.error || build.status !== 0) throw new Error(`MCP build failed: ${build.error?.message ?? build.stderr}`)
})

async function exchange(entry: typeof entries[number], messages: Array<Record<string, unknown>>, apiUrl = 'http://127.0.0.1:1', apiKey = 'stdio-test-key', afterReplies?: () => Promise<void>) {
  const child = spawn(entry.command, entry.args, {
    cwd,
    env: { ...process.env, KNOWMAN_API_KEY: apiKey, KNOWMAN_API_URL: apiUrl },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolveExit) => {
    child.once('exit', (code, signal) => resolveExit({ code, signal }))
  })
  const lines = createInterface({ input: child.stdout })
  let stderr = ''
  child.stderr.on('data', (chunk) => { stderr += String(chunk) })
  const pending = new Map<number, (value: any) => void>()
  lines.on('line', (line) => {
    try {
      const response = JSON.parse(line)
      pending.get(response.id)?.(response)
    } catch { /* stderr is the diagnostic channel; stdout must stay JSON-RPC */ }
  })
  const request = (message: Record<string, unknown>) => new Promise<any>((resolveResponse, reject) => {
    if (message.id === undefined) {
      child.stdin.write(`${JSON.stringify(message)}\n`)
      resolveResponse(undefined)
      return
    }
    const id = message.id as number
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`stdio response timed out for ${String(message.method)}`)) }, 10000)
    pending.set(id, (value) => { clearTimeout(timer); resolveResponse(value) })
    child.stdin.write(`${JSON.stringify(message)}\n`)
  })
  try {
    const responses = []
    for (const message of messages) responses.push(await request(message))
    if (afterReplies) await afterReplies()
    return responses
  } finally {
    child.stdin.end()
    const result = await Promise.race([exited, new Promise<undefined>((resolveExit) => setTimeout(() => resolveExit(undefined), 3000))])
    if (!result) child.kill()
    await exited
    expect(stderr).not.toContain(apiKey.trim())
  }
}

it('serves modern Skills over source and built stdio while preserving old legacy negotiation', async () => {
  for (const entry of entries) {
    const modern = await exchange(entry, [
      { jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: modernMeta } },
      { jsonrpc: '2.0', id: 2, method: 'skills/list', params: { _meta: modernMeta } },
      { jsonrpc: '2.0', id: 3, method: 'resources/list', params: { _meta: modernMeta } },
      { jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: SKILLS[0]!.uri, _meta: modernMeta } },
      { jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'skill://knowman-research-ingestion/../SKILL.md', _meta: modernMeta } },
    ])
    if (!modern[0]?.result) throw new Error(JSON.stringify(modern[0]))
    expect(modern[0].result.capabilities.extensions['io.modelcontextprotocol/skills']).toEqual({})
    expect(modern[0].result.capabilities.resources).toEqual({})
    expect(modern[1].result.skills.map((skill: any) => skill.uri)).toEqual(SKILLS.map(({ uri }) => uri))
    expect(modern[2].result.resources.map((resource: any) => resource.uri)).toEqual(listSkillResources().map(({ uri }) => uri))
    expect(modern[3].result.contents[0].text).toBe(SKILLS[0]!.content)
    expect(modern[4].error.message).toBe('Skill not found')

    const legacy = await exchange(entry, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'resources/list', params: {} },
      { jsonrpc: '2.0', id: 4, method: 'skills/list', params: {} },
    ])
    expect(legacy[0].result.protocolVersion).toBe('2025-03-26')
    expect(legacy[0].result.capabilities).toEqual({ tools: { listChanged: true } })
    expect(legacy[0].result.instructions).toBe(KNOWMAN_SERVER_INSTRUCTIONS)
    expect(legacy[2].result.tools.map((tool: any) => tool.name)).toEqual([
      'kb_research', 'kb_search', 'kb_ask', 'kb_get_item', 'kb_get_items', 'kb_taxonomy', 'kb_highlights', 'kb_save', 'kb_recent', 'kb_memories',
    ])
    const itemAnnotations = legacy[2].result.tools.find((tool: any) => tool.name === 'kb_get_item').annotations
    expect([itemAnnotations.readOnlyHint, itemAnnotations.openWorldHint]).toEqual([false, true])
    expect(legacy[3].error.code).toBe(-32601)
    expect(legacy[4].error.code).toBe(-32601)
  }
})

it('never forwards or echoes a whitespace-padded credential in a resource URI', async () => {
  const secret = 'sensitive-test-key'
  const uri = `knowman://items/12345678-1234-4234-8234-123456789abc/content?cursor=${secret}`
  let hits = 0
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch() { hits++; return Response.json({ error: { code: -32602, message: 'Item not found' } }) } })
  try {
    for (const entry of entries) for (const padding of ['\r', '\r\n', '\t', ' ']) for (const key of [`${secret}${padding}`, `${padding}${secret}`]) {
      const replies = await exchange(entry, [{ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri, _meta: modernMeta } }], `http://127.0.0.1:${server.port}`, key)
      expect(JSON.stringify(replies)).not.toContain(secret)
      expect(replies[0].error).toBeDefined()
    }
    expect(hits).toBe(0)
  } finally { server.stop(true) }
})

it('authenticates resource reads with normalized credentials', async () => {
  const secret = 'sensitive-test-key'
  const uri = 'knowman://items/12345678-1234-4234-8234-123456789abc/content'
  const auth: Array<string | null> = []
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) {
    auth.push(request.headers.get('authorization'))
    return Response.json({ result: { contents: [{ uri, text: 'ok' }] } })
  } })
  try {
    for (const entry of entries) for (const padding of ['\r', '\r\n', '\t', ' ']) {
      const replies = await exchange(entry, [{ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri, _meta: modernMeta } }], `http://127.0.0.1:${server.port}`, `${padding}${secret}${padding}`)
      expect(replies[0].result.contents[0].text).toBe('ok')
    }
    expect(auth).toEqual(Array(entries.length * 4).fill(`Bearer ${secret}`))
  } finally { server.stop(true) }
})

it('rejects empty API base query and fragment delimiters in both stdio runtimes', async () => {
  const paths: string[] = []
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) { paths.push(new URL(request.url).pathname); return Response.json({ result: { contents: [] } }) } })
  try {
    for (const entry of entries) for (const delimiter of ['?', '#']) {
      const replies = await exchange(entry, [{ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'knowman://items/12345678-1234-4234-8234-123456789abc/content', _meta: modernMeta } }], `http://127.0.0.1:${server.port}/knowman${delimiter}`)
      expect(replies[0].error).toBeDefined()
    }
    expect(paths).toEqual([])
  } finally { server.stop(true) }
})

it('disconnects stalled HTTP error bodies while preserving the mapped error', async () => {
  for (const entry of entries) for (const [status, message] of [[401, 're-authenticate'], [429, 'retry later'], [503, 'temporarily unavailable']] as const) {
    let disconnected!: () => void
    const closed = new Promise<void>((resolve) => { disconnected = resolve })
    const server = createServer((_request, response) => { response.on('close', disconnected); response.writeHead(status); response.write('partial') })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('missing fixture address')
    try {
      const replies = await exchange(entry, [{ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'knowman://items/12345678-1234-4234-8234-123456789abc/content', _meta: modernMeta } }], `http://127.0.0.1:${address.port}`, 'stdio-test-key', async () => { await Promise.race([closed, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('upstream remained open')), 3000))]) })
      expect(replies[0].error.message).toContain(message)
      await Promise.race([closed, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('upstream remained open')), 3000))])
    } finally { server.closeAllConnections(); server.close() }
  }
}, 30000)

it('forwards item pages through the authenticated local MCP endpoint in source and build', async () => {
  const uri = 'knowman://items/12345678-1234-4234-8234-123456789abc/content'
  const next = `${uri}?cursor=signed-token`
  const seen: Array<{ path: string; auth: string | null; uri: string }> = []
  const mock = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(request) {
    const payload = await request.json() as { params: { uri: string } }
    seen.push({ path: new URL(request.url).pathname, auth: request.headers.get('authorization'), uri: payload.params.uri })
    if (['missing', 'foreign', 'revoked', 'invalid'].some((reason) => payload.params.uri.includes(reason))) return Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Item not found' } })
    return Response.json({ jsonrpc: '2.0', id: 1, result: { contents: [{ uri: payload.params.uri, mimeType: 'text/plain', text: payload.params.uri === uri ? '😀' : 'Türkçe' }], ...(payload.params.uri === uri ? { _meta: { 'knowman/nextUri': next, 'io.modelcontextprotocol/serverInfo': { name: 'hosted', version: 'remote' }, extra: 'untrusted' } } : {}) } })
  } })
  try {
    for (const entry of entries) {
      const responses = await exchange(entry, [
        { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri, _meta: modernMeta } },
        { jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: next, _meta: modernMeta } },
        { jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: `${uri}?cursor=missing`, _meta: modernMeta } },
        ...['foreign', 'revoked', 'invalid'].map((reason, index) => ({ jsonrpc: '2.0', id: 4 + index, method: 'resources/read', params: { uri: `${uri}?cursor=${reason}`, _meta: modernMeta } })),
      ], `http://127.0.0.1:${mock.port}`)
      expect(responses[0].result.contents[0].text + responses[1].result.contents[0].text).toBe('😀Türkçe')
      expect(responses[0].result._meta['knowman/nextUri']).toBe(next)
      expect(responses[0].result._meta['io.modelcontextprotocol/serverInfo'].version).toBe(pkg.version)
      expect(responses[0].result._meta.extra).toBeUndefined()
      expect(responses[2].error).toEqual({ code: -32602, message: 'Item not found', data: { uri: `${uri}?cursor=missing` } })
      for (const [index, reason] of ['foreign', 'revoked', 'invalid'].entries()) {
        expect(responses[index + 3].error).toEqual({ code: -32602, message: 'Item not found', data: { uri: `${uri}?cursor=${reason}` } })
      }
    }
    expect(seen).toHaveLength(12)
    expect(seen.every((call) => call.path === '/mcp' && call.auth === 'Bearer stdio-test-key')).toBe(true)
  } finally { mock.stop(true) }
})

it('rejects non-item URIs locally without making upstream requests', async () => {
  let hits = 0
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch() { hits++; return Response.json({ result: { contents: [] } }) } })
  const uri = 'knowman://items/12345678-1234-4234-8234-123456789abc/content'
  const invalid = ['https://example.com/private', 'file:///private', `${uri}#fragment`, `${uri}?foo=x`, `${uri}?cursor=x&foo=y`, `${uri}?cursor=`, uri.replace('abc', 'ABC'), uri.replace('/content', '/other')]
  try {
    for (const entry of entries) {
      const responses = await exchange(entry, invalid.map((value, index) => ({ jsonrpc: '2.0', id: index + 1, method: 'resources/read', params: { uri: value, _meta: modernMeta } })), `http://127.0.0.1:${server.port}`)
      for (const response of responses) expect(response.error.message).toBe('Skill not found')
    }
    expect(hits).toBe(0)
  } finally { server.stop(true) }
})

it('cancels and times out stalled response bodies over source and built stdio', async () => {
  const uri = 'knowman://items/12345678-1234-4234-8234-123456789abc/content'
  await Promise.all(entries.flatMap((entry) => [true, false].map(async (cancel) => {
    let started!: () => void
    let disconnected!: () => void
    const received = new Promise<void>((resolve) => { started = resolve })
    const closed = new Promise<void>((resolve) => { disconnected = resolve })
    const server = createServer((_request, response) => {
      response.on('close', disconnected)
      response.writeHead(200, { 'content-type': 'application/json' })
      response.write('{')
      started()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('missing fixture address')
    const child = spawn(entry.command, entry.args, { cwd, env: { ...process.env, KNOWMAN_API_KEY: 'stdio-test-key', KNOWMAN_API_URL: `http://127.0.0.1:${address.port}` }, stdio: ['pipe', 'pipe', 'pipe'] })
    const replies: any[] = []
    const lines = createInterface({ input: child.stdout })
    lines.on('line', (line) => { try { replies.push(JSON.parse(line)) } catch {} })
    try {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 19, method: 'resources/read', params: { uri, _meta: modernMeta } })}\n`)
      await received
      const start = Date.now()
      if (cancel) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 19, reason: 'stop' } })}\n`)
      await Promise.race([closed, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`upstream not disconnected: ${entry.command} ${cancel ? 'cancel' : 'deadline'}`)), cancel ? 5000 : 35000))])
      if (!cancel) expect(Date.now() - start).toBeGreaterThanOrEqual(28000)
      await new Promise((resolve) => setTimeout(resolve, 200))
      if (cancel) expect(replies.filter((reply) => reply.id === 19 && reply.result)).toHaveLength(0)
      else expect(replies.find((reply) => reply.id === 19)?.error).toBeDefined()
    } finally { child.kill(); server.closeAllConnections(); server.close(); lines.close() }
  })))
}, 45000)

it('links truncated tool results in modern stdio while legacy text stays identical', async () => {
  const id = '12345678-1234-4234-8234-123456789abc'
  const item = { id, title: 'Example', url: 'https://example.com', author: null, createdAt: '2026-01-01T00:00:00Z', location: 'kb', tags: [], content: 'x'.repeat(20001) }
  const mock = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch(request) {
    if (new URL(request.url).pathname !== `/api/v1/items/${id}` || request.headers.get('authorization') !== 'Bearer stdio-test-key') return new Response('', { status: 404 })
    return Response.json({ success: true, data: { item } })
  } })
  try {
    for (const entry of entries) {
      const call = { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'kb_get_item', arguments: { id } } }
      const modern = await exchange(entry, [{ ...call, params: { ...call.params, _meta: modernMeta } }], `http://127.0.0.1:${mock.port}`)
      const legacy = await exchange(entry, [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
        { jsonrpc: '2.0', method: 'notifications/initialized', params: {} }, call,
      ], `http://127.0.0.1:${mock.port}`)
      const result = modern[0].result
      expect(result.isError ? result.content[0].text : null).toBeNull()
      expect(result.content[0].text).toBe(legacy[2].result.content[0].text)
      expect(legacy[2].result.content).toHaveLength(1)
      expect(result.content[1]).toEqual({ type: 'resource_link', uri: `knowman://items/${id}/content`, name: 'item-content', mimeType: 'text/plain' })
      expect(result.structuredContent.resourceUri).toBe(result.content[1].uri)
      expect(result.structuredContent.content).toHaveLength(20000)
    }
  } finally { mock.stop(true) }
})
