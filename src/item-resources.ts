import { McpServer, ProtocolError, ProtocolErrorCode, ResourceNotFoundError, type ReadResourceRequest, type ServerContext } from '@modelcontextprotocol/server'
import { readBundledSkillResource, SKILL_NOT_FOUND } from './skills'
import { apiEndpoint } from './client'

type Config = { apiUrl: string; apiKey: string }
const ITEM_URI = /^knowman:\/\/items\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/content(?:\?cursor=[A-Za-z0-9_.-]{1,4096})?$/

export async function readItemResource(uri: string, config: Config, signal: AbortSignal) {
  let message = 'Item resource temporarily unavailable. Please retry later.'
  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(), 30000)
  try {
    const apiKey = config.apiKey
    if (!apiKey || uri.includes(apiKey)) throw new Error('Invalid resource URI')
    const requestSignal = AbortSignal.any([signal, deadline.signal])
    const response = await fetch(apiEndpoint(config.apiUrl, '/mcp'), {
      method: 'POST', redirect: 'error',
      signal: requestSignal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2026-07-28',
        'Mcp-Method': 'resources/read',
        'Mcp-Name': `=?base64?${Buffer.from(uri).toString('base64')}?=`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } } }),
    })
    if (response.status === 401) message = 'Please re-authenticate to read this item.'
    if (response.status === 429) message = 'Rate limited. Please retry later.'
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error('HTTP error')
    }
    const reader = response.body?.getReader()
    if (!reader) throw new Error('Missing response body')
    const abort = () => { void reader.cancel().catch(() => {}) }
    requestSignal.addEventListener('abort', abort, { once: true })
    let text = ''
    try {
      const decoder = new TextDecoder()
      while (true) {
        if (requestSignal.aborted) throw new Error('Request aborted')
        const chunk = await reader.read()
        if (requestSignal.aborted) throw new Error('Request aborted')
        if (chunk.done) break
        text += decoder.decode(chunk.value, { stream: true })
      }
      text += decoder.decode()
    } finally {
      requestSignal.removeEventListener('abort', abort)
      reader.releaseLock()
    }
    const body = JSON.parse(text) as { result?: { contents: Array<{ uri: string; mimeType?: string; text: string }>; _meta?: Record<string, unknown> }; error?: { code?: number; message?: string } }
    if (body.error?.code === -32602 && body.error.message === 'Item not found') return null
    if (body.error?.code === -32603 && body.error.message === 'Request limit reached. Please try again later.') message = 'Rate limited. Please retry later.'
    if (!body.result || !Array.isArray(body.result.contents) || !body.result.contents.every((content) => typeof content.uri === 'string' && typeof content.text === 'string')) throw new Error('Invalid response')
    const nextUri = body.result._meta?.['knowman/nextUri']
    return { contents: body.result.contents, ...(nextUri === undefined ? {} : { _meta: { 'knowman/nextUri': nextUri } }), ttlMs: 0, cacheScope: 'private' as const }
  } catch {
    throw new ProtocolError(ProtocolErrorCode.InternalError, message)
  } finally {
    clearTimeout(timer)
  }
}

export function registerStdioResourceReader(server: McpServer, config: Config): void {
  server.server.setRequestHandler('resources/read', async ({ params }: ReadResourceRequest, ctx: ServerContext) => {
    const apiKey = config.apiKey
    if (!apiKey || params.uri.includes(apiKey)) throw new ProtocolError(ProtocolErrorCode.InvalidParams, 'Invalid resource URI')
    if (/^skill:/i.test(params.uri)) {
      const result = readBundledSkillResource(params.uri)
      if (!result) throw new ProtocolError(ProtocolErrorCode.InvalidParams, SKILL_NOT_FOUND)
      return result
    }
    if (!ITEM_URI.test(params.uri)) throw new ProtocolError(ProtocolErrorCode.InvalidParams, SKILL_NOT_FOUND)
    const result = await readItemResource(params.uri, config, ctx.mcpReq.signal)
    if (!result) throw new ResourceNotFoundError(params.uri, 'Item not found')
    return result
  })
}
