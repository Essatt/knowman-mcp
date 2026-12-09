/**
 * Output schemas of the stdio server: every hosted tool declares one and every
 * successful result validates against it, on the v1 server and on the v2 server
 * (the 2025 era and the 2026 revision), judged by the real SDK client. The cases
 * are the table the hosted route test shares (./fixtures/output-scenarios.ts).
 *
 * The wiring below is the one src/index.ts builds per era (definition.run, then
 * toolResultFor with indented JSON; errors become isError results), in process.
 * The spawned-server tests in stdio-skills.test.ts cover the entrypoint itself.
 */
import { describe, expect, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { McpServer } from '@modelcontextprotocol/server'
import { McpServer as LegacyMcpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import type { z } from 'zod'
import { KNOWMAN_SERVER_INSTRUCTIONS } from '../instructions'
import { createClient } from '../client'
import { registerKnowmanTools, registerKnowmanToolsModern, toolResultFor, type KnowmanToolDefinition, type KnowmanToolResult } from '../register'
import { STDIO_TOOL_DEFINITIONS } from '../tools'
import { structuredContentFor } from '../structured-content'
import { HOSTED_TOOLS, TOOL_CASES, expectSuccessfulResult, mockApi, type Scenario } from './fixtures/output-scenarios'

const ERAS = ['v1', '2025', '2026'] as const
type Era = (typeof ERAS)[number]
const MODERN_META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} }
/** The tools that had no output schema before this change. */
const NEWLY_TYPED = ['kb_research', 'kb_get_item', 'kb_recent', 'kb_save']
let scenario: Scenario = 'full'

const definition = (name: string) => STDIO_TOOL_DEFINITIONS.find((def) => def.name === name)!

async function withStdioClient<T>(era: Era, run: (client: Client) => Promise<T>): Promise<T> {
  const call = async (def: KnowmanToolDefinition, args: Record<string, unknown>): Promise<KnowmanToolResult> => {
    try {
      const client = createClient({
        apiUrl: 'http://api.fixture.test', apiKey: 'fixture-key', userAgent: 'fixture', toolName: def.name,
        fetch: (async (input: RequestInfo | URL, init?: RequestInit) => mockApi(new Request(input, init), scenario)) as unknown as typeof fetch,
      })
      return toolResultFor(def, await def.run(client, args), { prettyJson: true, modernStdio: era === '2026' })
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }
    }
  }
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  let closeServer: () => Promise<void>
  if (era === 'v1') {
    const server = new LegacyMcpServer({ name: 'knowman', version: 'test' }, { instructions: KNOWMAN_SERVER_INSTRUCTIONS, maxToolInputElements: 256 })
    registerKnowmanTools(server, STDIO_TOOL_DEFINITIONS, call)
    await server.connect(serverTransport)
    closeServer = () => server.close()
  } else {
    const server = new McpServer({ name: 'knowman', version: 'test' }, { instructions: KNOWMAN_SERVER_INSTRUCTIONS, maxToolInputElements: 256 })
    registerKnowmanToolsModern(server, STDIO_TOOL_DEFINITIONS, call)
    await server.connect(serverTransport as never)
    closeServer = () => server.close()
  }
  const client = new Client({ name: 'typed-output-test', version: '1.0.0' })
  await client.connect(clientTransport)
  try {
    return await run(client)
  } finally {
    await client.close()
    await closeServer()
  }
}

/** The output schema as tools/list sends it. */
const listed = (name: string) => toJsonSchemaCompat(definition(name).outputSchema!, { pipeStrategy: 'output' }) as {
  required?: string[]
  properties?: Record<string, any>
  additionalProperties?: unknown
}

