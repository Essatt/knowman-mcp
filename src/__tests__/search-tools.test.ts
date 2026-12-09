/**
 * Stage S1 full-library search tools: kb_search, kb_taxonomy, kb_get_items,
 * kb_highlights (packages/mcp/src/search-tools.ts).
 *
 * Every test drives the real `createClient` against a fake REST backend and
 * asserts the OUTGOING query string, not only the zod parse: a filter that
 * never reaches the API would pass a schema-only test and silently widen the
 * result to "everything".
 */
import { describe, expect, test } from 'bun:test'
import { createClient, type KnowmanClient } from '../client'
import {
  MAX_QUERY_TERMS,
  SearchInputError,
  decodeSearchCursor,
  formatGetItemsText,
  formatHighlightsText,
  formatSearchText,
  getItemsInput,
  getItemsOutput,
  highlightsInput,
  highlightsOutput,
  kbGetItems,
  kbHighlights,
  kbSearch,
  kbTaxonomy,
  normalizeQuery,
  searchInput,
  searchOutput,
  taxonomyInput,
  taxonomyOutput,
} from '../search-tools'
import { TOOL_DEFINITIONS } from '../tools'
import { toolResultFor } from '../register'

type Handler = (url: URL) => { status?: number; body: unknown }

function backend(handler: Handler, principal = 'user-a') {
  const calls: URL[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input : input.url)
    calls.push(url)
    const { status = 200, body } = handler(url)
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  const client: KnowmanClient = createClient({
    apiUrl: 'http://test.local',
    apiKey: `knm_key_${principal}`,
    userAgent: 'knowman-mcp/test',
    fetch: fetchImpl,
    cursorBinding: principal,
  })
  return { client, calls }
}

const ok = (data: unknown) => ({ body: { success: true, data } })

function listItem(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    url: `https://example.com/${id}`,
    title: `Title ${id}`,
    description: `Description of ${id}`,
    author: null,
    location: 'kb',
    status: 'unread',
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-02T00:00:00.000Z',
    trust: 'external',
    tags: [{ id: 't1', name: 'ai' }],
    host: 'example.com',
    ...extra,
  }
}

// ---------------------------------------------------------------------------
describe('normalizeQuery (the text syntax the Postgres keyword leg understands)', () => {
  const cases: Array<[string, string, boolean]> = [
    ['cats dogs', 'cats dogs', false],
    ['cats AND dogs', 'cats dogs', false],
    ['cats OR dogs', 'cats or dogs', true],
    ['cats or dogs', 'cats or dogs', true],
    ['cats NOT dogs', 'cats -dogs', true],
    ['cats -dogs', 'cats -dogs', true],
    ['"machine learning" -crypto', '"machine learning" -crypto', true],
    ['NOT "large language"', '-"large language"', true],
    ['  spaced    out  ', 'spaced out', false],
    // lowercase and/not are ordinary words (operators are written in capitals)
    ['salt and pepper', 'salt and pepper', false],
  ]
  for (const [raw, text, operators] of cases) {
    test(`${JSON.stringify(raw)} -> ${JSON.stringify(text)}`, () => {
      const out = normalizeQuery(raw)
      expect(out.text).toBe(text)
      expect(out.operators).toBe(operators)
    })
  }

  test('parentheses are refused with a message that names the supported syntax', () => {
    expect(() => normalizeQuery('(ai OR ml) agents')).toThrow(SearchInputError)
    expect(() => normalizeQuery('(ai OR ml) agents')).toThrow(/Parentheses are not supported/)
  })

  test('parentheses inside a quoted phrase are text, not grouping', () => {
    expect(normalizeQuery('"pay (once)"').text).toBe('"pay (once)"')
  })

  test('a trailing NOT and a dangling OR are dropped with a warning', () => {
    const out = normalizeQuery('cats OR NOT')
    expect(out.text).toBe('cats')
    expect(out.warnings.length).toBeGreaterThan(0)
  })

  test('an unbalanced quote is closed with a warning, never a crash', () => {
    const out = normalizeQuery('"open phrase')
    expect(out.text).toBe('"open phrase"')
    expect(out.warnings.join(' ')).toContain('quote')
  })

  test('limits: over 200 characters or too many terms is a clear error', () => {
    expect(() => normalizeQuery('a'.repeat(201))).toThrow(/200 characters/)
    // This normalizer guard is unreachable through kb_search: its schema rejects >1000 characters first.
    expect(() => normalizeQuery('a'.repeat(1001))).toThrow(/200 characters/)
    const many = Array.from({ length: MAX_QUERY_TERMS + 1 }, (_, i) => `w${i}`).join(' ')
    expect(() => normalizeQuery(many)).toThrow(/terms/)
  })

  test('a query of operators only has no search words', () => {
    expect(() => normalizeQuery('AND OR')).toThrow(/no search words/)
  })

  test('fuzz: random bytes never throw anything but SearchInputError', () => {
    let seed = 7
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed
    }
    const alphabet = 'ab "()-ORNTAD\\\'&|!:*<>é中 '
    for (let i = 0; i < 2000; i++) {
      const len = rand() % 60
      let s = ''
      for (let j = 0; j < len; j++) s += alphabet[rand() % alphabet.length]
      try {
        const out = normalizeQuery(s)
        expect(typeof out.text).toBe('string')
      } catch (error) {
        expect(error).toBeInstanceOf(SearchInputError)
      }
    }
  })
})

