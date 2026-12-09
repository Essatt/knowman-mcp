/**
 * Shared cases for the typed-output tests: one mock REST API plus the calls
 * every hosted tool accepts, so the hosted route test (packages/api) and the
 * stdio test (packages/mcp) run the same full, minimal, truncated, partial,
 * older-server, empty and error cases against the same code.
 *
 * The mock answers with API payload shapes only. It never states what a tool
 * must return; the expected structuredContent in each case does.
 */
import { expect } from 'bun:test'
import { CONTENT_LIMIT } from '../../client'
import { formatGetItemsText, formatHighlightsText, formatSearchText, formatTaxonomyText } from '../../search-tools'

export const UUID_A = '3c000000-0000-4000-8000-000000000711'
export const UUID_B = '3c000000-0000-4000-8000-000000000712'
export const UUID_C = '3c000000-0000-4000-8000-000000000713'
export const URL_A = 'https://example.com/agents'
export const URL_B = 'https://example.com/robots'
export const SAVED_A = '2026-06-01T00:00:00.000Z'
export const SAVED_B = '2026-06-02T00:00:00.000Z'

export const HOSTED_TOOLS = ['kb_research', 'kb_search', 'kb_get_item', 'kb_get_items', 'kb_taxonomy', 'kb_highlights', 'kb_recent', 'kb_save'] as const
export type HostedTool = (typeof HOSTED_TOOLS)[number]

export type Scenario =
  | 'full' // every field the API can send
  | 'minimal' // the fewest fields a success can carry
  | 'truncated' // a result the tool had to cut
  | 'partial' // part of what was asked for: a page, missing ids, a half-finished write
  | 'older' // a payload shape an older server sends
  | 'bare' // an unknown server answering every route with the same empty body
  | 'nodata' // a success that carries no data
  | 'extra' // a newer server adding fields the tool does not map
  | 'error' // the API refuses

export interface ToolCase {
  tool: HostedTool
  scenario: Scenario
  args: Record<string, unknown>
  /** true: the call succeeds and the SDK client accepts its structuredContent against the listed outputSchema. */
  ok: boolean
  /** Exact structuredContent of a successful call (cases with a generated cursor use `check`). */
  structured?: unknown
  /** Further assertions on the structuredContent of a successful call. */
  check?: (structured: Record<string, any>) => void
  /** Exact text of a successful call (default: the text is derived from structuredContent). */
  text?: string
  /** Substring of the text of a failed call. */
  errorText?: string
}

const row = (id: string, title: string, slug: string, extra: Record<string, unknown> = {}) => ({
  id,
  url: `https://example.com/${slug}`,
  title,
  description: `About ${title.toLowerCase()}.`,
  author: 'Test author',
  location: 'kb',
  status: 'unread',
  createdAt: id === UUID_B ? SAVED_B : SAVED_A,
  updatedAt: '2026-06-03T00:00:00.000Z',
  trust: id === UUID_A ? 'internal' : 'external',
  host: 'example.com',
  tags: id === UUID_A ? [{ id: 'tag-ai', name: 'ai' }] : [],
  ...extra,
})

const rowFull = (id: string, title: string, slug: string, extra: Record<string, unknown> = {}) => ({
  ...row(id, title, slug),
  folderId: null,
  isFavorite: true,
  readingTime: 7,
  contentCategory: 'article',
  highlightCount: 3,
  hasNotes: true,
  rowCursor: `row-${id.slice(-3)}`,
  ...extra,
})

const ITEM_FULL = {
  ...row(UUID_A, 'Agents in production', 'agents'),
  content: 'Seeded content',
  media: [{ id: 'media-1', url: 'https://example.com/agents.png', type: 'image', orderIndex: 0, createdAt: SAVED_A }],
  social: { platform: 'x', author: 'Test author', verified: true },
  retweet: { kind: 'retweet', originalAuthor: 'Someone' },
}

const PASSAGE_A = { itemId: UUID_A, title: 'Agents in production', url: URL_A, savedAt: SAVED_A, score: 0.82, text: 'Roll out behind a flag.', trust: 'internal' }
const PASSAGE_B = { itemId: UUID_B, title: 'Robots on the shop floor', url: URL_B, savedAt: SAVED_B, score: 0.64, text: 'Keep a human in the loop.', trust: 'external' }
const MEMORY = { id: 'mem-1', kind: 'decision', text: 'Ship behind a flag.', sourceItemIds: [UUID_A], url: URL_A }

