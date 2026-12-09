import { describe, expect, test } from 'bun:test'

import { createClient } from '../client'
import { kbMemories, kbRecent, kbSearch, memoriesInput, recentInput, searchInput } from '../tools'

interface RecordedCall {
  url: string
  method: string
  headers: Record<string, string>
  body: string | null
}

type MockRoute = Response | ((call: RecordedCall) => Response | Promise<Response>)

type MockFetch = ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) & {
  preconnect?: (...args: never[]) => Promise<void>
}

function headersToObject(headers: Headers): Record<string, string> {
  const entries: Array<[string, string]> = []
  headers.forEach((value, key) => {
    entries.push([key, value])
  })
  return Object.fromEntries(entries)
}

function mockFetch(routes: MockRoute[]): { fetch: MockFetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = []
  const queue = [...routes]

  const fetchMock = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input)
      const headers = headersToObject(new Headers(init?.headers))
      const body = typeof init?.body === 'string' ? init.body : null

      calls.push({
        url,
        method: init?.method ?? 'GET',
        headers,
        body,
      })

      const route = queue.shift()
      if (route === undefined) {
        throw new Error(`unexpected fetch: ${init?.method ?? 'GET'} ${url}`)
      }

      if (typeof route === 'function') {
        return await route(calls[calls.length - 1] as RecordedCall)
      }

      return route.clone()
    },
    {
      preconnect: async () => undefined,
    },
  ) as MockFetch

  return { fetch: fetchMock, calls }
}

function jsonResponse(data: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json',
      ...headers,
    },
  })
}

function createTestClient(routes: MockRoute[], debugMessages: string[] = []) {
  const mock = mockFetch(routes)
  const client = createClient({
    apiUrl: 'https://api.knowman.io/',
    apiKey: 'paging-test-key',
    userAgent: 'knowman-mcp/0.1.0',
    fetch: mock.fetch as unknown as typeof fetch,
    debug: (message) => {
      debugMessages.push(message)
    },
  })

  return { client, calls: mock.calls, debugMessages }
}

const ROW_KEYS = ['id', 'location', 'savedAt', 'snippet', 'title', 'trust', 'url']
const MEMORY_KEYS = ['body', 'id', 'kind', 'project', 'title', 'updatedAt']

function sortedKeys(value: object): string[] {
  return Object.keys(value).sort()
}

