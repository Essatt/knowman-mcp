/**
 * Founder decision 2026-12-08: an AI assistant using the connector (hosted and
 * stdio MCP) does not read Archive items by default, and can when the user
 * explicitly asks. The default lives in the MCP tool layer: every read tool
 * sends the archive exclusion with its REST call, so the API filters inside the
 * query. The REST default (no parameter) is unchanged; that is proven on a real
 * database in packages/api/src/__tests__/integration/mcp-archive-default.integration.test.ts.
 */
import { describe, expect, it } from 'bun:test'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import type { z } from 'zod'
import { createClient, type KnowmanClient } from '../client'
import { KNOWMAN_SERVER_INSTRUCTIONS } from '../instructions'
import { toolResultFor } from '../register'
import {
  getItemsInput,
  highlightsInput,
  kbGetItems,
  kbHighlights,
  kbSearch,
  kbTaxonomy,
  searchInput,
  taxonomyInput,
} from '../search-tools'
import { STDIO_TOOL_DEFINITIONS, saveOutput, TOOL_DEFINITIONS } from '../tools'

const HELP = 'Set only when the user explicitly asks to include archived items.'
const ID = '3c000000-0000-4000-8000-000000000711'
const OTHER = '3c000000-0000-4000-8000-000000000712'

type Call = { method: string; path: string; query: URLSearchParams; body: unknown }

const REST: Record<string, (call: Call) => unknown> = {
  'POST /api/v1/research': () => ({ coverage: 'none', memories: [], passages: [] }),
  'POST /api/v1/ask': () => ({
    answer: 'A',
    citations: [],
    chunkContext: [],
    costUsd: 0,
    modelTier: 'fast',
  }),
  'GET /api/v1/items': () => ({ items: [], nextCursor: null, hasMore: false }),
  'GET /api/v1/search': () => ({ hits: [], meta: { appliedMode: 'keyword' } }),
  'GET /api/v1/items/facets': () => ({}),
  'GET /api/v1/items/count': () => ({ total: 0, totalIsLowerBound: false }),
  'GET /api/v1/highlights': () => ({ items: [], nextCursor: null, hasMore: false }),
  'GET /api/v1/items/details': () => ({ items: [], missing: [] }),
  'GET /api/v1/memories': () => ({ memories: [], nextCursor: null, hasMore: false }),
}

/** A client whose REST calls are recorded and answered by `REST` (or by an `answer` for its path). */
function stub(...answers: Array<{ path: string; data: unknown }>) {
  const calls: Call[] = []
  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const call = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      query: url.searchParams,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    }
    calls.push(call)
    const data =
      answers.find((answer) => answer.path === url.pathname)?.data ??
      REST[`${call.method} ${url.pathname}`]?.(call)
    if (data === undefined) throw new Error(`unexpected request ${call.method} ${url.pathname}`)
    return new Response(JSON.stringify({ success: true, data }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }) as unknown as typeof fetch
  const client = createClient({
    apiUrl: 'https://api.test',
    apiKey: 'km_t',
    userAgent: 'knowman-test',
    fetch: fetchStub,
  })
  return { calls, client }
}

const definition = (name: string) => {
  const def = TOOL_DEFINITIONS.find((tool) => tool.name === name)
  if (!def) throw new Error(`no tool ${name}`)
  return def
}
const run = (client: KnowmanClient, name: string, input: unknown) =>
  definition(name).run(client, input)
const only = (calls: Call[], path: string) => {
  const matching = calls.filter((call) => call.path === path)
  if (matching.length !== 1) throw new Error(`expected one call to ${path}, got ${matching.length}`)
  return matching[0]!
}