const research = (scenario: Scenario): unknown => {
  switch (scenario) {
    case 'full': return { coverage: 'partial', memories: [MEMORY], passages: [PASSAGE_A, PASSAGE_B] }
    case 'minimal': return { coverage: 'none', memories: [], passages: [], note: 'No saved item matched strongly enough.' }
    case 'truncated': return { coverage: 'partial', memories: [], passages: [PASSAGE_A], note: 'Showing 1 of 7 matching passages; raise max_passages for more.' }
    case 'partial': return { coverage: 'partial', memories: [MEMORY], passages: [] }
    case 'extra': return {
      coverage: 'strong', memories: [MEMORY], passages: [PASSAGE_A, PASSAGE_B],
      answer: [{ type: 'text', text: 'Ship behind a flag [1].', paragraphId: 'p1' }],
      citations: [{ n: 1, itemId: UUID_A, title: 'Agents in production', site: 'example.com', savedAt: SAVED_A, thumbUrl: null, quote: 'Roll out behind a flag.' }],
      answerText: 'Ship behind a flag [1].',
    }
    case 'nodata': return null
    // older: the body the recorded main parity fixture answers research with.
    default: return { items: [] }
  }
}

/** A listing that pages with `limit` and `cursor` the way GET /api/v1/items does. */
function listPage(rows: Array<Record<string, unknown>>, limit: number, cursor: string | null) {
  const start = Number(cursor ?? 0)
  const page = rows.slice(start, start + limit)
  const hasMore = start + limit < rows.length
  return { items: page, nextCursor: hasMore ? String(start + limit) : null, hasMore }
}

const EMPTY_PAGE = { returned: 0, hasMore: false, nextCursor: null }
const EMPTY_SEARCH = { items: [], page: EMPTY_PAGE, query: { text: null, mode: 'exact', appliedMode: 'exact', sort: 'savedAt', order: 'desc', fields: 'standard', warnings: [] } }
const EMPTY_TAXONOMY = { total: 0, totalIsLowerBound: false, truncated: [], tags: [], folders: [], locations: [] }
const EMPTY_HIGHLIGHTS = { highlights: [], page: EMPTY_PAGE }
const ROW_A = { id: UUID_A, title: 'Agents in production', url: URL_A, snippet: 'About agents in production.', savedAt: SAVED_A, location: 'kb', trust: 'internal' }
const ROW_B = { id: UUID_B, title: 'Robots on the shop floor', url: URL_B, snippet: 'About robots on the shop floor.', savedAt: SAVED_B, location: 'kb', trust: 'external' }
const ROW_C = { id: UUID_C, title: 'Third', url: 'https://example.com/third', snippet: 'About third.', savedAt: SAVED_A, location: 'kb', trust: 'external' }

type CaseRest = Omit<ToolCase, 'tool' | 'scenario' | 'args'>

/** One tool's rows of the table: scenario, call arguments, then what the result must be. */
const cases = (tool: HostedTool, entries: Array<[Scenario, Record<string, unknown>, CaseRest]>): ToolCase[] =>
  entries.map(([scenario, args, rest]) => ({ ...rest, tool, scenario, args }))