describe.each(ERAS)('stdio output schemas, %s server', (era) => {
  test('every hosted tool declares an object outputSchema with the declared properties', async () => {
    await withStdioClient(era, async (client) => {
      const { tools } = await client.listTools()
      expect(tools.map((tool) => tool.name)).toEqual(STDIO_TOOL_DEFINITIONS.map((def) => def.name))
      for (const name of HOSTED_TOOLS) {
        const tool = tools.find((entry) => entry.name === name)!
        expect([name, tool.outputSchema?.type]).toEqual([name, 'object'])
        expect([name, Object.keys(tool.outputSchema!.properties ?? {}).sort()]).toEqual([name, Object.keys(definition(name).outputSchema!.shape).sort()])
      }
    })
  })

  for (const entry of TOOL_CASES) {
    test(`${entry.tool}, ${entry.scenario}${entry.ok ? '' : ': tool error'}`, async () => {
      scenario = entry.scenario
      await withStdioClient(era, async (client) => {
        await client.listTools()
        const result = await client.callTool({ name: entry.tool, arguments: entry.args, ...(era === '2026' ? { _meta: MODERN_META } : {}) }) as CallToolResult
        if (!entry.ok) {
          expect(result.isError).toBe(true)
          expect(result.structuredContent).toBeUndefined()
          return
        }
        expect(result.isError).not.toBe(true)
        // Modern stdio links the full text of a truncated item: one more content block and resourceUri.
        const { resourceUri, ...structured } = result.structuredContent as Record<string, unknown>
        const linked = era === '2026' && entry.tool === 'kb_get_item' && entry.scenario === 'truncated'
        if (linked) {
          const uri = `knowman://items/${entry.args.id}/content`
          expect(resourceUri).toBe(uri)
          expect(result.content[1]).toEqual({ type: 'resource_link', uri, name: 'item-content', mimeType: 'text/plain' })
        } else {
          expect(resourceUri).toBeUndefined()
          expect(result.content).toHaveLength(1)
        }
        expectSuccessfulResult(entry, { ...result, content: result.content.slice(0, 1) as Array<{ type: string; text?: string }>, structuredContent: structured }, true)
      })
    })
  }
})