describe('every read tool except kb_get_item, kb_search and kb_taxonomy has includeArchived (default false)', () => {
  it('declares the typed input with the founder help text on the wire', () => {
    for (const name of [
      'kb_research',
      'kb_highlights',
      'kb_get_items',
      'kb_recent',
      'kb_ask',
      'kb_memories',
    ]) {
      const schema = toJsonSchemaCompat(definition(name).inputSchema as z.AnyZodObject, {
        pipeStrategy: 'input',
      }) as {
        properties: Record<string, { type?: string; default?: unknown; description?: string }>
      }
      expect(schema.properties.includeArchived?.type).toBe('boolean')
      expect(schema.properties.includeArchived?.default).toBe(false)
      expect(schema.properties.includeArchived?.description).toBe(HELP)
    }
  })

  it('parses an omitted includeArchived as false and refuses non-booleans', () => {
    const inputs = {
      kb_research: definition('kb_research').inputSchema,
      kb_highlights: highlightsInput,
      kb_get_items: getItemsInput,
      kb_recent: definition('kb_recent').inputSchema,
      kb_ask: definition('kb_ask').inputSchema,
      kb_memories: definition('kb_memories').inputSchema,
    }
    for (const [name, input] of Object.entries(inputs)) {
      const shape = (input as z.AnyZodObject).shape as Record<string, z.ZodTypeAny>
      expect(shape.includeArchived?.safeParse(undefined).data).toBe(false)
      expect(shape.includeArchived?.safeParse('true').success).toBe(false)
      expect(shape.includeArchived?.description).toBe(HELP)
      expect(shape.includeArchived, name).toBeDefined()
    }
    // kb_search and kb_taxonomy opt in with location archive; kb_get_item always reads one named item.
    expect(
      (searchInput.shape as Record<string, z.ZodTypeAny | undefined>).includeArchived,
    ).toBeUndefined()
    expect(
      (taxonomyInput.shape as Record<string, z.ZodTypeAny | undefined>).includeArchived,
    ).toBeUndefined()
    expect(
      (definition('kb_get_item').inputSchema.shape as Record<string, z.ZodTypeAny | undefined>)
        .includeArchived,
    ).toBeUndefined()
  })

  it('kb_search and kb_taxonomy treat location archive as the explicit opt-in', () => {
    for (const input of [searchInput, taxonomyInput]) {
      expect(input.shape.location.description).toContain('archive')
      expect(input.shape.location.description).toContain(HELP)
    }
  })
})

describe('kb_search and kb_taxonomy leave Archive items out unless location names the Archive', () => {
  it('kb_search exact listing, ranked keyword, semantic and hybrid send excludeArchived', async () => {
    const inputs = [
      {},
      { mode: 'exact' },
      { query: 'robots' },
      { query: 'robots', mode: 'keyword' },
      { query: 'robots', mode: 'semantic' },
      { query: 'robots', mode: 'hybrid' },
    ] as const
    for (const input of inputs) {
      const { calls, client } = stub()
      await kbSearch(client, input)
      const call = only(calls, 'query' in input && input.query ? '/api/v1/search' : '/api/v1/items')
      expect(call.query.get('excludeArchived')).toBe('true')
    }
  })

  it('kb_search with an explicit location sends no archive exclusion', async () => {
    for (const location of ['inbox', 'kb', 'archive'] as const) {
      for (const extra of [{}, { query: 'robots', mode: 'keyword' }] as const) {
        const { calls, client } = stub()
        await kbSearch(client, { location, ...extra })
        expect(
          only(calls, extra.query ? '/api/v1/search' : '/api/v1/items').query.has(
            'excludeArchived',
          ),
        ).toBe(false)
      }
    }
  })

  it('kb_search keeps the exclusion on the next cursor page and binds the cursor to it', async () => {
    const page = {
      items: [
        {
          id: ID,
          title: 't',
          url: 'https://example.test',
          createdAt: '2026-01-01T00:00:00.000Z',
          location: 'inbox',
          trust: 'external',
          rowCursor: 'rest-cursor',
        },
      ],
      hasMore: true,
      nextCursor: 'rest-next',
    }
    const { calls, client } = stub({ path: '/api/v1/items', data: page })
    const first = await kbSearch(client, { limit: 1 })
    expect(first.page.hasMore).toBe(true)
    expect(first.page.nextCursor).toEqual(expect.any(String))

    await kbSearch(client, { limit: 1, cursor: first.page.nextCursor! })
    const next = calls.filter((call) => call.path === '/api/v1/items')[1]!
    expect(next.query.get('excludeArchived')).toBe('true')
    expect(next.query.get('cursor')).toBe('rest-next')

    // A cursor minted without the Archive is not a continuation of an Archive search.
    await expect(
      kbSearch(client, { limit: 1, location: 'archive', cursor: first.page.nextCursor! }),
    ).rejects.toThrow(/different search/)
  })

  it('the item lookup of a ranked page carries the same exclusion, and none with a named location', async () => {
    for (const location of [undefined, 'archive'] as const) {
      const { calls, client } = stub({
        path: '/api/v1/search',
        data: {
          hits: [
            {
              id: ID,
              title: 'Robots',
              url: 'https://example.test/robots',
              createdAt: '2026-01-01T00:00:00.000Z',
            },
          ],
          hasMore: false,
        },
      })
      await kbSearch(client, { query: 'robots', ...(location ? { location } : {}) })
      for (const path of ['/api/v1/search', '/api/v1/items']) {
        expect(only(calls, path).query.get('excludeArchived'), `${path} ${location}`).toBe(
          location ? null : 'true',
        )
      }
    }
  })

  it('kb_taxonomy counts with the exclusion, and without it when location is archive', async () => {
    const excluded = stub()
    await kbTaxonomy(excluded.client, {})
    for (const path of ['/api/v1/items/facets', '/api/v1/items/count']) {
      expect(only(excluded.calls, path).query.get('excludeArchived')).toBe('true')
    }
    const explicit = stub()
    await kbTaxonomy(explicit.client, { location: 'archive' })
    for (const path of ['/api/v1/items/facets', '/api/v1/items/count']) {
      expect(only(explicit.calls, path).query.has('excludeArchived')).toBe(false)
    }
  })
})