// ---------------------------------------------------------------------------
describe('kb_search exact mode (GET /api/v1/items: complete set, cursor paging)', () => {
  test('maps every structured filter onto the /items query string', async () => {
    const { client, calls } = backend(() => ok({ items: [listItem('i1')], nextCursor: null, hasMore: false, total: 1, totalIsLowerBound: false }))
    await kbSearch(client, {
      location: 'kb',
      scope: 'internal',
      sourceType: ['rss', 'newsletter'],
      tags: ['ai', 'research papers'],
      tagMode: 'any',
      folder: 'Reading',
      host: ['arxiv.org', 'nytimes.com'],
      savedAfter: '2026-01-01',
      savedBefore: '2026-06-30T12:00:00Z',
      updatedAfter: '2026-02-01',
      updatedBefore: '2026-03-01',
      publishedAfter: '2025-01-01',
      publishedBefore: '2025-12-31',
      readAfter: '2026-04-01',
      readBefore: '2026-05-01',
      status: 'unread',
      favorite: true,
      hasHighlights: true,
      hasNotes: false,
      contentCategory: 'article',
      feedId: '6f1d0c5e-8a3b-4c2d-9e1f-0a1b2c3d4e5f',
      sort: 'publishedAt',
      order: 'asc',
      limit: 100,
    })
    expect(calls).toHaveLength(1)
    const u = calls[0]!
    expect(u.pathname).toBe('/api/v1/items')
    const p = Object.fromEntries(u.searchParams)
    expect(p).toMatchObject({
      location: 'kb',
      scope: 'internal',
      sourceType: 'rss,newsletter',
      tagNames: 'ai,research papers',
      tagMode: 'any',
      folderName: 'Reading',
      host: 'arxiv.org,nytimes.com',
      savedAfter: '2026-01-01',
      savedBefore: '2026-06-30T12:00:00Z',
      updatedFrom: '2026-02-01',
      updatedTo: '2026-03-01',
      publishedAfter: '2025-01-01',
      publishedBefore: '2025-12-31',
      readAfter: '2026-04-01',
      readBefore: '2026-05-01',
      status: 'unread',
      isFavorite: 'true',
      hasHighlights: 'true',
      hasNotes: 'false',
      contentCategory: 'article',
      sourceFeedId: '6f1d0c5e-8a3b-4c2d-9e1f-0a1b2c3d4e5f',
      sortBy: 'publishedAt',
      sortOrder: 'asc',
      limit: '100',
      includeTotal: 'true',
      includeTags: 'true',
    })
    expect(p.userId).toBeUndefined()
    expect(p.tenantId).toBeUndefined()
  })

  test('defaults: no query = exact mode, newest first, 25 per page, scope all', async () => {
    const { client, calls } = backend(() => ok({ items: [], nextCursor: null, hasMore: false, total: 0, totalIsLowerBound: false }))
    const out = await kbSearch(client, {})
    const p = calls[0]!.searchParams
    expect(p.get('sortBy')).toBe('createdAt')
    expect(p.get('sortOrder')).toBe('desc')
    expect(p.get('limit')).toBe('25')
    expect(p.get('scope')).toBe('all')
    expect(out.query.mode).toBe('exact')
    expect(out.page.total).toBe(0)
  })

  test('folderId none = unfiled; tagIds and ids pass through', async () => {
    const { client, calls } = backend(() => ok({ items: [], nextCursor: null, hasMore: false }))
    await kbSearch(client, {
      folderId: 'none',
      tagIds: ['6f1d0c5e-8a3b-4c2d-9e1f-0a1b2c3d4e5f'],
      ids: ['7f1d0c5e-8a3b-4c2d-9e1f-0a1b2c3d4e5f'],
    })
    const p = calls[0]!.searchParams
    expect(p.get('folderId')).toBe('none')
    expect(p.get('tagIds')).toBe('6f1d0c5e-8a3b-4c2d-9e1f-0a1b2c3d4e5f')
    expect(p.get('ids')).toBe('7f1d0c5e-8a3b-4c2d-9e1f-0a1b2c3d4e5f')
  })

  test('folder and folderId together are refused before any request', async () => {
    const { client, calls } = backend(() => ok({ items: [] }))
    await expect(kbSearch(client, { folder: 'x', folderId: 'none' })).rejects.toThrow(/folder or folderId/)
    expect(calls).toHaveLength(0)
  })

  test('exact mode forwards text and warns that it is not ranked', async () => {
    const { client, calls } = backend(() => ok({ items: [], nextCursor: null, hasMore: false }))
    const out = await kbSearch(client, { query: 'quantum -crypto', mode: 'exact' })
    expect(calls[0]!.searchParams.get('search')).toBe('quantum -crypto')
    expect(out.query.warnings.join(' ')).toBe('With text, exact mode puts literal title or description matches first, then applies the selected sort. Use keyword mode for relevance scoring and search operators.')
  })

  test('130 items with identical timestamps page through exactly once each', async () => {
    const all = Array.from({ length: 130 }, (_, i) => `id-${String(i).padStart(3, '0')}`)
    const { client } = backend((url) => {
      const limit = Number(url.searchParams.get('limit'))
      const cursor = url.searchParams.get('cursor')
      // REST cursor v2 stand-in: position after the last id, same timestamp for all.
      const start = cursor ? all.indexOf(Buffer.from(cursor, 'base64url').toString()) + 1 : 0
      const page = all.slice(start, start + limit)
      const hasMore = start + limit < all.length
      return ok({
        items: page.map((id) => listItem(id, { createdAt: '2026-06-01T00:00:00.000Z' })),
        nextCursor: hasMore ? Buffer.from(page[page.length - 1]!).toString('base64url') : null,
        hasMore,
        ...(cursor ? {} : { total: 130, totalIsLowerBound: false }),
      })
    })
    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const out = await kbSearch(client, { limit: 40, ...(cursor ? { cursor } : {}) })
      seen.push(...out.items.map((item) => item.id))
      cursor = out.page.nextCursor ?? undefined
      pages += 1
      if (pages === 1) expect(out.page.total).toBe(130)
    } while (cursor && pages < 10)
    expect(pages).toBe(4)
    expect(seen).toHaveLength(130)
    expect(new Set(seen).size).toBe(130)
    expect(seen).toEqual(all)
  })

  test('includeTotal is only asked on the first page', async () => {
    const { client, calls } = backend((url) =>
      ok({
        items: [listItem('a')],
        nextCursor: url.searchParams.get('cursor') ? null : 'REST1',
        hasMore: !url.searchParams.get('cursor'),
      }),
    )
    const first = await kbSearch(client, { limit: 1 })
    await kbSearch(client, { limit: 1, cursor: first.page.nextCursor! })
    expect(calls[0]!.searchParams.get('includeTotal')).toBe('true')
    expect(calls[1]!.searchParams.get('includeTotal')).toBeNull()
    expect(calls[1]!.searchParams.get('cursor')).toBe('REST1')
  })

  test('includeTotal false omits the count request', async () => {
    const { client, calls } = backend(() => ok({ items: [], nextCursor: null, hasMore: false }))
    const out = await kbSearch(client, { includeTotal: false })
    expect(calls[0]!.searchParams.get('includeTotal')).toBeNull()
    expect(out.page.total).toBeUndefined()
  })

  test('ranked searches reject ids before making a request', async () => {
    const { client, calls } = backend(() => ok({ hits: [] }))
    await expect(kbSearch(client, { query: 'example', mode: 'keyword', ids: ['11111111-1111-4111-8111-111111111111'] })).rejects.toThrow(/ids works only in mode exact/)
    expect(calls).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
describe('cursors are opaque and bound to the query and the caller', () => {
  const restPage = (url: URL) =>
    ok({ items: [listItem('a')], nextCursor: url.searchParams.get('cursor') ? null : 'REST1', hasMore: true })

  test('the MCP cursor does not expose the raw REST cursor', async () => {
    const { client } = backend(restPage)
    const out = await kbSearch(client, { limit: 1 })
    expect(out.page.nextCursor).not.toBe('REST1')
    expect(decodeSearchCursor(out.page.nextCursor!)).not.toBeNull()
  })

  test('reusing a cursor with different filters is refused', async () => {
    const { client } = backend(restPage)
    const out = await kbSearch(client, { limit: 1, location: 'kb' })
    await expect(
      kbSearch(client, { limit: 1, location: 'inbox', cursor: out.page.nextCursor! }),
    ).rejects.toThrow(/different search/)
  })

  test('a cursor minted for one user is refused for another', async () => {
    const a = backend(restPage, 'user-a')
    const out = await kbSearch(a.client, { limit: 1 })
    const b = backend(restPage, 'user-b')
    await expect(kbSearch(b.client, { limit: 1, cursor: out.page.nextCursor! })).rejects.toThrow(
      /cursor/,
    )
    expect(b.calls).toHaveLength(0)
  })

  test('garbage and cursor+offset are clear errors', async () => {
    const { client } = backend(restPage)
    await expect(kbSearch(client, { cursor: 'not-a-cursor' })).rejects.toThrow(/Invalid cursor/)
    await expect(
      kbSearch(client, { query: 'x', limit: 1, offset: 5, cursor: 'anything' }),
    ).rejects.toThrow(/cursor or offset/)
  })
})

/** What a successful GET /items?ids= answers: the named items, none of them archived. */
const listed = (url: URL) =>
  (url.searchParams.get('ids') ?? '')
    .split(',')
    .filter(Boolean)
    .map((id) => listItem(id, { tags: [{ id: 't9', name: 'deep' }] }))

// ---------------------------------------------------------------------------
describe('kb_search ranked modes (GET /api/v1/search)', () => {
  test('ranked hydration drops a returned archive item for an inbox query', async () => {
    const id = '3c000000-0000-4000-8000-000000000001'
    const { client } = backend((url) => url.pathname === '/api/v1/search'
      ? ok({ hits: [listItem(id)], hasMore: false })
      : ok({ items: [listItem(id, { location: 'archive', title: 'secret archived title' })], hasMore: false }))
    const out = await kbSearch(client, { query: 'test', location: 'inbox' })
    expect(out.items).toEqual([])
    expect(JSON.stringify(out)).not.toContain('secret archived title')
    expect(formatSearchText(out)).not.toContain('secret archived title')
  })
  test('an empty keyword page with more results advances its cursor', async () => {
    const { client, calls } = backend((url) => url.pathname === '/api/v1/search'
      ? ok({ hits: [], hasMore: true, meta: { appliedMode: 'keyword' } })
      : ok({ items: [], hasMore: false }))
    const first = await kbSearch(client, { query: 'test', limit: 1 })
    expect(first.page.hasMore).toBe(true)
    expect(first.page.nextCursor).toBeTruthy()
    await kbSearch(client, { query: 'test', limit: 1, cursor: first.page.nextCursor! })
    expect(calls.filter((u) => u.pathname === '/api/v1/search')[1]!.searchParams.get('offset')).toBe('1')
  })

  test('an empty filtered keyword page with more results retains its cursor', async () => {
    const { client, calls } = backend((url) => url.pathname === '/api/v1/search'
      ? ok({ hits: [], totalHits: 10, hasMore: true, page: { filtersApplied: true }, meta: { appliedMode: 'keyword' } })
      : ok({ items: [], hasMore: false }))
    const result = await kbSearch(client, { query: 'test', limit: 1, tags: ['example'] })
    expect(result.page.hasMore).toBe(true)
    expect(result.page.nextCursor).toBeTruthy()
    await kbSearch(client, { query: 'test', limit: 1, tags: ['example'], cursor: result.page.nextCursor! })
    expect(calls.filter((u) => u.pathname === '/api/v1/search')[1]!.searchParams.get('offset')).toBe('1')
  })

  function rankedBackend(hits: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
    return backend((url) => {
      if (url.pathname === '/api/v1/search') {
        return ok({ hits, totalHits: hits.length, offset: 0, limit: 25, ...extra })
      }
      // hydration through /items?ids=: the API answers with the items it still lists
      return ok({ items: listed(url), nextCursor: null, hasMore: false })
    })
  }
  const hit = (id: string) => ({
    id,
    url: `https://example.com/${id}`,
    title: `Hit ${id}`,
    description: 'd',
    author: null,
    status: 'unread',
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
    folderId: null,
  })

  test('a query defaults to keyword mode; operators force the Postgres full-text leg', async () => {
    const { client, calls } = rankedBackend([hit('h1')])
    const out = await kbSearch(client, { query: 'agents OR robots NOT crypto', tags: ['ai'], folder: 'Work' })
    const s = calls.find((u) => u.pathname === '/api/v1/search')!
    expect(s.searchParams.get('mode')).toBe('keyword')
    expect(s.searchParams.get('q')).toBe('agents or robots -crypto')
    expect(s.searchParams.get('engine')).toBe('postgres')
    expect(s.searchParams.get('tagNames')).toBe('ai')
    expect(s.searchParams.get('folderName')).toBe('Work')
    expect(s.searchParams.get('scope')).toBe('all')
    expect(out.query.mode).toBe('keyword')
    expect(out.query.text).toBe('agents or robots -crypto')
  })

  test('plain words keep the default keyword engine', async () => {
    const { client, calls } = rankedBackend([hit('h1')])
    await kbSearch(client, { query: 'agents' })
    expect(calls[0]!.searchParams.get('engine')).toBeNull()
  })

  test('location and tags are filled from /items?ids in batches of 20 (scope all)', async () => {
    const hits = Array.from({ length: 45 }, (_, i) => hit(`2b000000-0000-4000-8000-${String(i).padStart(12, '0')}`))
    const { client, calls } = rankedBackend(hits)
    const out = await kbSearch(client, { query: 'agents', limit: 45 })
    const hydrate = calls.filter((u) => u.pathname === '/api/v1/items')
    expect(hydrate).toHaveLength(3)
    for (const u of hydrate) {
      expect(u.searchParams.get('scope')).toBe('all')
      expect((u.searchParams.get('ids') ?? '').split(',').length).toBeLessThanOrEqual(20)
    }
    expect(out.items).toHaveLength(45)
    expect(out.items[0]!.location).toBe('kb')
    expect(out.items[0]!.tags).toEqual(['deep'])
  })

  /** A valid item id, so the tool looks the hit up. */
  const ID = (n: number) => `3c000000-0000-4000-8000-${String(n).padStart(12, '0')}`

  test('the item lookup of a ranked page carries the search archive exclusion, or none with a named location', async () => {
    for (const input of [{ query: 'agents' }, { query: 'agents', location: 'archive' }] as const) {
      const { client, calls } = rankedBackend([hit(ID(0))])
      await kbSearch(client, input)
      const lookup = calls.filter((u) => u.pathname === '/api/v1/items')
      expect(lookup, JSON.stringify(input)).toHaveLength(1)
      expect(lookup[0]!.searchParams.get('excludeArchived'), JSON.stringify(input)).toBe(
        input.location === 'archive' ? null : 'true',
      )
    }
  })

  test('a hit the lookup leaves out was archived or removed after the search: dropped from items and text, and the page still turns past it', async () => {
    const GONE = ID(1)
    const hits = [hit(ID(0)), hit(GONE), hit(ID(2))]
    const { client, calls } = backend((url) => {
      if (url.pathname === '/api/v1/search') {
        const offset = Number(url.searchParams.get('offset') ?? '0')
        const limit = Number(url.searchParams.get('limit'))
        return ok({ hits: hits.slice(offset, offset + limit), totalHits: hits.length, hasMore: offset + limit < hits.length })
      }
      return ok({ items: listed(url).filter((item) => item.id !== GONE), nextCursor: null, hasMore: false })
    })
    const first = await kbSearch(client, { query: 'agents', limit: 2 })
    expect(first.items.map((item) => item.id)).toEqual([ID(0)])
    expect(first.page).toMatchObject({ returned: 1, hasMore: true })
    expect(formatSearchText(first)).not.toContain(GONE)
    expect(first.notice).toContain('1 result is no longer available')
    // The dropped hit keeps its place in the ranking: the next page starts after it.
    const second = await kbSearch(client, { query: 'agents', limit: 2, cursor: first.page.nextCursor! })
    expect(second.items.map((item) => item.id)).toEqual([hits[2]!.id])
    expect(second.page.hasMore).toBe(false)
    expect(calls.filter((u) => u.pathname === '/api/v1/search')[1]!.searchParams.get('offset')).toBe('2')
  })

  test('ranked paging: the next cursor carries the next offset', async () => {
    const hits = Array.from({ length: 10 }, (_, i) => hit(`h${i}`))
    const { client, calls } = rankedBackend(hits)
    const first = await kbSearch(client, { query: 'agents', limit: 10 })
    expect(first.page.hasMore).toBe(true)
    await kbSearch(client, { query: 'agents', limit: 10, cursor: first.page.nextCursor! })
    const searches = calls.filter((u) => u.pathname === '/api/v1/search')
    expect(searches[1]!.searchParams.get('offset')).toBe('10')
  })

  test('a free account asking for semantic sees the applied mode, not a silent switch', async () => {
    const { client } = rankedBackend([hit('h1')], { meta: { appliedMode: 'keyword', upgradeRequired: true } })
    const out = await kbSearch(client, { query: 'agents', mode: 'semantic' })
    expect(out.query.mode).toBe('semantic')
    expect(out.query.appliedMode).toBe('keyword')
    expect(out.notice).toContain('Pro')
  })

  test('semantic with operators warns that meaning-based ranking ignores them', async () => {
    const { client } = rankedBackend([hit('h1')])
    const out = await kbSearch(client, { query: 'agents -crypto', mode: 'hybrid' })
    expect(out.query.warnings.join(' ')).toContain('ignore')
  })

  test('ranked mode passes the REST candidate-pool notice through', async () => {
    const { client } = rankedBackend([hit('h1')], {
      notice: 'Filters matched 1 of the top 200 search candidates.',
    })
    const out = await kbSearch(client, { query: 'agents', location: 'kb' })
    expect(out.notice).toContain('top 200')
  })

  test.each([
    'For an exhaustive filtered listing use GET /api/v1/items (kb_list) with search="agents.example".',
    'For an exhaustive filtered listing use GET /api/v1/items (kb_list) with search="agents.example" and the same filters.',
    'For an exhaustive filtered listing use GET /api/v1/items (kb_list) with search="say "hello.example"" and the same filters.',
    'Use kb_search mode exact for a complete filtered listing (title and description matching).',
  ])('replaces an older exhaustive-listing promise', async (notice) => {
    const { client } = rankedBackend([], { notice })
    const out = await kbSearch(client, { query: 'agents' })
    expect(out.notice).toBe('Other search modes may find different matches.')
  })

  test('ranked mode refuses a query-less call and sorts it cannot do', async () => {
    const { client } = rankedBackend([])
    await expect(kbSearch(client, { mode: 'keyword' })).rejects.toThrow(/needs a query/)
    await expect(kbSearch(client, { query: 'x', sort: 'publishedAt' })).rejects.toThrow(/mode exact/)
    await expect(kbSearch(client, { sort: 'relevance' })).rejects.toThrow(/relevance/)
  })
})

// ---------------------------------------------------------------------------
describe('kb_search output', () => {
  test('structuredContent validates against outputSchema for every fields preset', async () => {
    for (const fields of ['minimal', 'standard', 'full'] as const) {
      const { client } = backend(() =>
        ok({ items: [listItem('i1', { description: 'x'.repeat(900) })], nextCursor: 'R', hasMore: true, total: 9, totalIsLowerBound: false }),
      )
      const out = await kbSearch(client, { fields })
      expect(() => searchOutput.parse(out)).not.toThrow()
      if (fields === 'minimal') expect(out.items[0]!.tags).toBeUndefined()
      if (fields !== 'minimal') expect((out.items[0]!.snippet ?? '').length).toBeLessThanOrEqual(160)
    }
  })

  test('tolerates nulls and missing optional fields from the API', async () => {
    const { client } = backend(() =>
      ok({ items: [{ id: 'x', url: 'https://e.com', title: null, description: null, createdAt: '2026-01-01T00:00:00Z' }], hasMore: false }),
    )
    const out = await kbSearch(client, { fields: 'full' })
    expect(() => searchOutput.parse(out)).not.toThrow()
    expect(out.items[0]!.location).toBeNull()
  })

  test('the text fallback is a compact numbered list with the next-page call, not JSON', async () => {
    const { client } = backend(() =>
      ok({ items: [listItem('i1')], nextCursor: 'R', hasMore: true, total: 9, totalIsLowerBound: false }),
    )
    const out = await kbSearch(client, {})
    const text = formatSearchText(out)
    expect(text).toContain('1. Title i1')
    expect(text).toContain('example.com')
    expect(text).toContain(out.page.nextCursor!)
    expect(() => JSON.parse(text)).toThrow()
  })
})

// ---------------------------------------------------------------------------
describe('kb_taxonomy', () => {
  test('asks /items/facets and /items/count with the same filters', async () => {
    const { client, calls } = backend((url) =>
      url.pathname.endsWith('/count')
        ? ok({ total: 42, totalIsLowerBound: false })
        : ok({
            tags: [{ id: 't1', name: 'ai', count: 3 }],
            folders: [{ id: 'f1', name: 'Work', count: 2 }],
            locations: [{ location: 'kb', count: 40 }],
            truncated: {},
          }),
    )
    const out = await kbTaxonomy(client, { include: ['tags', 'folders', 'locations'], location: 'kb', limit: 200 })
    const facets = calls.find((u) => u.pathname === '/api/v1/items/facets')!
    const count = calls.find((u) => u.pathname === '/api/v1/items/count')!
    expect(facets.searchParams.get('include')).toBe('tags,folders,locations')
    expect(facets.searchParams.get('limit')).toBe('200')
    expect(facets.searchParams.get('location')).toBe('kb')
    expect(count.searchParams.get('location')).toBe('kb')
    expect(out.total).toBe(42)
    expect(out.tags).toEqual([{ id: 't1', name: 'ai', count: 3 }])
    expect(() => taxonomyOutput.parse(out)).not.toThrow()
  })

  test('limit is capped at 200', () => {
    expect(() => taxonomyInput.parse({ limit: 201 })).toThrow()
  })
})

// ---------------------------------------------------------------------------
describe('kb_get_items', () => {
  test('removes an archived item together with its highlights unless explicitly included', async () => {
    const id = '0a000000-0000-4000-8000-00000000000a'
    const { client } = backend(() => ok({ items: [listItem(id, { location: 'archive', title: 'secret', highlights: [{ id: 'h', text: 'hidden highlight' }] })], missing: [] }))
    const out = await kbGetItems(client, { ids: [id], includeHighlights: true })
    expect(out.items).toEqual([])
    expect(JSON.stringify(out)).not.toContain('hidden highlight')
    expect(formatGetItemsText(out)).not.toContain('secret')
    expect((await kbGetItems(client, { ids: [id], includeArchived: true })).items).toHaveLength(1)
  })
  test('content none reads notes in one /items/details call; non-uuid ids are missing', async () => {
    const A = '0a000000-0000-4000-8000-00000000000a'
    const B = '0b000000-0000-4000-8000-00000000000b'
    const GONE = '0c000000-0000-4000-8000-00000000000c'
    const { client, calls } = backend((url) => {
      const ids = (url.searchParams.get('ids') ?? '').split(',')
      return ok({
        items: ids.filter((id) => id !== GONE).map((id) => ({
          ...listItem(id),
          ...(url.pathname === '/api/v1/items/details'
            ? { notes: id === A ? 'Some saved notes' : null, ...(id === A ? { notesTruncated: true } : {}) }
            : {}),
        })),
      })
    })
    const out = await kbGetItems(client, { ids: [A, B, GONE, 'not-a-uuid'], content: 'none' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.pathname).toBe('/api/v1/items/details')
    expect(calls[0]!.searchParams.get('includeContent')).toBe('false')
    expect(calls[0]!.searchParams.get('ids')).toBe(`${A},${B},${GONE}`)
    expect(out.items.map((i) => i.id)).toEqual([A, B])
    expect(out.items[0]).toMatchObject({ notes: 'Some saved notes', notesTruncated: true })
    expect(out.items[0]).not.toHaveProperty('content')
    expect(out.missing).toEqual([GONE, 'not-a-uuid'])
    expect(() => getItemsOutput.parse(out)).not.toThrow()
  })

  // PR 940 review (Fable MEDIUM): one REST request per call, never one per id,
  // so a 20-id call costs one unit of the user's /api/v1 rate limit.
  const U = (n: number) => `0${n.toString(16)}000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`

  test('content reads every id through ONE GET /api/v1/items/details call', async () => {
    const ids = [U(1), U(2), U(3)]
    const { client, calls } = backend((url) => {
      expect(url.pathname).toBe('/api/v1/items/details')
      const asked = (url.searchParams.get('ids') ?? '').split(',')
      return ok({
        items: asked.filter((id) => id !== U(3)).map((id) => ({ ...listItem(id), content: 'body', contentLength: 4, notes: null })),
        missing: asked.filter((id) => id === U(3)),
      })
    })
    const out = await kbGetItems(client, { ids: [...ids, 'not-a-uuid'], content: 'excerpt' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.searchParams.get('ids')).toBe(ids.join(','))
    expect(calls[0]!.searchParams.get('includeHighlights')).toBe('false')
    expect(out.items.map((i) => i.id)).toEqual([U(1), U(2)])
    expect(out.missing).toEqual([U(3), 'not-a-uuid'])
    expect(() => getItemsOutput.parse(out)).not.toThrow()
  })

  test('full content shares a 60,000-character budget across the call', async () => {
    const { client, calls } = backend((url) => {
      const asked = (url.searchParams.get('ids') ?? '').split(',')
      return ok({
        items: asked.map((id) => ({ ...listItem(id), content: 'z'.repeat(20_000), contentLength: 20_000, notes: 'n' })),
        missing: [],
      })
    })
    const out = await kbGetItems(client, { ids: [U(1), U(2), U(3), U(4)], content: 'full' })
    expect(calls).toHaveLength(1)
    const total = out.items.reduce((sum, item) => sum + (item.content ?? '').length, 0)
    expect(total).toBeLessThanOrEqual(60_000)
    expect(out.items.find((i) => i.id === U(4))!.truncated).toBe(true)
  })

  // PR 940 review (Astra MEDIUM): highlight text and notes count against the
  // same per-call budget, with a cap per item and a way to read the rest.
  test('highlights are capped per item and share the call budget; the rest is flagged with a kb_highlights pointer', async () => {
    const many = (id: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `${id}-h${i}`, text: 'h'.repeat(900), note: 'n'.repeat(100), createdAt: null }))
    const { client } = backend((url) => {
      const asked = (url.searchParams.get('ids') ?? '').split(',')
      return ok({
        items: asked.map((id) => ({ ...listItem(id), content: '', contentLength: 0, notes: null, highlights: many(id, 50), highlightTotal: 300 })),
        missing: [],
      })
    })
    const ids = [U(1), U(2), U(3), U(4)]
    const out = await kbGetItems(client, { ids, content: 'none', includeHighlights: true })
    const chars = out.items.reduce(
      (sum, item) => sum + (item.highlights ?? []).reduce((s, h) => s + h.text.length + (h.note?.length ?? 0), 0),
      0,
    )
    expect(chars).toBeLessThanOrEqual(60_000)
    for (const item of out.items) {
      expect((item.highlights ?? []).length).toBeLessThanOrEqual(50)
      expect(item.highlightsTruncated).toBe(true)
    }
    expect(out.notice).toContain('kb_highlights')
    expect(() => getItemsOutput.parse(out)).not.toThrow()
  })

  test('a 429 on the batched read is reported, not retried per id', async () => {
    const { client, calls } = backend(() => ({ status: 429, body: { success: false, code: 'RATE_LIMITED', message: 'slow down' } }))
    await expect(kbGetItems(client, { ids: [U(1), U(2)], content: 'full' })).rejects.toThrow()
    expect(calls).toHaveLength(1)
  })

  test('at most 20 ids per call', () => {
    expect(() => getItemsInput.parse({ ids: Array.from({ length: 21 }, (_, i) => `i${i}`) })).toThrow()
  })
})

// ---------------------------------------------------------------------------
describe('kb_highlights', () => {
  test('maps filters, turns a date into a datetime, wraps the cursor', async () => {
    const { client, calls } = backend((url) =>
      ok({
        items: [
          {
            id: 'h1',
            itemId: 'i1',
            text: 'quote',
            note: null,
            color: 'yellow',
            createdAt: '2026-06-01T00:00:00.000Z',
            userId: 'secret-user',
            item: { id: 'i1', title: 'T', url: 'https://e.com' },
          },
        ],
        nextCursor: url.searchParams.get('cursor') ? null : '11111111-1111-4111-8111-111111111111',
        hasMore: !url.searchParams.get('cursor'),
      }),
    )
    const first = await kbHighlights(client, { query: 'quote', createdAfter: '2026-01-01', limit: 100 })
    const p = calls[0]!.searchParams
    expect(calls[0]!.pathname).toBe('/api/v1/highlights')
    expect(p.get('q')).toBe('quote')
    expect(p.get('createdAfter')).toBe('2026-01-01T00:00:00.000Z')
    expect(p.get('limit')).toBe('100')
    expect(first.page.nextCursor).not.toBe('11111111-1111-4111-8111-111111111111')
    expect(JSON.stringify(first)).not.toContain('secret-user')
    expect(() => highlightsOutput.parse(first)).not.toThrow()
    await kbHighlights(client, { query: 'quote', createdAfter: '2026-01-01', cursor: first.page.nextCursor! })
    expect(calls[1]!.searchParams.get('cursor')).toBe('11111111-1111-4111-8111-111111111111')
  })

  test('limit is capped at 100', () => {
    expect(() => highlightsInput.parse({ limit: 101 })).toThrow()
  })
})

// ---------------------------------------------------------------------------
describe('tool definitions for the new tools', () => {
  const byName = new Map(TOOL_DEFINITIONS.map((t) => [t.name, t]))

  test('kb_search, kb_taxonomy, kb_get_items, kb_highlights exist, read-only, closed-world, with outputSchema', () => {
    for (const name of ['kb_search', 'kb_taxonomy', 'kb_get_items', 'kb_highlights']) {
      const def = byName.get(name)
      expect(def).toBeDefined()
      expect(def!.title.length).toBeGreaterThan(0)
      expect(def!.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      })
      expect(def!.outputSchema).toBeDefined()
      expect(typeof def!.formatText).toBe('function')
    }
  })

  test('no description uses the overbroad "Default tool" phrase or claims web search', () => {
    for (const def of TOOL_DEFINITIONS) {
      expect(def.description).not.toMatch(/default tool/i)
      expect(def.description).not.toMatch(/search the web|web search/i)
    }
  })

  test('kb_search is no longer marked deprecated and states its limits', () => {
    const d = byName.get('kb_search')!.description
    expect(d).not.toMatch(/deprecated/i)
    expect(d).toContain('Ranked search returns selected matches and can miss some, especially with filters.')
  })

  test('kb_save describes replacement and is the only open-world tool', () => {
    const save = byName.get('kb_save')!
    expect(save.annotations.openWorldHint).toBe(true)
    expect(save.description).toMatch(/replaces/i)
    expect(TOOL_DEFINITIONS.filter((t) => t.annotations.openWorldHint).map((t) => t.name)).toEqual(['kb_save'])
  })

  test('the old kb_search params still parse (query, limit, offset, location, scope)', () => {
    const v = searchInput.parse({ query: 'cats', limit: 8, offset: 16, location: 'archive', scope: 'external' })
    expect(v.query).toBe('cats')
    expect(v.offset).toBe(16)
  })
})

// PR 940 review (Astra MEDIUM x2): advertised AND semantics and honest sorting.
describe('kb_search keyword AND semantics and sort', () => {
  const searchBackend = () =>
    backend((url) => (url.pathname === '/api/v1/search' ? ok({ hits: [], totalHits: 0 }) : ok({ items: [], hasMore: false })))

  test('explicit and implicit AND are strict: both send engine=postgres', async () => {
    expect(normalizeQuery('agents AND production')).toMatchObject({ text: 'agents production', strict: true })
    expect(normalizeQuery('agents production')).toMatchObject({ strict: true })
    expect(normalizeQuery('agents')).toMatchObject({ strict: false })
    for (const query of ['agents production', 'agents AND production']) {
      const { client, calls } = searchBackend()
      await kbSearch(client, { query })
      const search = calls.find((u) => u.pathname === '/api/v1/search')!
      expect(search.searchParams.get('engine')).toBe('postgres')
      expect(search.searchParams.get('q')).toBe('agents production')
    }
  })

  test('a single word keeps the default engine', async () => {
    const { client, calls } = searchBackend()
    await kbSearch(client, { query: 'agents' })
    expect(calls.find((u) => u.pathname === '/api/v1/search')!.searchParams.get('engine')).toBeNull()
  })

  test('ranked modes reject a sort other than relevance instead of reporting one that did not run', async () => {
    for (const mode of ['keyword', 'semantic', 'hybrid'] as const) {
      const { client, calls } = searchBackend()
      await expect(kbSearch(client, { query: 'agents', mode, sort: 'title', order: 'asc' })).rejects.toThrow(/mode exact/)
      expect(calls).toHaveLength(0)
    }
    const { client } = searchBackend()
    const out = await kbSearch(client, { query: 'agents' })
    expect(out.query.sort).toBe('relevance')
  })
})

// ---------------------------------------------------------------------------
// PR 940 round 3 review fixes
// ---------------------------------------------------------------------------
describe('PR 940 round 3: kb_get_items, kb_highlights and ranked kb_search with a narrow credential', () => {
  const V = (n: number) => `3c000000-0000-4000-8000-${String(n).padStart(12, '0')}`

  test('kb_get_items with includeHighlights reports a key without highlight access as an error, not highlights: []', async () => {
    const { client } = backend((url) => {
      const asked = (url.searchParams.get('ids') ?? '').split(',')
      return ok({
        items: asked.map((id) => ({ ...listItem(id.toLowerCase()), content: 'body', contentLength: 4, notes: null })),
        missing: [],
        highlightsDenied: true,
      })
    })
    await expect(kbGetItems(client, { ids: [V(1)], includeHighlights: true })).rejects.toThrow(/highlight/i)
  })

  test('kb_highlights on a 403 says the key lacks highlight access, not "API key rejected"', async () => {
    const { client } = backend(() => ({
      status: 403,
      body: { success: false, code: 'API_KEY_SCOPE_INSUFFICIENT', message: 'API key lacks required scope(s): highlights:read' },
    }))
    const err = await kbHighlights(client, {}).then(
      () => null,
      (e: unknown) => e as Error,
    )
    expect(err).not.toBeNull()
    expect(err!.message).toContain('highlights:read')
    expect(err!.message).not.toContain('API key rejected')
  })

  test('kb_get_items keeps item notes inside the 60,000-character call budget', async () => {
    const { client } = backend((url) => {
      const asked = (url.searchParams.get('ids') ?? '').split(',')
      return ok({
        items: asked.map((id) => ({ ...listItem(id), content: 'z'.repeat(20_000), contentLength: 20_000, notes: 'n'.repeat(20_000) })),
        missing: [],
      })
    })
    const out = await kbGetItems(client, { ids: [V(1), V(2)], content: 'full' })
    // 20,000 text + 20,000 notes on the first item, 20,000 text on the second: nothing is left for its notes.
    expect(out.items.map((item) => [(item.content ?? '').length, (item.notes ?? '').length])).toEqual([
      [20_000, 20_000],
      [20_000, 0],
    ])
    expect(formatGetItemsText(out)).toContain('notes shortened to 0 characters')
  })

  test('kb_get_items preserves whole Unicode code points at a UTF-16 budget boundary', async () => {
    const { client } = backend(() => ok({
      items: [{ ...listItem(V(1)), content: 'a😀b', contentLength: 4, notes: null }],
    }))
    const out = await kbGetItems(client, { ids: [V(1)], contentChars: 2 })
    expect(out.items[0]).toMatchObject({ content: 'a', contentLength: 4, truncated: true })
  })

  test('ranked kb_search with a search-only key returns the /search fields when hydration is refused', async () => {
    const { client } = backend((url) => {
      if (url.pathname === '/api/v1/search') {
        return ok({
          hits: [{ id: V(7), url: 'https://example.com/7', title: 'Hit 7', description: 'd', createdAt: '2026-06-01T00:00:00.000Z' }],
          totalHits: 1,
          offset: 0,
          limit: 25,
        })
      }
      return { status: 403, body: { success: false, code: 'API_KEY_SCOPE_INSUFFICIENT', message: 'API key lacks required scope(s): items:read' } }
    })
    const out = await kbSearch(client, { query: 'agents' })
    expect(out.items.map((i) => i.id)).toEqual([V(7)])
    expect(out.notice ?? '').toContain('items:read')
  })

  test.each([429, 503])('ranked kb_search keeps search hits when hydration returns %i', async (status) => {
    const { client } = backend((url) => {
      if (url.pathname === '/api/v1/search') {
        return ok({ hits: [listItem(V(7), { title: 'Ranked hit' })], hasMore: false })
      }
      return { status, body: { success: false } }
    })
    const out = await kbSearch(client, { query: 'agents', limit: 1 })
    expect(out.items.map(({ id, title }) => ({ id, title }))).toEqual([{ id: V(7), title: 'Ranked hit' }])
    expect(out.page.nextCursor).toBeNull()
    expect(out.notice).toContain('Item details were unavailable')
  })

  test('ranked kb_search trusts the API hasMore: a short ranked list ends instead of repeating', async () => {
    const { client } = backend((url) => {
      if (url.pathname === '/api/v1/search') {
        return ok({
          hits: [{ id: V(8), url: 'https://example.com/8', title: 'Hit 8', description: 'd', createdAt: '2026-06-01T00:00:00.000Z' }],
          totalHits: 1,
          offset: Number(url.searchParams.get('offset') ?? '0'),
          limit: 1,
          hasMore: false,
        })
      }
      const wanted = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean)
      return ok({ items: wanted.map((id) => listItem(id)), nextCursor: null, hasMore: false })
    })
    const out = await kbSearch(client, { query: 'radiolgists', limit: 1 })
    expect(out.page.hasMore).toBe(false)
    expect(out.page.nextCursor).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// PR 940 findings 7, 6 (MCP half), 10: the real tool result (text fallback +
// structuredContent, notices and cursor included) stays under 200,000 UTF-8
// bytes; byte-capped pages continue at the first omitted row with no skips
// and no duplicates; cursors replay the origin window with an internal skip.
// ---------------------------------------------------------------------------
describe('PR 940: 200 KB tool-result cap and lossless continuation', () => {
  const BIG_ID = (i: number) => `e4000000-0000-4000-8000-${String(i).padStart(12, '0')}`
  const bigItem = (i: number) => ({
    id: BIG_ID(i),
    url: `https://example.com/${i}`.padEnd(2048, 'x'),
    title: `Ünïcode 标题 ${i}`, // multibyte metadata
    description: 'δ'.repeat(300),
    author: 'Zoë 中野',
    location: 'kb',
    status: 'unread',
    createdAt: '2026-06-01T00:00:00.000Z',
    trust: 'external',
    tags: [{ id: 't1', name: '機械学習' }],
    host: 'example.com',
  })

  const sizeOf = (out: unknown): number => {
    const def = TOOL_DEFINITIONS.find((t) => t.name === 'kb_search')!
    return Buffer.byteLength(JSON.stringify(toolResultFor(def, out)), 'utf8')
  }

  test('exact mode: 100 x 2048-char URLs stay under 200 KB (minimal and full), cursor exhausts without skips or dupes', async () => {
    for (const fields of ['minimal', 'full'] as const) {
      const all = Array.from({ length: 100 }, (_, i) => bigItem(i))
      const { client } = backend((url) => {
        const limit = Number(url.searchParams.get('limit'))
        const cursor = url.searchParams.get('cursor')
        const start = cursor ? Number(Buffer.from(cursor, 'base64url').toString()) : 0
        const page = all.slice(start, start + limit)
        const hasMore = start + limit < all.length
        return ok({
          items: page.map((item, index) => ({
            ...item, rowCursor: Buffer.from(String(start + index + 1)).toString('base64url'),
          })),
          nextCursor: hasMore ? Buffer.from(String(start + limit)).toString('base64url') : null,
          hasMore,
          ...(cursor ? {} : { total: 100, totalIsLowerBound: false }),
        })
      })
      const seen: string[] = []
      let cursor: string | undefined
      let pages = 0
      do {
        const out = await kbSearch(client, { limit: 100, fields, ...(cursor ? { cursor } : {}) })
        expect(sizeOf(out)).toBeLessThanOrEqual(200_000)
        expect(() => searchOutput.parse(out)).not.toThrow()
        seen.push(...out.items.map((item) => item.id))
        cursor = out.page.nextCursor ?? undefined
        pages += 1
        expect(pages).toBeLessThan(200)
      } while (cursor)
      expect(seen).toHaveLength(100)
      expect(new Set(seen).size).toBe(100)
      expect(seen).toEqual(all.map((item) => item.id))
    }
  })

  test('byte-capped exact continuation resumes after the last emitted sort key after insert and delete', async () => {
    const all = Array.from({ length: 100 }, (_, i) => ({ ...bigItem(i), order: i, rowCursor: String(i) }))
    const { client } = backend((url) => {
      const after = url.searchParams.get('cursor')
      return ok({ items: all.filter((item) => after === null || item.order > Number(after)), hasMore: false })
    })
    const first = await kbSearch(client, { limit: 100 })
    const expected = all.slice(first.items.length).map((item) => item.id)
    expect(first.page.nextCursor).toBeTruthy()
    all.shift()
    all.unshift({ ...bigItem(200), order: -5, rowCursor: '-5' }, { ...bigItem(201), order: -4, rowCursor: '-4' })
    const second = await kbSearch(client, { limit: 100, cursor: first.page.nextCursor! })
    expect(second.items.map((item) => item.id)).toEqual(expected.slice(0, second.items.length))
  })

  test('ranked keyword: continuation resumes at the first omitted hit (offset + returned), 100 big hits exhaust exactly once', async () => {
    const all = Array.from({ length: 100 }, (_, i) => bigItem(i))
    const { client } = backend((url) => {
      if (url.pathname === '/api/v1/search') {
        const offset = Number(url.searchParams.get('offset') ?? '0')
        const limit = Number(url.searchParams.get('limit'))
        return ok({ hits: all.slice(offset, offset + limit), totalHits: 100, hasMore: offset + limit < all.length })
      }
      const wanted = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean)
      return ok({ items: wanted.flatMap((id) => all.filter((x) => x.id === id)), nextCursor: null, hasMore: false })
    })
    const seen: string[] = []
    let cursor: string | undefined
    do {
      const out = await kbSearch(client, { query: 'agents', limit: 100, fields: 'full', ...(cursor ? { cursor } : {}) })
      expect(sizeOf(out)).toBeLessThanOrEqual(200_000)
      expect(() => searchOutput.parse(out)).not.toThrow()
      seen.push(...out.items.map((item) => item.id))
      cursor = out.page.nextCursor ?? undefined
    } while (cursor)
    expect(seen).toEqual(all.map((item) => item.id))
    expect(new Set(seen).size).toBe(100)
  })

  test('unfiltered semantic: one ranked REST window replayed with an opaque internal skip, no skipped rows', async () => {
    const all = Array.from({ length: 100 }, (_, i) => bigItem(i))
    const { client, calls } = backend((url) => {
      if (url.pathname === '/api/v1/search') {
        return ok({ hits: all, totalHits: 100, page: { filtersApplied: false }, meta: { appliedMode: 'semantic' } })
      }
      return ok({ items: listed(url), nextCursor: null, hasMore: false })
    })
    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const out = await kbSearch(client, { query: 'agents', mode: 'semantic', limit: 100, fields: 'minimal', ...(cursor ? { cursor } : {}) })
      expect(sizeOf(out)).toBeLessThanOrEqual(200_000)
      expect(() => searchOutput.parse(out)).not.toThrow()
      seen.push(...out.items.map((item) => item.id))
      cursor = out.page.nextCursor ?? undefined
      pages += 1
      expect(pages).toBeLessThan(50)
    } while (cursor)
    expect(seen).toEqual(all.map((item) => item.id))
    expect(new Set(seen).size).toBe(100)
    const offsets = calls.filter((u) => u.pathname === '/api/v1/search').map((u) => u.searchParams.get('offset') ?? '0')
    expect(new Set(offsets)).toEqual(new Set(['0']))
  })

  test('full fields over the cap drop to minimal with a notice and URLs unchanged', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ ...bigItem(i), rowCursor: String(i) }))
    const { client } = backend(() => ok({ items: rows, nextCursor: null, hasMore: false }))
    const out = await kbSearch(client, { limit: 100, fields: 'full' })
    expect(sizeOf(out)).toBeLessThanOrEqual(200_000)
    expect(out.query.fields).toBe('minimal')
    expect(out.notice).toContain('minimal fields')
    for (const item of out.items) expect(item.url).toBe(bigItem(Number(item.id.slice(-12))).url)
  })

  test('a semantic call downgraded to keyword ranks and pages normally, and the notice says keyword (appliedMode)', async () => {
    const hits = Array.from({ length: 3 }, (_, i) => ({ ...bigItem(i), url: `https://example.com/s${i}` }))
    const { client, calls } = backend((url) => {
      if (url.pathname === '/api/v1/search') {
        const offset = Number(url.searchParams.get('offset') ?? '0')
        return ok({
          hits: hits.slice(offset, offset + 1),
          totalHits: 3,
          hasMore: true,
          meta: { appliedMode: 'keyword', degraded: true },
        })
      }
      return ok({ items: listed(url), nextCursor: null, hasMore: false })
    })
    const first = await kbSearch(client, { query: 'agents', mode: 'semantic', limit: 1 })
    expect(first.query.mode).toBe('semantic')
    expect(first.query.appliedMode).toBe('keyword')
    expect(first.notice).toContain('keyword ranking')
    expect(first.page.hasMore).toBe(true)
    const second = await kbSearch(client, { query: 'agents', mode: 'semantic', limit: 1, cursor: first.page.nextCursor! })
    expect(second.items.map((i) => i.id)).toEqual([hits[1]!.id])
    expect(calls.filter((u) => u.pathname === '/api/v1/search')[1]!.searchParams.get('offset')).toBe('1')
    expect(calls.filter((u) => u.pathname === '/api/v1/search')[1]!.searchParams.get('mode')).toBe('keyword')
  })

  test('exact continuation accepts a cursor containing a multibyte REST sort key', async () => {
    const restCursor = Buffer.from(JSON.stringify({ sortKey: '漢'.repeat(1000) })).toString('base64url')
    const { client } = backend((url) => url.searchParams.get('cursor')
      ? ok({ items: [bigItem(1)], hasMore: false })
      : ok({ items: [bigItem(0)], hasMore: true, nextCursor: restCursor }))
    const first = await kbSearch(client, { sort: 'title', limit: 1 })
    const second = await kbSearch(client, { sort: 'title', limit: 1, cursor: first.page.nextCursor! })
    expect(second.items.map((item) => item.id)).toEqual([bigItem(1).id])
  })

  test.each([
    ['meilisearch', 'postgres'],
    ['postgres', 'meilisearch'],
  ] as const)('keyword continuation restarts when %s switches to %s', async (firstEngine, secondEngine) => {
    let engine = firstEngine
    const { client } = backend((url) => {
      if (url.pathname !== '/api/v1/search') return ok({ items: listed(url) })
      const offset = Number(url.searchParams.get('offset'))
      const hits = engine === 'meilisearch' ? [bigItem(0), bigItem(1)] : [bigItem(1), bigItem(0)]
      return ok({
        hits: hits.slice(offset, offset + 1),
        totalHits: hits.length,
        hasMore: offset === 0,
        meta: { appliedMode: 'keyword', engine },
      })
    })
    const input = { query: 'agents', limit: 1 }
    const first = await kbSearch(client, input)
    const cursor = first.page.nextCursor!
    const sameEngine = await kbSearch(client, { ...input, cursor })
    expect(sameEngine.items[0]!.id).not.toBe(first.items[0]!.id)
    expect(sameEngine.page.hasMore).toBe(false)

    engine = secondEngine
    await expect(kbSearch(client, { ...input, cursor })).rejects.toThrow(/engine changed.*restart/i)
    expect(decodeSearchCursor(cursor)?.engine).toBe(firstEngine)
  })

  test('highlights stay within the result budget and resume after the emitted prefix', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({
      id: String(i), itemId: 'item-1', text: '漢'.repeat(4500), note: 'n'.repeat(2000),
    }))
    const { client, calls } = backend((url) => {
      const after = url.searchParams.get('cursor')
      return ok({ items: rows.slice(after === null ? 0 : Number(after) + 1), hasMore: false })
    })
    const seen: string[] = []
    let cursor: string | undefined
    for (let i = 0; i < rows.length; i++) {
      const page = await kbHighlights(client, { limit: 100, cursor })
      expect(Buffer.byteLength(JSON.stringify({
        content: [{ type: 'text', text: formatHighlightsText(page) }], structuredContent: page,
      }))).toBeLessThanOrEqual(200_000)
      seen.push(...page.highlights.map((row) => row.id))
      if (!page.page.nextCursor) break
      cursor = page.page.nextCursor
    }
    expect(seen).toEqual(rows.map((row) => row.id))
    expect(calls.length).toBeGreaterThan(1)
  })

  test('ranked hit keeps provenance (trust internal) from the API hit when hydration is refused', async () => {
    const { client } = backend((url) => {
      if (url.pathname === '/api/v1/search') {
        return ok({
          hits: [{ ...bigItem(0), trust: 'internal', url: 'https://example.com/internal' }],
          totalHits: 1,
          hasMore: false,
        })
      }
      return { status: 403, body: { success: false, code: 'API_KEY_SCOPE_INSUFFICIENT', message: 'no items:read' } }
    })
    const out = await kbSearch(client, { query: 'agents' })
    expect(out.items[0]!.trust).toBe('internal')
  })

  test('kb_get_items lowercases UUIDs before dedup and matching; a lowercase API reply is matched in input order', async () => {
    const A = 'e5000000-0000-4000-8000-00000000000a'
    const B = 'e5000000-0000-4000-8000-00000000000b'
    const { client, calls } = backend((url) => {
      const asked = (url.searchParams.get('ids') ?? '').split(',')
      return ok({
        items: asked.map((id) => ({ ...listItem(id.toLowerCase()), content: 'body', contentLength: 4, notes: null })),
        missing: [],
      })
    })
    const out = await kbGetItems(client, { ids: [A.toUpperCase(), B, A], content: 'none' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.searchParams.get('ids')).toBe(`${A},${B}`)
    expect(out.items.map((i) => i.id)).toEqual([A, B])
    expect(out.missing).toEqual([])
  })
})