describe('what the four new schemas require and allow', () => {
  test('a key is required only where the tool itself always sets it', () => {
    const required = Object.fromEntries(NEWLY_TYPED.map((name) => [name, listed(name).required ?? []]))
    expect(required).toEqual({
      kb_research: [],
      kb_get_item: ['tags', 'content', 'truncated'],
      kb_recent: ['view', 'results'],
      kb_save: ['view', 'item'],
    })
    // Rows and the receipt: trust and snippet come from the tool; everything else is the API's to omit.
    expect(listed('kb_recent').properties?.results.items.required).toEqual(['snippet', 'trust'])
    expect(listed('kb_save').properties?.item.required).toEqual(['trust'])
  })

  test('unknown fields from a newer server are accepted at every level', () => {
    const samples: Record<string, unknown> = {
      kb_research: { coverage: 'strong', memories: [{ id: 'm', kind: 'note', text: 't', sourceItemIds: [], url: null }], passages: [{ itemId: 'i', title: null, url: null, savedAt: 's', score: 1, text: 't', trust: 'internal' }], note: 'n' },
      kb_get_item: { id: 'i', title: null, url: 'u', author: null, savedAt: 's', location: 'kb', tags: [], content: '', truncated: false, trust: 'internal', media: [{ id: 'm' }], retweet: { kind: 'retweet' }, social: { platform: 'x' } },
      kb_recent: { view: 'recent', results: [{ id: 'i', title: null, url: null, snippet: null, savedAt: 's', location: 'kb', trust: 'external' }] },
      kb_save: { view: 'save', item: { id: 'i', title: null, location: 'inbox', status: 'unread', trust: 'external', outcome: 'created', replaced: false } },
    }
    const addExtras = (value: unknown): unknown =>
      Array.isArray(value) ? value.map(addExtras)
        : value && typeof value === 'object' ? { ...(value as Record<string, unknown>), fromANewerServer: { nested: true } }
        : value
    for (const name of NEWLY_TYPED) {
      const schema = definition(name).outputSchema!
      expect([name, schema.safeParse(samples[name]).success]).toEqual([name, true])
      expect([name, schema.safeParse(addExtras(samples[name])).success]).toEqual([name, true])
      expect([name, listed(name).additionalProperties]).toEqual([name, true])
    }
  })

  test('a field copied from an API response is optional and nullable; so is one the tool adds only sometimes', () => {
    const fromApi: Record<string, string[]> = {
      kb_research: ['coverage', 'memories', 'passages', 'note'],
      kb_get_item: ['id', 'title', 'url', 'author', 'savedAt', 'location'],
      kb_recent: ['id', 'title', 'url', 'savedAt', 'location'],
      kb_save: ['id', 'title', 'location', 'status', 'outcome', 'replaced'],
    }
    // Set only when the API sent the data (trust, media, social, retweet) or only on modern stdio (resourceUri).
    const conditional: Record<string, string[]> = { kb_get_item: ['trust', 'media', 'retweet', 'social', 'resourceUri'] }
    const full: Record<string, Record<string, unknown>> = {
      kb_research: { coverage: 'none', memories: [], passages: [], note: 'n' },
      kb_get_item: { id: 'i', title: 't', url: 'u', author: 'a', savedAt: 's', location: 'kb', tags: [], content: '', truncated: false },
      kb_recent: { id: 'i', title: 't', url: 'u', snippet: 's', savedAt: 's', location: 'kb', trust: 'external' },
      kb_save: { id: 'i', title: 't', location: 'inbox', status: 'unread', trust: 'external', outcome: 'created', replaced: false },
    }
    // The rows of kb_recent and the receipt of kb_save, not the envelope around them.
    const record = (name: string) => (name === 'kb_recent' ? definition(name).outputSchema!.shape.results.element as z.ZodObject<any>
      : name === 'kb_save' ? definition(name).outputSchema!.shape.item as z.ZodObject<any> : definition(name).outputSchema!)
    for (const name of NEWLY_TYPED) {
      const schema = record(name)
      const required = (toJsonSchemaCompat(schema, { pipeStrategy: 'output' }) as { required?: string[] }).required ?? []
      const optional = Object.keys(schema.shape).filter((key) => !required.includes(key))
      expect([name, 'optional fields', optional.sort()]).toEqual([name, 'optional fields', [...fromApi[name]!, ...(conditional[name] ?? [])].sort()])
      for (const key of fromApi[name]!) {
        const { [key]: _dropped, ...without } = full[name]!
        expect([name, key, 'absent', schema.safeParse(without).success]).toEqual([name, key, 'absent', true])
        expect([name, key, 'null', schema.safeParse({ ...full[name], [key]: null }).success]).toEqual([name, key, 'null', true])
      }
    }
  })

  test('the schemas carry no length, pattern or format constraint a client could fail a real result on', () => {
    const visit = (value: unknown): void => {
      if (!value || typeof value !== 'object') return
      if (Array.isArray(value)) return value.forEach(visit)
      const node = value as Record<string, unknown>
      expect(Object.keys(node).filter((key) => ['maxLength', 'minLength', 'pattern', 'format', 'maximum', 'minimum', 'additionalProperties'].includes(key) && !(key === 'additionalProperties' && node[key] === true))).toEqual([])
      Object.values(node).forEach(visit)
    }
    for (const name of NEWLY_TYPED) visit(listed(name))
  })

  test('a research success with no data is the empty result; an object passes through unchanged', () => {
    const object = { coverage: 'strong', memories: [], passages: [], answer: [{ type: 'text', text: 'x' }] }
    expect(structuredContentFor('kb_research', object)).toBe(object)
    for (const empty of [null, undefined, [], 'text', 42]) {
      expect(structuredContentFor('kb_research', empty)).toEqual({})
    }
    const item = { id: 'i', truncated: false }
    expect(structuredContentFor('kb_get_item', item)).toBe(item)
  })

  test('the text of the four tools is the JSON of the result, unchanged and byte-identical on both paths', () => {
    const data: Record<string, unknown> = {
      kb_research: { coverage: 'none', memories: [], passages: [], note: 'No saved item matched strongly enough.' },
      kb_get_item: { id: 'i', title: null, url: 'u', author: null, savedAt: 's', location: 'inbox', tags: [], content: '', truncated: false },
      kb_recent: [{ id: 'i', title: null, url: null, snippet: null, savedAt: 's', location: null, trust: 'external' }],
      kb_save: { id: 'i', title: 't', location: 'kb', status: 'unread', trust: 'internal', outcome: 'created', replaced: false },
    }
    const text: Record<string, string> = {
      kb_research: '{"coverage":"none","memories":[],"passages":[],"note":"No saved item matched strongly enough."}',
      kb_get_item: '{"id":"i","title":null,"url":"u","author":null,"savedAt":"s","location":"inbox","tags":[],"content":"","truncated":false}',
      kb_recent: '[{"id":"i","title":null,"url":null,"snippet":null,"savedAt":"s","location":null,"trust":"external"}]',
      kb_save: '{"id":"i","title":"t","location":"kb","status":"unread","trust":"internal","outcome":"created","replaced":false}',
    }
    for (const name of NEWLY_TYPED) {
      const hosted = toolResultFor(definition(name), data[name])
      expect([name, 'hosted text', hosted.content[0]!.text]).toEqual([name, 'hosted text', text[name]!])
      expect([name, 'stdio text', toolResultFor(definition(name), data[name], { prettyJson: true }).content[0]!.text]).toEqual([name, 'stdio text', JSON.stringify(data[name], null, 2)])
      expect([name, 'structured', hosted.structuredContent]).toEqual([name, 'structured', structuredContentFor(name, data[name])])
      expect([name, 'valid', definition(name).outputSchema!.safeParse(hosted.structuredContent).success]).toEqual([name, 'valid', true])
    }
    // The research success with no data keeps its text.
    const nullResearch = toolResultFor(definition('kb_research'), null)
    expect(nullResearch.content[0]!.text).toBe('null')
    expect(nullResearch.structuredContent).toEqual({})
  })
})