describe('includeArchived tools send the archive exclusion by default and not when set', () => {
  it('kb_research', async () => {
    const excluded = stub()
    await run(excluded.client, 'kb_research', { question: 'pricing' })
    expect(only(excluded.calls, '/api/v1/research').body).toEqual({
      question: 'pricing',
      excludeArchived: true,
    })

    const included = stub()
    await run(included.client, 'kb_research', {
      question: 'pricing',
      max_passages: 5,
      includeArchived: true,
    })
    expect(only(included.calls, '/api/v1/research').body).toEqual({
      question: 'pricing',
      max_passages: 5,
    })
  })

  it('kb_recent', async () => {
    const excluded = stub()
    await run(excluded.client, 'kb_recent', {})
    expect(only(excluded.calls, '/api/v1/items').query.get('excludeArchived')).toBe('true')
    const included = stub()
    await run(included.client, 'kb_recent', { includeArchived: true })
    expect(only(included.calls, '/api/v1/items').query.has('excludeArchived')).toBe(false)
  })

  it('kb_highlights, also for one item id, and bound into the cursor', async () => {
    for (const input of [{}, { itemId: ID }]) {
      const excluded = stub()
      await kbHighlights(excluded.client, input)
      expect(only(excluded.calls, '/api/v1/highlights').query.get('excludeArchived')).toBe('true')
    }
    const included = stub()
    await kbHighlights(included.client, { includeArchived: true })
    expect(only(included.calls, '/api/v1/highlights').query.has('excludeArchived')).toBe(false)

    // The cursor is bound to the exclusion: it continues the same filtered listing
    // and is refused once includeArchived is set.
    const page = {
      items: [{ id: OTHER, itemId: ID, text: 'quote', createdAt: '2026-01-02T00:00:00.000Z' }],
      nextCursor: 'rest-next',
      hasMore: true,
    }
    const { calls, client } = stub({ path: '/api/v1/highlights', data: page })
    const first = await kbHighlights(client, { createdAfter: '2026-01-01' })
    expect(first.page.nextCursor).toEqual(expect.any(String))
    await kbHighlights(client, { createdAfter: '2026-01-01', cursor: first.page.nextCursor! })
    const next = calls[1]!
    expect(next.query.get('excludeArchived')).toBe('true')
    expect(next.query.get('cursor')).toBe('rest-next')
    await expect(
      kbHighlights(client, {
        createdAfter: '2026-01-01',
        includeArchived: true,
        cursor: first.page.nextCursor!,
      }),
    ).rejects.toThrow(/different search/)
  })

  it('kb_get_items names the archived ids instead of reporting them missing', async () => {
    const excluded = stub({
      path: '/api/v1/items/details',
      data: { items: [], missing: [], archived: [ID, OTHER] },
    })
    const result = (await kbGetItems(excluded.client, { ids: [ID, OTHER] })) as {
      missing: string[]
      notice?: string
    }
    expect(only(excluded.calls, '/api/v1/items/details').query.get('excludeArchived')).toBe('true')
    expect(result.missing).toEqual([])
    expect(result.notice).toContain(`${ID}, ${OTHER}`)
    expect(result.notice).toContain(HELP)

    const included = stub()
    await run(included.client, 'kb_get_items', { ids: [ID], includeArchived: true })
    expect(only(included.calls, '/api/v1/items/details').query.has('excludeArchived')).toBe(false)
  })
})