describe('paging contract', () => {
  test('kb_search accepts limit 100, rejects 101, defaults offset to 0, and pages ranked results by offset', async () => {
    expect(searchInput.parse({ query: 'hello', limit: 100 }).limit).toBe(100)
    expect(() => searchInput.parse({ query: 'hello', limit: 101 })).toThrow()
    expect(searchInput.parse({ query: 'hello' }).offset).toBe(0)

    const { client, calls } = createTestClient([
      jsonResponse({
        success: true,
        data: {
          hits: [
            {
              id: 'hit-1',
              title: 'Hello world',
              url: 'https://example.com/hello',
              description: 'A saved page',
              createdAt: '2024-04-01T00:00:00.000Z',
              location: 'kb',
              trust: 'internal',
            },
          ],
          totalHits: 1,
        },
      }),
    ])

    const result = await kbSearch(client, { query: 'hello', limit: 100, offset: 20, fields: 'minimal' })

    expect(Array.isArray(result.items)).toBe(true)
    expect(result.items).toHaveLength(1)
    expect(sortedKeys(result.items[0] as object)).toEqual(
      ['host', 'id', 'location', 'savedAt', 'title', 'trust', 'url'],
    )
    expect(result.items[0]?.location).toBe('kb')
    expect(result.items[0]?.trust).toBe('internal')
    // one page short of limit: no next page
    expect(result.page.hasMore).toBe(false)

    const url = new URL(calls[0]?.url ?? '')
    expect(url.searchParams.get('offset')).toBe('20')
    expect(url.searchParams.get('limit')).toBe('100')
  })

  test('kb_recent pages via cursor and applies offset after collection', async () => {
    expect(recentInput.parse({ limit: 100 }).limit).toBe(100)
    expect(() => recentInput.parse({ limit: 101 })).toThrow()
    expect(recentInput.parse({}).offset).toBe(0)

    const item = (id: string) => ({
      id,
      title: `Item ${id}`,
      url: `https://example.com/${id}`,
      description: `Description ${id}`,
      createdAt: '2024-04-01T00:00:00.000Z',
      location: 'inbox',
      trust: 'external',
    })

    const { client, calls } = createTestClient([
      jsonResponse({ success: true, data: { items: [item('r1'), item('r2')], nextCursor: 'c1', hasMore: true } }),
      jsonResponse({ success: true, data: { items: [item('r3')], nextCursor: null, hasMore: false } }),
    ])

    const rows = await kbRecent(client, { limit: 2, offset: 1 })

    expect(Array.isArray(rows)).toBe(true)
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.id)).toEqual(['r2', 'r3'])
    for (const row of rows) {
      expect(sortedKeys(row)).toEqual(ROW_KEYS)
    }

    expect(calls).toHaveLength(2)
    expect(new URL(calls[1]?.url ?? '').searchParams.get('cursor')).toBe('c1')
  })

  test('kb_memories pages via cursor, slices after offset, and filters by query before slicing', async () => {
    expect(memoriesInput.parse({ limit: 100 }).limit).toBe(100)
    expect(() => memoriesInput.parse({ limit: 101 })).toThrow()
    expect(memoriesInput.parse({}).offset).toBe(0)

    const memory = (id: string, title: string, body: string) => ({
      id,
      kind: 'claim',
      title,
      body,
      projectId: null,
      createdAt: '2024-03-01T00:00:00.000Z',
      updatedAt: '2024-04-01T00:00:00.000Z',
    })

    const paged = createTestClient([
      jsonResponse({
        success: true,
        data: {
          memories: [memory('mem-1', 'First', 'Body one'), memory('mem-2', 'Second', 'Body two')],
          nextCursor: 'm1',
          hasMore: true,
        },
      }),
      jsonResponse({
        success: true,
        data: {
          memories: [memory('mem-3', 'Third', 'Body three')],
          nextCursor: null,
          hasMore: false,
        },
      }),
    ])

    const pagedRows = await kbMemories(paged.client, { limit: 2, offset: 1 })

    expect(Array.isArray(pagedRows)).toBe(true)
    expect(pagedRows).toHaveLength(2)
    expect(pagedRows.map((row) => row.id)).toEqual(['mem-2', 'mem-3'])
    for (const row of pagedRows) {
      expect(sortedKeys(row)).toEqual(MEMORY_KEYS)
    }

    expect(paged.calls).toHaveLength(2)
    expect(new URL(paged.calls[1]?.url ?? '').searchParams.get('cursor')).toBe('m1')

    const filtered = createTestClient([
      jsonResponse({
        success: true,
        data: {
          memories: [
            memory('q1', 'Deploy runbook', 'Steps for deploys'),
            memory('q2', 'Garden notes', 'Tomatoes and basil'),
            memory('q3', 'deploy fallback', 'What to do when a deploy fails'),
            memory('q4', 'Deploy again', 'Repeat the deploy'),
          ],
          nextCursor: null,
          hasMore: false,
        },
      }),
    ])

    const queryRows = await kbMemories(filtered.client, { query: 'deploy', limit: 2, offset: 1 })

    expect(queryRows.map((row) => row.id)).toEqual(['q3', 'q4'])
  })

  test('kb_recent caps page scanning at 1000 raw rows', async () => {
    let pageNumber = 0
    const endlessPage: MockRoute = () => {
      pageNumber += 1
      return jsonResponse({
        success: true,
        data: {
          items: Array.from({ length: 100 }, (_, index) => ({
            id: `item-${pageNumber}-${index}`,
            title: `Item ${pageNumber}-${index}`,
            url: `https://example.com/item-${pageNumber}-${index}`,
            description: null,
            createdAt: '2024-04-01T00:00:00.000Z',
            location: 'inbox',
            trust: 'external',
          })),
          nextCursor: `page-${pageNumber}`,
          hasMore: true,
        },
      })
    }

    const { client, calls } = createTestClient(Array.from({ length: 15 }, () => endlessPage))

    await expect(kbRecent(client, { offset: 1000, limit: 1 })).rejects.toThrow('paging stopped at the scan bound')

    expect(calls.length).toBeLessThanOrEqual(11)
  })

  test('kb_recent stops on empty pages that keep returning a cursor', async () => {
    const loopingPage: MockRoute = () =>
      jsonResponse({ success: true, data: { items: [], nextCursor: 'loop', hasMore: true } })

    const { client, calls } = createTestClient(Array.from({ length: 30 }, () => loopingPage))

    await expect(kbRecent(client, { limit: 5, offset: 0 })).rejects.toThrow('paging stopped at the scan bound')

    expect(calls.length).toBeLessThanOrEqual(12)
  })

  test('kb_memories query path never maps past the 1000-row cap', async () => {
    let pageNumber = 0
    const endlessPage: MockRoute = () => {
      pageNumber += 1
      return jsonResponse({
        success: true,
        data: {
          memories: Array.from({ length: 100 }, (_, index) => ({
            id: `mem-${pageNumber}-${index}`,
            kind: 'claim',
            title: `Memory ${pageNumber}-${index}`,
            body:
              pageNumber >= 11
                ? `zebra notes for row ${pageNumber}-${index}`
                : `plain notes for row ${pageNumber}-${index}`,
            projectId: null,
            createdAt: '2024-03-01T00:00:00.000Z',
            updatedAt: '2024-04-01T00:00:00.000Z',
          })),
          nextCursor: `page-${pageNumber}`,
          hasMore: true,
        },
      })
    }

    const { client, calls } = createTestClient(Array.from({ length: 20 }, () => endlessPage))

    await expect(kbMemories(client, { query: 'zebra', limit: 5 })).rejects.toThrow('paging stopped at the scan bound')

    expect(calls.length).toBeLessThanOrEqual(12)
  })

  test('kb_recent throws instead of truncating uneven pages', async () => {
    const item = (id: string) => ({
      id,
      title: `Item ${id}`,
      url: `https://example.com/${id}`,
      description: `Description ${id}`,
      createdAt: '2024-04-01T00:00:00.000Z',
      location: 'inbox',
      trust: 'external',
    })

    const routes: MockRoute[] = Array.from({ length: 13 }, (_, index) =>
      jsonResponse({
        success: true,
        data: {
          items: [item(`t${index}`)],
          nextCursor: index === 12 ? null : `n${index}`,
          hasMore: index !== 12,
        },
      }),
    )

    const { client, calls } = createTestClient(routes)

    await expect(kbRecent(client, { limit: 1, offset: 12 })).rejects.toThrow('paging stopped at the scan bound')

    expect(calls.length).toBeLessThanOrEqual(12)
  })

  test('kb_recent returns the row when pages are uneven but within the bound', async () => {
    const item = (id: string) => ({
      id,
      title: `Item ${id}`,
      url: `https://example.com/${id}`,
      description: `Description ${id}`,
      createdAt: '2024-04-01T00:00:00.000Z',
      location: 'inbox',
      trust: 'external',
    })

    const { client, calls } = createTestClient([
      jsonResponse({ success: true, data: { items: [item('u1')], nextCursor: 'u1', hasMore: true } }),
      jsonResponse({ success: true, data: { items: [item('u2')], nextCursor: 'u2', hasMore: true } }),
      jsonResponse({ success: true, data: { items: [item('u3')], nextCursor: null, hasMore: false } }),
    ])

    const rows = await kbRecent(client, { limit: 1, offset: 2 })

    expect(Array.isArray(rows)).toBe(true)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.id).toBe('u3')
    expect(calls).toHaveLength(3)
  })

  test('kb_memories returns a plain array without a wrapper object', async () => {
    const { client } = createTestClient([
      jsonResponse({
        success: true,
        data: {
          memories: [
            {
              id: 'solo-1',
              kind: 'decision',
              title: 'Solo decision',
              body: 'The only memory',
              projectId: null,
              createdAt: '2024-03-01T00:00:00.000Z',
              updatedAt: '2024-04-01T00:00:00.000Z',
            },
          ],
          nextCursor: null,
          hasMore: false,
        },
      }),
    ])

    const rows = await kbMemories(client, {})

    expect(Array.isArray(rows)).toBe(true)
    expect(rows).toHaveLength(1)
    expect((rows as unknown as Record<string, unknown>).memories).toBeUndefined()
    expect((rows as unknown as Record<string, unknown>).items).toBeUndefined()
  })
})