export const TOOL_CASES: ToolCase[] = [
  // kb_research: the research result is the structuredContent, unchanged.
  ...cases('kb_research', [
    ['full', { question: 'How do we ship agents?' }, { ok: true, structured: research('full') }],
    ['minimal', { question: 'hello' }, { ok: true, structured: research('minimal') }],
    ['truncated', { question: 'hello' }, { ok: true, structured: research('truncated') }],
    ['partial', { question: 'hello' }, { ok: true, structured: research('partial') }],
    ['extra', { question: 'hello' }, { ok: true, structured: research('extra') }],
    ['older', { question: 'hello' }, { ok: true, structured: { items: [] } }],
    ['bare', { question: 'hello' }, { ok: true, structured: { items: [] } }],
    // A success whose payload is not an object returns the schema's empty result; the text stays `null`.
    ['nodata', { question: 'hello' }, { ok: true, structured: {}, text: 'null' }],
    ['error', { question: 'hello' }, { ok: false, errorText: 'Tool execution failed.' }],
  ]),

  // kb_search
  ...cases('kb_search', [
    ['full', { fields: 'full', includeTotal: true }, { ok: true, check: (s) => {
      expect(s.page).toMatchObject({ returned: 2, hasMore: false, nextCursor: null, total: 2, totalIsLowerBound: false })
      expect(s.query).toEqual({ text: null, mode: 'exact', appliedMode: 'exact', sort: 'savedAt', order: 'desc', fields: 'full', warnings: [] })
      expect(s.notice).toBeUndefined()
      expect(s.items[0]).toMatchObject({
        id: UUID_B, title: 'Robots on the shop floor', url: URL_B, host: 'example.com', savedAt: SAVED_B, location: 'kb', trust: 'external',
        tags: [], snippet: 'About robots on the shop floor.', author: 'Test author', folderId: null, status: 'unread', isFavorite: true,
        readingTime: 7, contentCategory: 'article', updatedAt: '2026-06-03T00:00:00.000Z', highlightCount: 3, hasNotes: true,
      })
    } }],
    ['full', { query: 'agents' }, { ok: true, check: (s) => {
      expect(s.query).toMatchObject({ text: 'agents', mode: 'keyword', appliedMode: 'keyword', sort: 'relevance', order: 'desc' })
      expect(s.items.map((item: { id: string }) => item.id)).toEqual([UUID_A])
      expect(s.page.hasMore).toBe(false)
    } }],
    ['minimal', {}, { ok: true, structured: EMPTY_SEARCH }],
    ['bare', {}, { ok: true, structured: EMPTY_SEARCH }],
    ['nodata', {}, { ok: true, structured: EMPTY_SEARCH }],
    // Two rows of 110 KB do not fit the 200 KB result budget: the fields drop to minimal and the page keeps one row.
    ['truncated', { limit: 2 }, { ok: true, check: (s) => {
      expect(s.items).toHaveLength(1)
      expect(Object.keys(s.items[0]).sort()).toEqual(['host', 'id', 'location', 'savedAt', 'title', 'trust', 'url'])
      expect(s.query.fields).toBe('minimal')
      expect(s.notice).toContain('Only 1 of 2 rows fit under 200 KB')
      expect(s.page).toMatchObject({ returned: 1, hasMore: true })
      expect(typeof s.page.nextCursor).toBe('string')
    } }],
    ['partial', { limit: 1 }, { ok: true, check: (s) => {
      expect(s.items).toHaveLength(1)
      expect(s.page).toMatchObject({ returned: 1, hasMore: true })
      expect(typeof s.page.nextCursor).toBe('string')
    } }],
    // Pre-trust rows fall back to external; a null URL and no location become '' and null.
    ['older', {}, { ok: true, structured: { items: [{ id: UUID_A, title: null, url: '', host: null, savedAt: null, location: null, trust: 'external', tags: [], snippet: null, author: null }], page: { returned: 1, hasMore: false, nextCursor: null }, query: EMPTY_SEARCH.query } }],
    ['error', {}, { ok: false, errorText: 'Tool execution failed.' }],
  ]),

  // kb_get_item: the item is the structuredContent; the text is the same JSON.
  ...cases('kb_get_item', [
    ['full', { id: UUID_A }, { ok: true, structured: {
      id: UUID_A, title: 'Agents in production', url: URL_A, author: 'Test author', savedAt: SAVED_A, location: 'kb', tags: ['ai'],
      content: 'Seeded content', truncated: false, trust: 'internal', media: ITEM_FULL.media, retweet: ITEM_FULL.retweet, social: ITEM_FULL.social,
    } }],
    // No author, no tags, no trust, no capture: the keys the API omits stay omitted.
    ['minimal', { id: UUID_A }, { ok: true, structured: { id: UUID_A, title: null, url: URL_A, savedAt: SAVED_A, location: 'inbox', tags: [], content: '', truncated: false } }],
    ['truncated', { id: UUID_A }, { ok: true, structured: {
      id: UUID_A, title: 'Agents in production', url: URL_A, author: 'Test author', savedAt: SAVED_A, location: 'kb', tags: ['ai'],
      content: 'x'.repeat(CONTENT_LIMIT), truncated: true, trust: 'internal',
    } }],
    // The capture is still pending: the item exists, its text is empty.
    ['partial', { id: UUID_A }, { ok: true, structured: {
      id: UUID_A, title: 'Agents in production', url: URL_A, author: 'Test author', savedAt: SAVED_A, location: 'inbox', tags: ['ai'], content: '', truncated: false, trust: 'internal',
    } }],
    // An older server sends the bare item, without the { item } envelope and without trust.
    ['older', { id: UUID_A }, { ok: true, structured: { id: UUID_A, title: 'Older item', url: URL_A, savedAt: '2026-01-01T00:00:00Z', location: 'inbox', tags: [], content: 'Older content', truncated: false } }],
    ['bare', { id: UUID_A }, { ok: true, structured: { tags: [], content: '', truncated: false } }],
    // Nested API payloads keep fields this server does not map.
    ['extra', { id: UUID_A }, { ok: true, structured: {
      id: UUID_A, title: 'Agents in production', url: URL_A, author: 'Test author', savedAt: SAVED_A, location: 'kb', tags: ['ai'],
      content: 'Seeded content', truncated: false, trust: 'internal',
      media: [{ ...ITEM_FULL.media[0], width: 1200, blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj' }],
      retweet: { ...ITEM_FULL.retweet, originalHandle: 'someone' },
      social: { ...ITEM_FULL.social, likeCount: 12 },
    } }],
    ['nodata', { id: UUID_A }, { ok: false, errorText: 'Tool execution failed.' }],
    ['error', { id: UUID_A }, { ok: false, errorText: 'Tool execution failed.' }],
  ]),

  // kb_get_items
  ...cases('kb_get_items', [
    ['full', { ids: [UUID_A], includeHighlights: true }, { ok: true, check: (s) => {
      expect(s.missing).toEqual([])
      expect(s).not.toHaveProperty('notice')
      expect(s.items[0]).toMatchObject({
        id: UUID_A, title: 'Agents in production', url: URL_A, host: 'example.com', author: 'Test author', savedAt: SAVED_A, location: 'kb',
        trust: 'internal', tags: ['ai'], notes: 'My note', content: 'Body text', contentLength: 9, truncated: false,
        highlights: [{ id: 'hl-1', text: 'quoted', note: 'hl note', createdAt: SAVED_A }],
      })
    } }],
    ['minimal', { ids: [UUID_A], content: 'none' }, { ok: true, structured: { items: [{ id: UUID_A, title: null, url: URL_A, host: 'example.com', author: null, savedAt: SAVED_A, location: 'inbox', trust: 'external', tags: [], notes: null }], missing: [] } }],
    ['truncated', { ids: [UUID_A], includeHighlights: true }, { ok: true, check: (s) => {
      const item = s.items[0]
      expect(item.content).toHaveLength(500)
      expect(item.contentLength).toBe(5000)
      expect(item.truncated).toBe(true)
      expect(item.notes).toHaveLength(600)
      expect(item.notesTruncated).toBe(true)
      expect(item.highlights.map((highlight: { id: string }) => highlight.id)).toEqual(['hl-1'])
      expect(item.highlightsTruncated).toBe(true)
      expect(s.notice).toContain('Some highlights were left out')
    } }],
    ['partial', { ids: [UUID_A, UUID_B] }, { ok: true, check: (s) => {
      expect(s.items.map((item: { id: string }) => item.id)).toEqual([UUID_A])
      expect(s.missing).toEqual([UUID_B])
    } }],
    // No tags, author or trust, and a null location.
    ['older', { ids: [UUID_A] }, { ok: true, structured: {
      items: [{ id: UUID_A, title: 'Older item', url: URL_A, host: 'example.com', author: null, savedAt: '2026-01-01T00:00:00Z', location: null, trust: 'external', tags: [], notes: null, content: 'Older content', contentLength: 13, truncated: false }],
      missing: [],
    } }],
    ['bare', { ids: [UUID_A] }, { ok: true, structured: { items: [], missing: [UUID_A] } }],
    ['nodata', { ids: [UUID_A] }, { ok: true, structured: { items: [], missing: [UUID_A] } }],
    ['error', { ids: [UUID_A] }, { ok: false, errorText: 'Tool execution failed.' }],
  ]),

  // kb_taxonomy
  ...cases('kb_taxonomy', [
    ['full', { include: ['tags', 'folders', 'hosts', 'sources', 'feeds', 'locations'] }, { ok: true, structured: {
      tags: [{ id: 'tag-ai', name: 'ai', count: 2 }], folders: [{ id: 'folder-1', name: 'Research', count: 1 }], hosts: [{ host: 'example.com', count: 2 }],
      sources: [{ sourceType: 'manual', count: 2 }], feeds: [{ id: 'feed-1', title: null, count: 1 }], locations: [{ location: 'kb', count: 2 }],
      total: 2, totalIsLowerBound: false, truncated: [{ kind: 'tags', returned: 2, distinct: 2 }],
    } }],
    ['minimal', {}, { ok: true, structured: EMPTY_TAXONOMY }],
    ['bare', {}, { ok: true, structured: EMPTY_TAXONOMY }],
    ['nodata', {}, { ok: true, structured: EMPTY_TAXONOMY }],
    ['truncated', { limit: 1 }, { ok: true, structured: { tags: [{ id: 'tag-ai', name: 'ai', count: 240 }], folders: [], locations: [], total: 240, totalIsLowerBound: true, truncated: [{ kind: 'tags', returned: 1, distinct: 240 }] } }],
    ['partial', { include: ['tags'] }, { ok: true, structured: { total: 2, totalIsLowerBound: false, truncated: [], tags: [{ id: 'tag-ai', name: 'ai', count: 2 }] } }],
    // Only one list is present and the count is absent.
    ['older', {}, { ok: true, structured: { total: 0, totalIsLowerBound: false, truncated: [], tags: [], folders: [], locations: [{ location: 'inbox', count: 1 }] } }],
    ['error', {}, { ok: false, errorText: 'Tool execution failed.' }],
  ]),

  // kb_highlights
  ...cases('kb_highlights', [
    ['full', {}, { ok: true, structured: {
      highlights: [{ id: 'hl-1', itemId: UUID_A, text: 'a highlighted line', note: 'my note', color: 'yellow', createdAt: SAVED_A, item: { id: UUID_A, title: 'Agents in production', url: URL_A } }],
      page: { returned: 1, hasMore: false, nextCursor: null },
    } }],
    // A highlight whose item is gone carries nulls.
    ['partial', {}, { ok: true, structured: {
      highlights: [{ id: 'hl-1', itemId: UUID_A, text: 'a highlighted line', note: null, color: null, createdAt: null, item: null }], page: { returned: 1, hasMore: false, nextCursor: null },
    } }],
    ['older', {}, { ok: true, structured: {
      highlights: [{ id: 'hl-1', itemId: UUID_A, text: 'older', note: null, color: null, createdAt: null, item: null }], page: { returned: 1, hasMore: false, nextCursor: null },
    } }],
    ['minimal', {}, { ok: true, structured: EMPTY_HIGHLIGHTS }],
    ['bare', {}, { ok: true, structured: EMPTY_HIGHLIGHTS }],
    ['nodata', {}, { ok: true, structured: EMPTY_HIGHLIGHTS }],
    ['truncated', {}, { ok: true, check: (s) => {
      expect(s.highlights).toHaveLength(1)
      expect(s.page).toMatchObject({ returned: 1, hasMore: true })
      expect(typeof s.page.nextCursor).toBe('string')
    } }],
    ['error', {}, { ok: false, errorText: 'Tool execution failed.' }],
  ]),

  // kb_recent: the rows are structuredContent.results; the text is the same JSON.
  ...cases('kb_recent', [
    ['full', {}, { ok: true, structured: { view: 'recent', results: [ROW_B, ROW_A] } }],
    ['minimal', {}, { ok: true, structured: { view: 'recent', results: [] } }],
    // A page cut by the limit: two of three rows.
    ['truncated', { limit: 2 }, { ok: true, structured: { view: 'recent', results: [ROW_C, ROW_B] } }],
    ['partial', { limit: 1, offset: 1 }, { ok: true, structured: { view: 'recent', results: [ROW_B] } }],
    // A null URL and title, and no description, location or saved date.
    ['older', {}, { ok: true, structured: { view: 'recent', results: [{ id: UUID_A, title: null, url: null, snippet: null, trust: 'external' }] } }],
    ['bare', {}, { ok: true, structured: { view: 'recent', results: [] } }],
    ['nodata', {}, { ok: true, structured: { view: 'recent', results: [] } }],
    ['extra', {}, { ok: true, structured: { view: 'recent', results: [ROW_B] } }],
    ['error', {}, { ok: false, errorText: 'Tool execution failed.' }],
  ]),

  // kb_save: the receipt is structuredContent.item; the text is the same JSON.
  ...cases('kb_save', [
    ['full', { url: URL_A, location: 'kb', note: 'Why it matters', trust: 'internal' }, { ok: true, structured: { view: 'save', item: { id: UUID_A, title: 'Agents in production', location: 'kb', status: 'unread', trust: 'internal', outcome: 'created' } } }],
    ['minimal', { url: URL_A }, { ok: true, structured: { view: 'save', item: { id: UUID_A, title: null, location: 'inbox', status: 'unread', trust: 'external' } } }],
    // The receipt carries a 5,000 character title as it is: the schema has no length constraint.
    ['truncated', { url: URL_A }, { ok: true, structured: { view: 'save', item: { id: UUID_A, title: 'T'.repeat(5000), location: 'inbox', status: 'unread', trust: 'external', outcome: 'created' } } }],
    // The save succeeded; adding to the Knowledge Base and writing the note both failed.
    ['partial', { url: URL_A, location: 'kb', note: 'never written' }, { ok: true, structured: { view: 'save', item: { id: UUID_A, title: 'Agents in production', location: 'inbox', status: 'unread', trust: 'external', outcome: 'created' } } }],
    // An older server acknowledges with the id, a null location and no outcome.
    ['older', { url: URL_A }, { ok: true, structured: { view: 'save', item: { id: UUID_A, title: 'Older shape', location: null, status: 'unread', trust: 'external' } } }],
    ['bare', { url: URL_A }, { ok: true, structured: { view: 'save', item: { trust: 'external' } } }],
    ['extra', { url: URL_A }, { ok: true, structured: { view: 'save', item: { id: UUID_A, title: 'Agents in production', location: 'inbox', status: 'unread', trust: 'external', outcome: 'readded', replaced: true } } }],
    ['error', { url: URL_A }, { ok: false, errorText: 'Tool execution failed.' }],
  ]),
]

const ok = (data: unknown, status = 200) => Response.json({ success: true, data }, { status })
const fail = (status: number, message: string) => Response.json({ success: false, code: 'FIXTURE_ERROR', message }, { status })

/**
 * The mock REST API. One function, no server: the hosted route test passes it
 * as appFetch and the stdio test as the client's fetch.
 */
export async function mockApi(request: Request, scenario: Scenario): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname
  const q = url.searchParams
  if (scenario === 'error') return fail(500, 'private upstream detail')
  if (scenario === 'bare') return ok({ items: [] })

  if (request.method === 'POST' && path === '/api/v1/research') return ok(research(scenario))

  if (request.method === 'GET' && path === '/api/v1/items') {
    if (scenario === 'minimal' || scenario === 'nodata') return ok({ items: [] })
    if (scenario === 'older') return ok({ items: [{ id: UUID_A, url: null, title: null }], hasMore: false })
    const rows = scenario === 'truncated' && q.get('includeRowCursors') === 'true'
      ? [rowFull(UUID_B, 'Robots on the shop floor', 'robots', { url: 'x'.repeat(110_000) }), rowFull(UUID_A, 'Agents in production', 'agents', { url: 'y'.repeat(110_000) })]
      : scenario === 'truncated' || scenario === 'partial'
        ? [row(UUID_C, 'Third', 'third'), row(UUID_B, 'Robots on the shop floor', 'robots'), row(UUID_A, 'Agents in production', 'agents')]
        : scenario === 'extra'
          ? [row(UUID_B, 'Robots on the shop floor', 'robots', { newField: 'ignored by the tools' })]
          : [rowFull(UUID_B, 'Robots on the shop floor', 'robots'), rowFull(UUID_A, 'Agents in production', 'agents')]
    // `ids` (the lookup of a ranked kb_search) names the items to answer with.
    const wanted = (q.get('ids') ?? '').split(',').filter(Boolean)
    const page = listPage(wanted.length > 0 ? rows.filter((item) => wanted.includes(String(item.id))) : rows, Number(q.get('limit') ?? '25'), q.get('cursor'))
    return ok({ ...page, ...(q.get('includeTotal') === 'true' ? { total: rows.length, totalIsLowerBound: false } : {}) })
  }

  if (request.method === 'GET' && path === '/api/v1/search') {
    const hits = scenario === 'minimal' || scenario === 'nodata' ? []
      : scenario === 'older' ? [{ id: UUID_A, title: null, url: null }]
      : scenario === 'partial' ? [row(UUID_C, 'Third', 'third'), row(UUID_B, 'Robots on the shop floor', 'robots')]
      : [row(UUID_A, 'Agents in production', 'agents')]
    return ok({ hits, totalHits: hits.length, offset: 0, limit: 25, hasMore: false, meta: { appliedMode: 'keyword', engine: 'postgres' } })
  }

  if (request.method === 'GET' && /^\/api\/v1\/items\/[0-9a-f-]{36}$/.test(path)) {
    if (scenario === 'nodata') return fail(404, 'Item not found')
    const item = scenario === 'full' ? ITEM_FULL
      : scenario === 'extra' ? { ...ITEM_FULL,
        media: [{ ...ITEM_FULL.media[0], width: 1200, blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj' }],
        retweet: { ...ITEM_FULL.retweet, originalHandle: 'someone' },
        social: { ...ITEM_FULL.social, likeCount: 12 } }
      : scenario === 'truncated' ? { ...row(UUID_A, 'Agents in production', 'agents'), content: 'x'.repeat(CONTENT_LIMIT + 1) }
      : scenario === 'partial' ? { ...row(UUID_A, 'Agents in production', 'agents'), location: 'inbox', content: '' }
      : scenario === 'older' ? { id: UUID_A, url: URL_A, title: 'Older item', createdAt: '2026-01-01T00:00:00Z', location: 'inbox', content: 'Older content', tags: [] }
      : { id: UUID_A, url: URL_A, title: null, location: 'inbox', createdAt: SAVED_A, content: '' }
    // An older server sends the bare item; current servers wrap it in { item }.
    return ok(scenario === 'older' ? item : { item })
  }

  if (request.method === 'GET' && path === '/api/v1/items/details') {
    if (scenario === 'nodata') return ok({ items: [], missing: [UUID_A] })
    if (scenario === 'minimal') return ok({ items: [{ id: UUID_A, url: URL_A, title: null, createdAt: SAVED_A, location: 'inbox' }], missing: [] })
    if (scenario === 'older') return ok({ items: [{ id: UUID_A, url: URL_A, title: 'Older item', createdAt: '2026-01-01T00:00:00Z', location: null, content: 'Older content' }] })
    const base = row(UUID_A, 'Agents in production', 'agents')
    const details = scenario === 'truncated'
      ? { ...base, content: 'c'.repeat(5000), contentLength: 5000, notes: 'n'.repeat(600), notesTruncated: true, highlights: [{ id: 'hl-1', text: 'quoted', note: 'hl note', createdAt: SAVED_A }], highlightTotal: 3 }
      : { ...base, notes: 'My note', content: 'Body text', highlights: [{ id: 'hl-1', text: 'quoted', note: 'hl note', createdAt: SAVED_A }], highlightTotal: 1 }
    return ok({ items: [details], missing: scenario === 'partial' ? [UUID_B] : [] })
  }

  if (request.method === 'GET' && path === '/api/v1/items/facets') {
    if (scenario === 'truncated') return ok({ tags: [{ id: 'tag-ai', name: 'ai', count: 240 }], truncated: { tags: { returned: 1, distinct: 240 } } })
    if (scenario === 'partial') return ok({ tags: [{ id: 'tag-ai', name: 'ai', count: 2 }] })
    if (scenario === 'older') return ok({ locations: [{ location: 'inbox', count: 1 }] })
    if (scenario === 'minimal' || scenario === 'nodata') return ok({})
    return ok({
      tags: [{ id: 'tag-ai', name: 'ai', count: 2 }], folders: [{ id: 'folder-1', name: 'Research', count: 1 }], hosts: [{ host: 'example.com', count: 2 }],
      sources: [{ sourceType: 'manual', count: 2 }], feeds: [{ id: 'feed-1', title: null, count: 1 }], locations: [{ location: 'kb', count: 2 }],
      truncated: { tags: { returned: 2, distinct: 2 } },
    })
  }

  if (request.method === 'GET' && path === '/api/v1/items/count') {
    return ok(scenario === 'truncated' ? { total: 240, totalIsLowerBound: true } : scenario === 'minimal' || scenario === 'nodata' || scenario === 'older' ? {} : { total: 2 })
  }

  if (request.method === 'GET' && path === '/api/v1/highlights') {
    const highlight = { id: 'hl-1', itemId: UUID_A, text: 'a highlighted line', note: 'my note', color: 'yellow', createdAt: SAVED_A, item: { id: UUID_A, title: 'Agents in production', url: URL_A } }
    if (scenario === 'full') return ok({ items: [highlight], nextCursor: null, hasMore: false })
    if (scenario === 'truncated') return ok({ items: [highlight], nextCursor: 'hl-2', hasMore: true })
    if (scenario === 'older') return ok({ items: [{ id: 'hl-1', itemId: UUID_A, text: 'older' }] })
    if (scenario === 'partial') return ok({ items: [{ id: highlight.id, itemId: UUID_A, text: highlight.text }], hasMore: false })
    return ok({})
  }

  if (request.method === 'POST' && path === '/api/v1/items') {
    if (scenario === 'older') return ok({ id: UUID_A, url: URL_A, title: 'Older shape', location: null, status: 'unread' })
    const item = scenario === 'minimal'
      ? { id: UUID_A, title: null, url: URL_A, location: 'inbox', status: 'unread' }
      : scenario === 'truncated' ? { id: UUID_A, title: 'T'.repeat(5000), url: URL_A, location: 'inbox', status: 'unread' }
      : { id: UUID_A, title: 'Agents in production', url: URL_A, location: 'inbox', status: 'unread' }
    if (scenario === 'extra') return ok({ item, outcome: 'readded', replaced: true, lifetimeSaves: 5, needsExtensionCapture: true })
    // minimal: no outcome, the fewest fields a success can carry.
    return ok(scenario === 'minimal' ? { item } : { item, outcome: 'created', lifetimeSaves: 5 }, 201)
  }

  if (request.method === 'POST' && path === `/api/v1/items/${UUID_A}/kb-member`) {
    return scenario === 'partial' ? fail(503, 'knowledge base unavailable') : ok({ success: true })
  }

  if (request.method === 'PATCH' && path === `/api/v1/items/${UUID_A}`) {
    return scenario === 'partial' ? fail(503, 'notes unavailable') : ok({ item: { id: UUID_A } })
  }

  return fail(404, `No fixture for ${request.method} ${path}`)
}

const FORMATTED: Record<string, (result: any) => string> = {
  kb_search: formatSearchText,
  kb_get_items: formatGetItemsText,
  kb_taxonomy: formatTaxonomyText,
  kb_highlights: formatHighlightsText,
}

/**
 * Everything a test asserts about one successful result: exactly one text
 * block, the structuredContent, then the text (an exact text, or the text
 * derived from the same data). Returns the structuredContent.
 */
export function expectSuccessfulResult(entry: ToolCase, result: { content: Array<{ type: string; text?: string }>; structuredContent?: unknown }, pretty: boolean): Record<string, any> {
  expect(result.content.map((block) => block.type)).toEqual(['text'])
  const text = result.content[0]!.text!
  const structured = result.structuredContent as Record<string, any>
  expect(structured).toBeDefined()
  if (entry.structured !== undefined) expect(structured).toEqual(entry.structured as Record<string, any>)
  entry.check?.(structured)
  if (entry.text !== undefined) expect(text).toBe(entry.text)
  else expectTextAndStructuredContentAgree(entry.tool, text, structured, pretty)
  return structured
}

/**
 * The text and the structuredContent of one result carry the same data: the
 * compact text of the four search tools, the JSON text of the other four
 * (hosted: compact; stdio: indented). A truncated stdio item adds only
 * `resourceUri`, which the text does not carry.
 */
export function expectTextAndStructuredContentAgree(tool: string, text: string, structured: Record<string, any>, pretty: boolean): void {
  const format = FORMATTED[tool]
  if (format) {
    expect(text).toBe(format(structured))
    return
  }
  const data = tool === 'kb_save' ? structured.item : tool === 'kb_recent' ? structured.results : structured
  const { resourceUri: _resourceUri, ...item } = data
  expect(text).toBe(JSON.stringify(tool === 'kb_get_item' ? item : data, null, pretty ? 2 : undefined))
}