describe('kb_save reads nothing stored of a URL that stays in the Archive', () => {
  const url = 'https://example.test/archived'
  const item = { id: ID, title: 'Archived title', url, location: 'archive', status: 'unread' }
  const receipt = {
    id: ID,
    location: 'archive',
    trust: 'external',
    outcome: 'left_in_archive',
    replaced: true,
  }

  it.each([
    'left_in_archive',
    'restored_to_archive',
  ] as const)('outcome %s: the receipt keeps the id, the location and the outcome, in the result, the text and the structured content', async (outcome) => {
    const { client } = stub({ path: '/api/v1/items', data: { item, outcome, replaced: true } })
    const result = await run(client, 'kb_save', { url })
    expect(result).toEqual({ ...receipt, outcome })
    const rendered = toolResultFor(definition('kb_save'), result)
    expect(rendered.content[0]?.text).not.toContain('Archived title')
    expect(JSON.stringify(rendered.structuredContent)).not.toContain('Archived title')
    expect(rendered.structuredContent).toEqual({ view: 'save', item: { ...receipt, outcome } })
    // The declared output schema accepts the receipt (the servers validate results against it).
    expect(saveOutput.safeParse(rendered.structuredContent).success).toBe(true)
  })

  it('a re-save that moves the item out of the Archive returns the stored fields', async () => {
    const { client } = stub({
      path: '/api/v1/items',
      data: { item: { ...item, location: 'inbox' }, outcome: 'moved_to_inbox', replaced: true },
    })
    const result = await run(client, 'kb_save', { url })
    expect(result).toEqual({
      id: ID,
      title: 'Archived title',
      location: 'inbox',
      status: 'unread',
      trust: 'external',
      outcome: 'moved_to_inbox',
      replaced: true,
    })
  })

  it('a Knowledge Base request on the archived URL moves it and still reads nothing stored', async () => {
    const { client } = stub(
      { path: '/api/v1/items', data: { item, outcome: 'left_in_archive', replaced: true } },
      { path: `/api/v1/items/${ID}/kb-member`, data: {} },
    )
    const result = await run(client, 'kb_save', { url, location: 'kb' })
    expect(result).toEqual({ ...receipt, location: 'kb' })
  })
})

describe('stdio-only tools', () => {
  it('kb_ask folds the exclusion into sources, and sends no sources for one explicit item', async () => {
    for (const scope of ['all', 'kb', 'inbox']) {
      const excluded = stub()
      await run(excluded.client, 'kb_ask', { question: 'pricing', scope })
      const body = only(excluded.calls, '/api/v1/ask').body as {
        sources?: Record<string, unknown>
        itemId?: string
      }
      expect(body.sources?.excludeArchived).toBe(true)
    }
    const included = stub()
    await run(included.client, 'kb_ask', { question: 'pricing', includeArchived: true })
    const body = only(included.calls, '/api/v1/ask').body as { sources?: Record<string, unknown> }
    expect(body.sources && 'excludeArchived' in body.sources).toBe(false)
    const single = stub()
    await run(single.client, 'kb_ask', { question: 'pricing', itemId: ID })
    expect(
      (only(single.calls, '/api/v1/ask').body as { sources?: unknown }).sources,
    ).toBeUndefined()
  })

  it('kb_memories sends it as a query parameter', async () => {
    const excluded = stub()
    await run(excluded.client, 'kb_memories', {})
    expect(only(excluded.calls, '/api/v1/memories').query.get('excludeArchived')).toBe('true')
    const included = stub()
    await run(included.client, 'kb_memories', { includeArchived: true })
    expect(only(included.calls, '/api/v1/memories').query.has('excludeArchived')).toBe(false)
  })
})

describe('reading one item by an explicit id stays allowed', () => {
  it('kb_get_item sends no archive exclusion', async () => {
    const { calls, client } = stub({
      path: `/api/v1/items/${ID}`,
      data: {
        item: {
          id: ID,
          title: 'Archived',
          url: 'https://example.test',
          createdAt: '2026-01-01T00:00:00.000Z',
          location: 'archive',
          tags: [],
          content: 'text',
        },
      },
    })
    const item = (await run(client, 'kb_get_item', { id: ID })) as {
      location: string
      content: string
    }
    expect(item.location).toBe('archive')
    expect(item.content).toBe('text')
    const call = only(calls, `/api/v1/items/${ID}`)
    expect([...call.query.keys()].some((key) => /archive/i.test(key))).toBe(false)
  })
})

describe('tool text and server instructions state the rule', () => {
  it('no read tool says Archive is included', () => {
    for (const def of [...TOOL_DEFINITIONS, ...STDIO_TOOL_DEFINITIONS]) {
      expect(def.description).not.toContain('including Archive')
      if (['kb_search', 'kb_taxonomy'].includes(def.name)) {
        expect(def.description).toContain('Archive')
        expect(def.description).toContain('explicitly asks to include archived items')
      } else if (def.name !== 'kb_get_item' && def.name !== 'kb_save') {
        expect(def.description).toContain('Archive')
        expect(def.description).toContain('includeArchived')
      }
    }
  })

  it('server instructions tell the assistant to state the limit', () => {
    expect(KNOWMAN_SERVER_INSTRUCTIONS).toContain('Archive')
    expect(KNOWMAN_SERVER_INSTRUCTIONS).toContain('explicitly asks')
    expect(KNOWMAN_SERVER_INSTRUCTIONS.length).toBe(971)
  })
})
