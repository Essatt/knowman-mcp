import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createClient } from '../client'
import { registerKnowmanTools, toolResultFor } from '../register'
import { TOOL_DEFINITIONS } from '../tools'
import { redactSecret } from '../redact'

const scenario = process.env.GUIDANCE_SCENARIO
const fetchMock = (async () => {
  if (scenario === 'timeout') throw new DOMException('timed out', 'TimeoutError')
  if (scenario === 'malformed') return new Response('bad', { status: 200 })
  if (scenario === 'unauthorized') return new Response('', { status: 401 })
  if (scenario === 'highlight') return new Response('', { status: 403 })
  if (scenario === 'throttle') return new Response('', { status: 429, headers: { 'Retry-After': '999999999999999999999999' } })
  return Response.json({ success: true, data: { items: [], nextCursor: 'same', hasMore: true } })
}) as unknown as typeof fetch
const client = createClient({ apiUrl: 'http://example.invalid', apiKey: 'test', userAgent: 'test', fetch: fetchMock, timeoutMs: 30000 })
const server = new McpServer({ name: 'guidance-fixture', version: '1.0.0' })
registerKnowmanTools(server, TOOL_DEFINITIONS, async (def, args) => {
  try {
    if (scenario === 'private') throw new Error('private data sentinel')
    return toolResultFor(def, await def.run(client, args))
  } catch (error) {
    return { isError: true, content: [{ type: 'text' as const, text: redactSecret(error instanceof Error ? error.message : String(error), 'test') }] }
  }
})
await server.connect(new StdioServerTransport())
