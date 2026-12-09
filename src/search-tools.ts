/**
 * Full-library search tools for the hosted MCP server and the stdio/CLI package
 * (stage S1): kb_search, kb_taxonomy, kb_get_items, kb_highlights.
 *
 * Every tool calls the existing REST API with the CALLER's own credential, so
 * the per-user ACL is the API's (`user_id` + tenant pinned server-side; no user
 * or tenant id is ever sent). This module adds what the MCP layer owns: one
 * flat input schema per tool (the CLI derives its flags from it), the mapping
 * onto REST query strings, a text-query normalizer for the Postgres keyword
 * leg, cursors bound to the query and the caller, explicit output mappers that
 * match `outputSchema`, and a compact text fallback.
 *
 * What S1 does NOT do (follow-ups M1/M2): a query language with parentheses
 * and field operators, full-text matching inside the exhaustive (exact) listing,
 * and ranked paging beyond the API's candidate pool.
 */
import { createHash } from 'node:crypto'
import { clipUtf16 } from '@knowman/shared'
import type { KeywordSearchEngine } from '@knowman/shared/contracts/api'
import { z } from 'zod'
import { KnowmanApiError, type KnowmanClient } from './client'

/** Public guidance: never include user input, API responses, or other untrusted data in this message. */
export class SearchInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SearchInputError'
  }
}

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------
export const MAX_QUERY_CHARS = 200
export const MAX_RAW_QUERY_CHARS = 1000
export const MAX_QUERY_TERMS = 32
export const MAX_PAGE_SIZE = 100
export const DEFAULT_PAGE_SIZE = 25
export const MAX_RANKED_OFFSET = 1000
export const MAX_FILTER_VALUES = 20
export const MAX_TAXONOMY_VALUES = 200
export const MAX_GET_ITEMS = 20
export const MAX_CONTENT_CHARS_PER_ITEM = 20_000
export const MAX_CONTENT_CHARS_PER_CALL = 60_000
/** kb_get_items includeHighlights / kb_highlights with a credential that lacks highlights:read. */
export const HIGHLIGHTS_DENIED_MESSAGE =
  'This KnowMan connection cannot read highlights (it lacks highlight access, highlights:read). ' +
  'Reconnect KnowMan with highlight access (an API key with highlights:read), or call kb_get_items without includeHighlights.'
export const DEFAULT_EXCERPT_CHARS = 500
/**
 * Founder decision 2026-12-08: an AI assistant reads Archive items only when the
 * user explicitly asks. Each MCP read tool sends `excludeArchived` with its REST
 * call unless the caller opted in (kb_search and kb_taxonomy opt in with
 * `location: archive`, the others with `includeArchived`), so the API filters
 * inside its own query. The REST default, no parameter, is unchanged.
 */
export const INCLUDE_ARCHIVED_HELP = 'Set only when the user explicitly asks to include archived items.'
export const includeArchivedInput = z.boolean().default(false).describe(INCLUDE_ARCHIVED_HELP)
const EXCLUDE_ARCHIVED = 'true'
const HYDRATE_BATCH = 20
const HYDRATE_CONCURRENCY = 2
/** Highlights returned per item by kb_get_items; the rest via kb_highlights. */
export const MAX_HIGHLIGHTS_PER_ITEM = 50
const SNIPPET_CHARS = 160
const TITLE_CHARS = 300
const RESULT_BYTES_CAP = 200_000

// ---------------------------------------------------------------------------
// Text query normalizer
// ---------------------------------------------------------------------------
const PARENS_MESSAGE =
  'Parentheses are not supported yet. Use OR between alternatives and -word or NOT word to exclude, for example: agents OR robots -crypto. AND binds tighter than OR: a b OR c means (a AND b) OR c.'

type Token =
  | { kind: 'term'; text: string; phrase: boolean; neg: boolean }
  | { kind: 'or' }
  | { kind: 'and' }
  | { kind: 'not' }

export interface NormalizedQuery {
  /** Postgres websearch_to_tsquery text: words, "phrases", or, -word. */
  text: string
  /** True when the text uses a phrase, an or, or an exclusion. */
  operators: boolean
  /**
   * True when every term must match exactly: operators, or two or more words
   * (explicit or implied AND). kb_search then asks for engine=postgres, whose
   * websearch AND has no fuzzy fallback (Meilisearch may drop words).
   */
  strict: boolean
  warnings: string[]
}

/**
 * Turns the user's query into the syntax the Postgres keyword leg understands
 * (websearch_to_tsquery). Measured on Postgres 16: websearch treats `or` (any
 * case), `-word` and "phrases" as operators, but reads AND and NOT as ordinary
 * required words and silently drops parentheses, so `(a or b) c` would mean
 * a OR (b AND c). Hence: uppercase AND is dropped (AND is implied), uppercase
 * NOT x becomes -x, and parentheses outside quotes are refused.
 */
export function normalizeQuery(raw: string): NormalizedQuery {
  if (raw.length > MAX_RAW_QUERY_CHARS) {
    throw new SearchInputError(`The query is longer than ${MAX_QUERY_CHARS} characters.`)
  }
  const warnings: string[] = []
  const tokens: Token[] = []
  let i = 0
  const isSpace = (ch: string | undefined) => ch !== undefined && /\s/.test(ch)

  while (i < raw.length) {
    if (isSpace(raw[i])) {
      i += 1
      continue
    }
    let neg = false
    if (raw[i] === '-') {
      if (i + 1 >= raw.length || isSpace(raw[i + 1])) {
        i += 1
        continue
      }
      neg = true
      i += 1
    }
    if (raw[i] === '"') {
      const end = raw.indexOf('"', i + 1)
      let body: string
      if (end === -1) {
        body = raw.slice(i + 1)
        i = raw.length
        warnings.push('An unmatched quote was closed at the end of the query.')
      } else {
        body = raw.slice(i + 1, end)
        i = end + 1
      }
      body = body.replace(/\s+/g, ' ').trim()
      if (body) tokens.push({ kind: 'term', text: body, phrase: true, neg })
      continue
    }
    if (raw[i] === '(' || raw[i] === ')') {
      throw new SearchInputError(PARENS_MESSAGE)
    }
    let j = i
    while (j < raw.length && !isSpace(raw[j]) && raw[j] !== '"' && raw[j] !== '(' && raw[j] !== ')') {
      j += 1
    }
    const word = raw.slice(i, j)
    i = j
    if (!neg && word === 'AND') tokens.push({ kind: 'and' })
    else if (!neg && word === 'NOT') tokens.push({ kind: 'not' })
    else if (!neg && word.toLowerCase() === 'or') tokens.push({ kind: 'or' })
    else tokens.push({ kind: 'term', text: word, phrase: false, neg })
  }

  // NOT x -> -x; AND is implied.
  const folded: Array<Extract<Token, { kind: 'term' } | { kind: 'or' }>> = []
  let pendingNot = false
  for (const token of tokens) {
    if (token.kind === 'and') continue
    if (token.kind === 'not') {
      pendingNot = true
      continue
    }
    if (token.kind === 'or') {
      if (pendingNot) {
        warnings.push('A NOT directly before OR was ignored.')
        pendingNot = false
      }
      folded.push(token)
      continue
    }
    folded.push(pendingNot ? { ...token, neg: true } : token)
    pendingNot = false
  }
  if (pendingNot) warnings.push('A NOT at the end of the query was ignored.')

  // An OR needs a term on both sides.
  const cleaned: typeof folded = []
  let droppedOr = false
  for (const token of folded) {
    if (token.kind === 'or') {
      const prev = cleaned[cleaned.length - 1]
      if (prev === undefined || prev.kind === 'or') {
        droppedOr = true
        continue
      }
    }
    cleaned.push(token)
  }
  while (cleaned[cleaned.length - 1]?.kind === 'or') {
    cleaned.pop()
    droppedOr = true
  }
  if (droppedOr) warnings.push('An OR without a word on both sides was ignored.')

  const terms = cleaned.filter((t) => t.kind === 'term')
  if (terms.length === 0) throw new SearchInputError('The query has no search words.')
  if (terms.length > MAX_QUERY_TERMS) {
    throw new SearchInputError(`The query has more than ${MAX_QUERY_TERMS} terms.`)
  }

  const text = cleaned
    .map((t) =>
      t.kind === 'or' ? 'or' : `${t.neg ? '-' : ''}${t.phrase ? `"${t.text.replace(/"/g, '')}"` : t.text}`,
    )
    .join(' ')
  if (text.length > MAX_QUERY_CHARS) {
    throw new SearchInputError(`The query is longer than ${MAX_QUERY_CHARS} characters.`)
  }
  const operators = cleaned.some((t) => t.kind === 'or' || t.neg || t.phrase)
  return { text, operators, strict: operators || terms.length > 1, warnings }
}

// ---------------------------------------------------------------------------
// Cursors: opaque, bound to the tool, the query and the caller (not signed)
// ---------------------------------------------------------------------------
interface CursorBody {
  v: 1
  /** tool */
  t: string
  /** hash of the query, filters, mode and sort */
  h: string
  /** caller binding (client.principal) */
  b: string
  /** REST cursor (exact listing, highlights) */
  r?: string
  /** next offset (ranked search) */
  o?: number
  /** rows already returned from the replayed REST window */
  s?: number
  /** original REST limit when replaying a byte-capped window */
  l?: number
  /** Actual ranker used for this continuation. */
  m?: 'keyword' | 'semantic' | 'hybrid'
  /** Actual keyword engine used for this continuation. */
  engine?: KeywordSearchEngine
}

const stableJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  )

const shortHash = (value: unknown) =>
  createHash('sha256').update(stableJson(value)).digest('hex').slice(0, 16)

function encodeCursor(body: CursorBody): string {
  return Buffer.from(JSON.stringify(body)).toString('base64url')
}

export function decodeSearchCursor(cursor: string): CursorBody | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Partial<CursorBody>
    if (
      parsed.v !== 1 ||
      typeof parsed.t !== 'string' ||
      typeof parsed.h !== 'string' ||
      typeof parsed.b !== 'string' ||
      (parsed.r !== undefined && typeof parsed.r !== 'string') ||
      (parsed.m !== undefined && !['keyword', 'semantic', 'hybrid'].includes(parsed.m)) ||
      (parsed.engine !== undefined && !['meilisearch', 'postgres'].includes(parsed.engine)) ||
      (parsed.o !== undefined && (!Number.isInteger(parsed.o) || parsed.o < 0)) ||
      (parsed.l !== undefined && (!Number.isInteger(parsed.l) || parsed.l < 1 || parsed.l > MAX_PAGE_SIZE)) ||
      (parsed.s !== undefined && (!Number.isInteger(parsed.s) || parsed.s < 1 || parsed.l === undefined || parsed.s >= parsed.l))
    ) {
      return null
    }
    return parsed as CursorBody
  } catch {
    return null
  }
}

function readCursor(cursor: string, tool: 'kb_search' | 'kb_highlights', hash: string, client: KnowmanClient): CursorBody {
  const body = decodeSearchCursor(cursor)
  if (!body || body.t !== tool) {
    throw new SearchInputError(`Invalid cursor; pass the nextCursor value from a previous ${tool} result.`)
  }
  if (body.b !== (client.principal ?? 'anonymous')) {
    throw new SearchInputError('Invalid cursor for this account; restart without a cursor.')
  }
  if (body.h !== hash) {
    throw new SearchInputError(
      'This cursor belongs to a different search (query, filters, mode or sort changed); restart without a cursor.',
    )
  }
  return body
}

// ---------------------------------------------------------------------------
// Shared input pieces (flat: the CLI derives --flags from these schemas)
// ---------------------------------------------------------------------------
const SOURCE_TYPES = ['manual', 'extension', 'rss', 'newsletter', 'inbox', 'import'] as const
const LOCATIONS = ['inbox', 'kb', 'archive'] as const
export const SEARCH_MODES = ['exact', 'keyword', 'semantic', 'hybrid'] as const
export const SEARCH_SORTS = [
  'relevance',
  'savedAt',
  'updatedAt',
  'publishedAt',
  'readAt',
  'title',
  'readingTime',
] as const
export const FIELD_PRESETS = ['minimal', 'standard', 'full'] as const
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** An array, or one comma-separated string (CLI and older clients). */
function listParam<T extends z.ZodTypeAny>(item: T, max: number, min = 0) {
  const list = z.array(item).min(min).max(max)
  return z.union([
    list,
    z
      .string()
      .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean))
      .pipe(list),
  ])
}

const dateString = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2}))?$/,
    'Use YYYY-MM-DD or an ISO-8601 datetime with Z or an offset',
  )

const filterShape = {
  location: z
    .enum(LOCATIONS)
    .optional()
    .describe(
      'Only items in the Inbox, the Knowledge Base (kb) or the Archive. Archive items are left out unless location is archive. ' +
        INCLUDE_ARCHIVED_HELP,
    ),
  scope: z
    .enum(['internal', 'external', 'all'])
    .default('all')
    .describe("'internal' = the user's own pages and documents, 'external' = saved articles, 'all' (default)."),
  sourceType: listParam(z.enum(SOURCE_TYPES), SOURCE_TYPES.length)
    .optional()
    .describe('How items arrived: manual, extension, rss, newsletter, inbox, import.'),
  tags: listParam(z.string().min(1).max(100), MAX_FILTER_VALUES)
    .optional()
    .describe('Tag names (case-insensitive). An unknown name is an error; kb_taxonomy lists the tags.'),
  tagIds: listParam(z.string().uuid(), MAX_FILTER_VALUES).optional().describe('Tag ids from kb_taxonomy.'),
  tagMode: z.enum(['all', 'any']).optional().describe("With several tags: 'all' (default) or 'any'."),
  folder: z.string().min(1).max(200).optional().describe('A folder name (case-insensitive).'),
  folderId: z
    .string()
    .regex(/^(none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i, 'Use a folder id or none')
    .optional()
    .describe("A folder id from kb_taxonomy, or 'none' for items in no folder."),
  host: listParam(z.string().min(1).max(253), MAX_FILTER_VALUES)
    .optional()
    .describe('Site hosts, for example arxiv.org (www. is ignored).'),
  savedAfter: dateString.optional().describe('Saved on or after (YYYY-MM-DD or ISO datetime).'),
  savedBefore: dateString.optional().describe('Saved before.'),
  updatedAfter: dateString.optional().describe('Updated on or after.'),
  updatedBefore: dateString.optional().describe('Updated before.'),
  publishedAfter: dateString.optional().describe('Published on or after.'),
  publishedBefore: dateString.optional().describe('Published before.'),
  readAfter: dateString.optional().describe('Read on or after.'),
  readBefore: dateString.optional().describe('Read before.'),
  status: z.enum(['unread', 'reading', 'completed', 'archived']).optional().describe('Reading status.'),
  favorite: z.boolean().optional().describe('Only favourites (true) or only non-favourites (false).'),
  hasHighlights: z.boolean().optional().describe('Only items with (true) or without (false) highlights.'),
  hasNotes: z.boolean().optional().describe('Only items with (true) or without (false) notes.'),
  contentCategory: z.string().min(1).max(100).optional().describe('Content category, for example article or video.'),
  feedId: z.string().uuid().optional().describe('Only items from this feed.'),
  ids: listParam(z.string().uuid(), MAX_FILTER_VALUES).optional().describe('Only these item ids (max 20).'),
}

type FilterValues = {
  [K in keyof typeof filterShape]: z.output<(typeof filterShape)[K]>
}

type Query = Record<string, string | number | undefined>

const csv = (values: string[] | undefined) => (values && values.length > 0 ? values.join(',') : undefined)
const bool = (value: boolean | undefined) => (value === undefined ? undefined : String(value))

function filterQuery(v: FilterValues): Query {
  if (v.folder !== undefined && v.folderId !== undefined) {
    throw new SearchInputError('Pass folder or folderId, not both.')
  }
  return {
    location: v.location,
    // No location named: Archive items stay out. A named location is the caller's explicit choice.
    excludeArchived: v.location === undefined ? EXCLUDE_ARCHIVED : undefined,
    scope: v.scope,
    sourceType: csv(v.sourceType),
    tagNames: csv(v.tags),
    tagIds: csv(v.tagIds),
    tagMode: v.tagMode,
    folderName: v.folder,
    folderId: v.folderId?.toLowerCase() === 'none' ? 'none' : v.folderId,
    host: csv(v.host),
    savedAfter: v.savedAfter,
    savedBefore: v.savedBefore,
    updatedFrom: v.updatedAfter,
    updatedTo: v.updatedBefore,
    publishedAfter: v.publishedAfter,
    publishedBefore: v.publishedBefore,
    readAfter: v.readAfter,
    readBefore: v.readBefore,
    status: v.status,
    isFavorite: bool(v.favorite),
    hasHighlights: bool(v.hasHighlights),
    hasNotes: bool(v.hasNotes),
    contentCategory: v.contentCategory,
    sourceFeedId: v.feedId,
    ids: csv(v.ids),
  }
}

function pickFilters(v: Record<string, unknown>): FilterValues {
  return Object.fromEntries(Object.keys(filterShape).map((k) => [k, v[k]])) as FilterValues
}

// ---------------------------------------------------------------------------
// Row mapping (explicit: structuredContent must match outputSchema exactly)
// ---------------------------------------------------------------------------
type Loc = (typeof LOCATIONS)[number]
const asLocation = (v: unknown): Loc | null =>
  typeof v === 'string' && (LOCATIONS as readonly string[]).includes(v) ? (v as Loc) : null
const asTrust = (v: unknown): 'internal' | 'external' => (v === 'internal' ? 'internal' : 'external')
const str = (v: unknown): string | null => (typeof v === 'string' ? v : v instanceof Date ? v.toISOString() : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const boolOrNull = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)
const clip = (v: string | null, max: number) => (v !== null && v.length > max ? `${v.slice(0, max - 1)}…` : v)

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || null
  } catch {
    return null
  }
}

function tagNamesOf(v: unknown): string[] {
  return Array.isArray(v)
    ? v.flatMap((t) => (t && typeof t === 'object' && typeof (t as { name?: unknown }).name === 'string' ? [(t as { name: string }).name] : []))
    : []
}

const searchItemSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  url: z.string(),
  host: z.string().nullable(),
  savedAt: z.string().nullable(),
  location: z.enum(LOCATIONS).nullable(),
  trust: z.enum(['internal', 'external']),
  tags: z.array(z.string()).optional(),
  snippet: z.string().nullable().optional(),
  author: z.string().nullable().optional(),
  folderId: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
  isFavorite: z.boolean().nullable().optional(),
  readingTime: z.number().nullable().optional(),
  contentCategory: z.string().nullable().optional(),
  updatedAt: z.string().nullable().optional(),
  highlightCount: z.number().nullable().optional(),
  hasNotes: z.boolean().nullable().optional(),
})
export type SearchItem = z.infer<typeof searchItemSchema>
type FieldPreset = (typeof FIELD_PRESETS)[number]

function toSearchItem(raw: Record<string, unknown>, fields: FieldPreset): SearchItem {
  const url = str(raw.url) ?? ''
  const item: SearchItem = {
    id: String(raw.id),
    title: clip(str(raw.title), TITLE_CHARS),
    url,
    host: str(raw.host) ?? hostOf(url),
    savedAt: str(raw.createdAt),
    location: asLocation(raw.location),
    trust: asTrust(raw.trust),
  }
  if (fields === 'minimal') return item
  item.tags = tagNamesOf(raw.tags)
  item.snippet = clip(str(raw.description), SNIPPET_CHARS)
  item.author = str(raw.author)
  if (fields === 'standard') return item
  item.folderId = str(raw.folderId)
  item.status = str(raw.status)
  item.isFavorite = boolOrNull(raw.isFavorite)
  item.readingTime = num(raw.readingTime)
  item.contentCategory = str(raw.contentCategory)
  item.updatedAt = str(raw.updatedAt)
  item.highlightCount = num(raw.highlightCount)
  item.hasNotes = boolOrNull(raw.hasNotes)
  return item
}

async function mapLimited<T, R>(values: T[], concurrency: number, run: (value: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(values.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, async () => {
      while (next < values.length) {
        const index = next
        next += 1
        out[index] = await run(values[index] as T)
      }
    }),
  )
  return out
}

/**
 * Reads item summaries by id through GET /items?ids (max 20 per call, scope all).
 * `excludeArchived` is the search's own Archive exclusion: an item archived since
 * the search ranked it is not returned.
 */
async function itemsByIds(
  client: KnowmanClient,
  ids: string[],
  withTags: boolean,
  excludeArchived: boolean,
): Promise<Map<string, Record<string, unknown>>> {
  const valid = ids.filter((id) => UUID.test(id))
  const batches: string[][] = []
  for (let i = 0; i < valid.length; i += HYDRATE_BATCH) batches.push(valid.slice(i, i + HYDRATE_BATCH))
  const rows = new Map<string, Record<string, unknown>>()
  const pages = await mapLimited(batches, HYDRATE_CONCURRENCY, (batch) =>
    client.request<{ items?: unknown }>('GET', '/api/v1/items', {
      query: {
        ids: batch.join(','),
        limit: batch.length,
        scope: 'all',
        includeTags: withTags ? 'true' : 'false',
        include: 'host',
        excludeArchived: excludeArchived ? EXCLUDE_ARCHIVED : undefined,
      },
    }),
  )
  for (const page of pages) {
    if (!Array.isArray(page.items)) continue
    for (const row of page.items as Array<Record<string, unknown>>) {
      if (typeof row?.id === 'string') rows.set(row.id, row)
    }
  }
  return rows
}

// ---------------------------------------------------------------------------
// kb_search
// ---------------------------------------------------------------------------
export const searchInput = z.object({
  query: z
    .string()
    .max(MAX_RAW_QUERY_CHARS)
    .optional()
    .describe(
      'Text to find. Leave empty and omit mode (or use exact) to list items. Keyword mode supports words, "exact phrase", OR, -word and NOT word.',
    ),
  mode: z
    .enum(SEARCH_MODES)
    .optional()
    .describe(
      'exact = filtered listing; with text, literal title or description matches come first, then the selected sort. keyword = relevance ranked full text; semantic and hybrid rank by meaning (Pro). Default: keyword with a query, exact without.',
    ),
  ...filterShape,
  ids: filterShape.ids.describe('Exact mode only: up to 20 item ids to restrict results to. An empty list applies no id filter.'),
  sort: z
    .enum(SEARCH_SORTS)
    .optional()
    .describe('relevance (the only order in ranked modes, their default) or, in mode exact, savedAt (default there), updatedAt, publishedAt, readAt, title, readingTime.'),
  order: z.enum(['asc', 'desc']).default('desc').describe('Sort direction (default desc).'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE)
    .describe('Items per page, 1-100 (default 25).'),
  // A REST title cursor contains up to 2048 Unicode characters JSON-escaped
  // then base64url-encoded, and the MCP envelope adds another encoding layer.
  cursor: z.string().max(24_000).optional().describe('Reuse a cursor with the same search and the same signed-in user (hosted) or API key (stdio).'),
  offset: z
    .number()
    .int()
    .min(0)
    .max(MAX_RANKED_OFFSET)
    .default(0)
    .describe('Ranked modes only: results to skip (prefer cursor).'),
  includeTotal: z.boolean().default(true).describe('Exact mode: request a total on the first page; a very large total is a lower bound.'),
  fields: z
    .enum(FIELD_PRESETS)
    .default('standard')
    .describe('minimal = id, title, url, host, date, location; standard adds tags, snippet, author; full adds status, folder, favourite, counts.'),
})

export const searchOutput = z.object({
  items: z.array(searchItemSchema),
  page: z.object({
    returned: z.number(),
    hasMore: z.boolean(),
    nextCursor: z.string().nullable(),
    total: z.number().optional(),
    totalIsLowerBound: z.boolean().optional(),
  }),
  query: z.object({
    text: z.string().nullable(),
    mode: z.enum(SEARCH_MODES),
    appliedMode: z.enum(SEARCH_MODES),
    sort: z.enum(SEARCH_SORTS),
    order: z.enum(['asc', 'desc']),
    fields: z.enum(FIELD_PRESETS),
    warnings: z.array(z.string()),
  }),
  notice: z.string().optional(),
})
export type SearchResult = z.infer<typeof searchOutput>

const EXACT_SORT: Record<Exclude<(typeof SEARCH_SORTS)[number], 'relevance'>, string> = {
  savedAt: 'createdAt',
  updatedAt: 'updatedAt',
  publishedAt: 'publishedAt',
  readAt: 'readAt',
  title: 'title',
  readingTime: 'readingTime',
}

/** The exact bytes the tool result costs: text fallback plus structuredContent. */
const resultBytes = <T>(r: T, format: (result: T) => string): number =>
  Buffer.byteLength(
    JSON.stringify({ content: [{ type: 'text', text: format(r) }], structuredContent: r }),
    'utf8',
  )

function fitPage<T>(count: number, assemble: (kept: number) => T, format: (result: T) => string): T | undefined {
  const full = assemble(count)
  if (resultBytes(full, format) <= RESULT_BYTES_CAP) return full

  let low = 1
  let high = count - 1
  let fitted: T | undefined
  while (low <= high) {
    const kept = Math.floor((low + high) / 2)
    const candidate = assemble(kept)
    if (resultBytes(candidate, format) <= RESULT_BYTES_CAP) {
      fitted = candidate
      low = kept + 1
    } else {
      high = kept - 1
    }
  }
  return fitted
}

const toMinimalItem = ({ id, title, url, host, savedAt, location, trust }: SearchItem): SearchItem => ({
  id,
  title,
  url,
  host,
  savedAt,
  location,
  trust,
})

/**
 * Fits one kb_search page under RESULT_BYTES_CAP bytes as the real tool result
 * (text + structuredContent, with every notice and the cursor included).
 * Ladder: requested fields -> minimal fields -> the largest ordered prefix of
 * rows. makePage(kept) rebuilds the page info and the continuation cursor for
 * `kept` returned rows, so rows dropped here are never skipped: the cursor
 * resumes at the first omitted row. A single pathological row that cannot fit
 * even minimal is an explicit input error.
 */
function fitResult(
  result: SearchResult,
  notices: string[],
  makePage: (kept: number) => SearchResult['page'],
): SearchResult {
  let r = result
  if (resultBytes({ ...r, notice: notices.join(' ') || undefined }, formatSearchText) > RESULT_BYTES_CAP && r.query.fields !== 'minimal') {
    notices.push('Rows were reduced to the minimal fields to keep the response under 200 KB; ask for fewer items to get more fields.')
    r = { ...r, items: r.items.map(toMinimalItem), query: { ...r.query, fields: 'minimal' } }
  }
  const assemble = (kept: number): SearchResult => {
    const reduced = kept < r.items.length
    const ns = reduced
      ? [
          ...notices,
          `Only ${kept} of ${r.items.length} rows fit under 200 KB; call again with the cursor for the rest.`,
        ]
      : notices
    const out: SearchResult = { ...r, items: r.items.slice(0, kept), page: makePage(kept) }
    return ns.length > 0 ? { ...out, notice: ns.join(' ') } : out
  }
  const fitted = fitPage(r.items.length, assemble, formatSearchText)
  if (!fitted) throw new SearchInputError('One search result exceeded 200 KB with minimal fields.')
  return fitted
}

export async function kbSearch(client: KnowmanClient, input: z.input<typeof searchInput>): Promise<SearchResult> {
  const v = searchInput.parse(input)
  if (v.cursor !== undefined && v.offset > 0) {
    throw new SearchInputError('Pass cursor or offset, not both.')
  }
  const filters = pickFilters(v)
  const fq = filterQuery(filters)
  const rawText = v.query?.trim() ? v.query.trim() : null
  const mode = v.mode ?? (rawText ? 'keyword' : 'exact')
  const warnings: string[] = []
  const notices: string[] = []

  if (mode === 'exact') {
    const sort = v.sort ?? 'savedAt'
    if (sort === 'relevance') {
      throw new SearchInputError('sort relevance needs a query in a ranked mode (keyword, semantic or hybrid).')
    }
    if (v.offset > 0) throw new SearchInputError('offset works only in ranked modes; in mode exact use cursor.')
    if (rawText && rawText.length > MAX_QUERY_CHARS) {
      throw new SearchInputError(`The query is longer than ${MAX_QUERY_CHARS} characters.`)
    }
    if (rawText) {
      warnings.push(
        'With text, exact mode puts literal title or description matches first, then applies the selected sort. Use keyword mode for relevance scoring and search operators.',
      )
    }
    const hash = shortHash({ t: 'kb_search', mode, sort, order: v.order, q: rawText, f: fq })
    const body = v.cursor !== undefined ? readCursor(v.cursor, 'kb_search', hash, client) : undefined
    // The replay state is only for cursors emitted by older MCP servers.
    const restCursor = body?.r
    const consumed = body?.s ?? 0
    const windowLimit = body?.l ?? v.limit
    const firstPage = v.cursor === undefined
    const data = await client.request<{
      items?: Array<Record<string, unknown>>
      nextCursor?: string | null
      hasMore?: boolean
      total?: number
      totalIsLowerBound?: boolean
    }>('GET', '/api/v1/items', {
      query: {
        ...fq,
        search: rawText ?? undefined,
        sortBy: EXACT_SORT[sort],
        sortOrder: v.order,
        limit: windowLimit,
        cursor: restCursor,
        includeTotal: firstPage && v.includeTotal ? 'true' : undefined,
        includeTags: v.fields === 'minimal' ? 'false' : 'true',
        include: v.fields === 'full' ? 'host,highlightCount,hasNotes' : 'host',
        includeRowCursors: 'true',
      },
    })
    const rows = Array.isArray(data.items) ? data.items : []
    const hasMore = data.hasMore === true && typeof data.nextCursor === 'string'
    const eligible = rows.slice(consumed).filter((row) => v.location === 'archive' || row.location !== 'archive')
    const items = eligible.map((row) => toSearchItem(row, v.fields))
    const makePage = (kept: number): SearchResult['page'] => {
      const remaining = eligible.length - kept
      const more = remaining > 0 || hasMore
      const anchor = remaining > 0 ? eligible[kept - 1]?.rowCursor : data.nextCursor
      if (more && typeof anchor !== 'string') {
        throw new SearchInputError('The API did not provide an item continuation. Retry with a smaller limit or update the API.')
      }
      const nextCursor = more
        ? encodeCursor({ v: 1, t: 'kb_search', h: hash, b: client.principal ?? 'anonymous', r: anchor as string })
        : null
      const page: SearchResult['page'] = { returned: kept, hasMore: more, nextCursor }
      if (firstPage && typeof data.total === 'number') {
        page.total = data.total
        page.totalIsLowerBound = data.totalIsLowerBound === true
      }
      return page
    }
    return fitResult(
      { items, page: makePage(items.length), query: { text: rawText, mode, appliedMode: mode, sort, order: v.order, fields: v.fields, warnings } },
      notices,
      makePage,
    )
  }

  // Ranked: keyword | semantic | hybrid over GET /search.
  if (!rawText) throw new SearchInputError(`mode ${mode} needs a query; leave mode unset to list items.`)
  if (filters.ids !== undefined) throw new SearchInputError('ids works only in mode exact.')
  // Ranked results are ordered by relevance only: the Postgres keyword leg
  // never applied another order and the verbatim-first pass reorders the
  // others, so reporting e.g. title asc would describe an order that did not
  // run (PR 940 review).
  const sort = v.sort ?? 'relevance'
  if (sort !== 'relevance') {
    throw new SearchInputError(
      `sort ${sort} works only in mode exact; ranked modes (keyword, semantic, hybrid) are ordered by relevance.`,
    )
  }
  if (v.order !== 'desc') throw new SearchInputError('order asc works only in mode exact; ranked results run from most to least relevant.')
  const normalized = normalizeQuery(rawText)
  warnings.push(...normalized.warnings)
  if (mode !== 'keyword' && normalized.operators) {
    warnings.push('Meaning-based ranking (semantic, hybrid) ignores quotes, OR and -word; use mode keyword to apply them.')
  }
  const hash = shortHash({ t: 'kb_search', mode, sort, order: v.order, q: normalized.text, f: fq })
  const body = v.cursor !== undefined ? readCursor(v.cursor, 'kb_search', hash, client) : undefined
  // Reuse a byte-capped window's offset and limit to retain its ranked order.
  const skip = body?.s ?? 0
  const windowLimit = body?.l ?? v.limit
  const offset = body !== undefined ? (body.o ?? 0) : v.offset
  if (offset >= MAX_RANKED_OFFSET) throw new SearchInputError(`Ranked paging stops at ${MAX_RANKED_OFFSET} results.`)

  const { ids: _ids, ...rankedFilters } = fq
  const requestMode = body?.m === 'keyword' ? 'keyword' : mode
  const data = await client.request<{
    hits?: Array<Record<string, unknown>>
    totalHits?: number
    totalIsLowerBound?: boolean
    hasMore?: boolean
    page?: { filtersApplied?: boolean; candidatesRanked?: number; candidatesAfterFilters?: number; offsetIgnored?: boolean }
    notice?: string
    meta?: { appliedMode?: string; engine?: KeywordSearchEngine; upgradeRequired?: boolean; degraded?: boolean }
  }>('GET', '/api/v1/search', {
    query: {
      q: normalized.text,
      mode: requestMode,
      ...rankedFilters,
      limit: windowLimit,
      offset,
      engine: mode === 'keyword' && normalized.strict ? 'postgres' : undefined,
    },
  })
  const hits = (Array.isArray(data.hits) ? data.hits : []).slice(skip, windowLimit)
  const appliedRaw = data.meta?.appliedMode
  const appliedMode = appliedRaw === 'keyword' || appliedRaw === 'semantic' || appliedRaw === 'hybrid' ? appliedRaw : requestMode
  if (body?.m && appliedMode !== body.m) {
    throw new SearchInputError('The search ranking changed. Restart without a cursor.')
  }
  const engine = data.meta?.engine
  if (body && body.engine !== engine) {
    throw new SearchInputError('The keyword search engine changed. Restart without a cursor.')
  }
  // Only a real downgrade to keyword ranking says so; a hybrid run that stayed
  // meaning-based is not "degraded to keyword" (PR 940 finding 6).
  if (data.meta?.upgradeRequired && appliedMode === 'keyword') {
    notices.push('Semantic and hybrid ranking need KnowMan Pro; this page used keyword ranking.')
  } else if ((mode === 'semantic' || mode === 'hybrid') && appliedMode === 'keyword') {
    notices.push('Meaning-based ranking was unavailable. This page used keyword ranking.')
  }
  if (typeof data.notice === 'string' && data.notice) {
    notices.push(
      data.notice.replace(/For an exhaustive filtered listing use GET \/api\/v1\/items \(kb_list\) with search=".*"(?: and the same filters)?\.|For an exhaustive filtered listing[^.]*\.|Use kb_search mode exact for a complete filtered listing \(title and description matching\)\./g, 'Other search modes may find different matches.'),
    )
  }

  // Hydration adds tags, folder, host, location and trust (none of which every
  // /search engine returns): one GET /api/v1/items per 20 hits, so a limit-100
  // call on a full page costs 6 of the user's 100 requests/min under /api/v1
  // (1 search + 5 list calls). Keep the search hits if this optional lookup
  // is denied or unavailable.
  // The lookup carries the search's Archive exclusion. When it answers and leaves
  // a hit out, that item was archived or removed after the search ranked it: the
  // hit is dropped, never shown from the fields the search engine still holds.
  // Items archived during a request after their read are an accepted race; do not re-read them.
  let hydrated: Map<string, Record<string, unknown>> | undefined
  try {
    hydrated = await itemsByIds(
      client,
      hits.map((h) => String(h.id)),
      v.fields !== 'minimal',
      fq.excludeArchived === EXCLUDE_ARCHIVED,
    )
  } catch (error) {
    if (!(error instanceof KnowmanApiError)) throw error
    notices.push(
      error.status === 403
        ? 'Tags, folder and location need item read access (items:read). These results show the search fields only.'
        : 'Item details were unavailable. These results show the search fields only.',
    )
  }
  const items = hits.flatMap((hit) => {
    const id = String(hit.id)
    const row = hydrated?.get(id)
    // Looked up (a valid item id) and not returned: archived or removed after the search ranked it.
    const result = row ? { ...hit, ...row } : hit
    return (hydrated && UUID.test(id) && !row) || (v.location !== 'archive' && result.location === 'archive') ? [] : [toSearchItem(result, v.fields)]
  })
  const gone = hits.length - items.length
  if (gone > 0) {
    const one = gone === 1
    notices.push(
      `${gone} result${one ? ' is' : 's are'} no longer available (archived or removed after the search ran) and ${one ? 'is' : 'are'} not shown.`,
    )
  }

  const filtersApplied = data.page?.filtersApplied === true
  const meaningOnePage = (appliedMode === 'semantic' || appliedMode === 'hybrid') && !filtersApplied
  const end = offset + skip + (hits.length === 0 && data.hasMore === true ? windowLimit : hits.length)
  let hasMore = !meaningOnePage && data.page?.offsetIgnored !== true && skip + hits.length >= windowLimit
  if (hasMore && filtersApplied && typeof data.totalHits === 'number') hasMore = end < data.totalHits
  if (!meaningOnePage && !filtersApplied && typeof data.hasMore === 'boolean') hasMore = data.hasMore
  if (appliedMode === 'keyword' && hits.length === 0 && data.hasMore === true && data.page?.offsetIgnored !== true) hasMore = true
  if (end >= MAX_RANKED_OFFSET) hasMore = false
  if (meaningOnePage && skip + hits.length >= windowLimit) {
    notices.push('Meaning-based ranking considers one window of results. Other modes may find different matches.')
  }

  const makePage = (kept: number): SearchResult['page'] => {
    const more = hasMore || kept < items.length
    return {
      returned: kept,
      hasMore: more,
      ...(data.totalIsLowerBound && typeof data.totalHits === 'number'
        ? { total: data.totalHits, totalIsLowerBound: true }
        : {}),
      nextCursor: more
        ? encodeCursor({
            v: 1, t: 'kb_search', h: hash, b: client.principal ?? 'anonymous', m: appliedMode, engine,
            ...(kept < items.length ? { o: offset, s: skip + kept, l: windowLimit } : { o: end }),
          })
        : null,
    }
  }
  return fitResult(
    { items, page: makePage(items.length), query: { text: normalized.text, mode, appliedMode, sort, order: v.order, fields: v.fields, warnings } },
    notices,
    makePage,
  )
}

const dateOnly = (v: string | null) => (v ? v.slice(0, 10) : 'no date')

export function formatSearchText(r: SearchResult): string {
  const total =
    r.page.total !== undefined ? ` of ${r.page.totalIsLowerBound ? 'at least ' : ''}${r.page.total}` : ''
  const mode = r.query.appliedMode !== r.query.mode ? `${r.query.mode} (applied ${r.query.appliedMode})` : r.query.mode
  const lines = [
    `${r.page.returned} item${r.page.returned === 1 ? '' : 's'}${total} · mode ${mode}${r.query.text ? ` · query: ${r.query.text}` : ''}`,
  ]
  if (r.items.length === 0) lines.push('No matching items.')
  r.items.forEach((item, index) => {
    const tags = item.tags && item.tags.length > 0 ? ` — tags: ${item.tags.join(', ')}` : ''
    lines.push(
      `${index + 1}. ${item.title ?? '(untitled)'} — ${item.host ?? item.url} — ${dateOnly(item.savedAt)} — ${item.location ?? 'unknown location'} — id ${item.id}${tags}`,
    )
  })
  for (const warning of r.query.warnings) lines.push(`Note: ${warning}`)
  if (r.notice) lines.push(`Notice: ${r.notice}`)
  if (r.page.nextCursor) {
    lines.push(`More results: call kb_search again with the same arguments and cursor "${r.page.nextCursor}".`)
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// kb_taxonomy
// ---------------------------------------------------------------------------
export const TAXONOMY_KINDS = ['tags', 'folders', 'hosts', 'sources', 'feeds', 'locations'] as const

export const taxonomyInput = z.object({
  include: listParam(z.enum(TAXONOMY_KINDS), TAXONOMY_KINDS.length, 1)
    .default(['tags', 'folders', 'locations'])
    .describe('Which lists to return: tags, folders, hosts, sources, feeds, locations (default tags, folders, locations).'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_TAXONOMY_VALUES)
    .default(50)
    .describe('Values per list, 1-200 (default 50), most used first.'),
  ...filterShape,
})

const countRow = <T extends z.ZodRawShape>(shape: T) => z.array(z.object({ ...shape, count: z.number() }))
export const taxonomyOutput = z.object({
  tags: countRow({ id: z.string(), name: z.string() }).optional(),
  folders: countRow({ id: z.string(), name: z.string() }).optional(),
  hosts: countRow({ host: z.string() }).optional(),
  sources: countRow({ sourceType: z.string() }).optional(),
  feeds: countRow({ id: z.string(), title: z.string().nullable() }).optional(),
  locations: countRow({ location: z.string() }).optional(),
  total: z.number(),
  totalIsLowerBound: z.boolean(),
  truncated: z.array(z.object({ kind: z.string(), returned: z.number(), distinct: z.number() })),
  notice: z.string().optional(),
})
export type TaxonomyResult = z.infer<typeof taxonomyOutput>

export async function kbTaxonomy(client: KnowmanClient, input: z.input<typeof taxonomyInput>): Promise<TaxonomyResult> {
  const v = taxonomyInput.parse(input)
  const fq = filterQuery(pickFilters(v))
  const [facets, count] = await Promise.all([
    client.request<Record<string, unknown>>('GET', '/api/v1/items/facets', {
      query: { ...fq, include: v.include.join(','), limit: v.limit },
    }),
    client.request<{ total?: number; totalIsLowerBound?: boolean }>('GET', '/api/v1/items/count', { query: fq }),
  ])
  const rows = (key: string) => (Array.isArray(facets[key]) ? (facets[key] as Array<Record<string, unknown>>) : [])
  const result: TaxonomyResult = {
    total: num(count.total) ?? 0,
    totalIsLowerBound: count.totalIsLowerBound === true,
    truncated: Object.entries((facets.truncated as Record<string, { returned?: number; distinct?: number }>) ?? {}).map(
      ([kind, t]) => ({ kind, returned: num(t?.returned) ?? 0, distinct: num(t?.distinct) ?? 0 }),
    ),
  }
  for (const kind of v.include) {
    if (kind === 'tags' || kind === 'folders') {
      result[kind] = rows(kind).map((r) => ({ id: String(r.id), name: String(r.name ?? ''), count: num(r.count) ?? 0 }))
    } else if (kind === 'hosts') {
      result.hosts = rows(kind).map((r) => ({ host: String(r.host ?? ''), count: num(r.count) ?? 0 }))
    } else if (kind === 'sources') {
      result.sources = rows(kind).map((r) => ({ sourceType: String(r.sourceType ?? ''), count: num(r.count) ?? 0 }))
    } else if (kind === 'feeds') {
      result.feeds = rows(kind).map((r) => ({ id: String(r.id), title: str(r.title), count: num(r.count) ?? 0 }))
    } else {
      result.locations = rows(kind).map((r) => ({ location: String(r.location ?? ''), count: num(r.count) ?? 0 }))
    }
  }
  if (typeof facets.notice === 'string' && facets.notice) result.notice = facets.notice
  return result
}

export function formatTaxonomyText(r: TaxonomyResult): string {
  const lines = [`${r.totalIsLowerBound ? 'More than ' : ''}${r.total} matching items.`]
  const section = (label: string, values: Array<{ count: number }> | undefined, name: (v: any) => string) => {
    if (!values) return
    lines.push(`${label}: ${values.length === 0 ? 'none' : values.map((v) => `${name(v)} (${v.count})`).join(', ')}`)
  }
  section('Tags', r.tags, (v) => `${v.name} [${v.id}]`)
  section('Folders', r.folders, (v) => `${v.name} [${v.id}]`)
  section('Hosts', r.hosts, (v) => v.host)
  section('Sources', r.sources, (v) => v.sourceType)
  section('Feeds', r.feeds, (v) => `${v.title ?? 'untitled'} [${v.id}]`)
  section('Locations', r.locations, (v) => v.location)
  for (const t of r.truncated) lines.push(`${t.kind}: showing ${t.returned} of ${t.distinct}; raise limit (max 200) for more.`)
  if (r.notice) lines.push(`Notice: ${r.notice}`)
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// kb_get_items
// ---------------------------------------------------------------------------
export const getItemsInput = z.object({
  ids: listParam(z.string().min(1).max(64), MAX_GET_ITEMS, 1).describe('1-20 item ids.'),
  content: z
    .enum(['none', 'excerpt', 'full'])
    .default('excerpt')
    .describe('none = metadata only; excerpt (default, 500 characters); full (up to 20,000 per item, 60,000 per call).'),
  contentChars: z
    .number()
    .int()
    .min(1)
    .max(MAX_CONTENT_CHARS_PER_ITEM)
    .optional()
    .describe('Characters of text per item (overrides the excerpt or full default).'),
  includeHighlights: z.boolean().default(false).describe("Also return each item's highlights."),
  includeArchived: includeArchivedInput,
})

const fullItemSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  url: z.string(),
  host: z.string().nullable(),
  author: z.string().nullable(),
  savedAt: z.string().nullable(),
  location: z.enum(LOCATIONS).nullable(),
  trust: z.enum(['internal', 'external']),
  tags: z.array(z.string()),
  notes: z.string().nullable(),
  notesTruncated: z.boolean().optional(),
  content: z.string().optional(),
  contentLength: z.number().optional(),
  truncated: z.boolean().optional(),
  highlights: z
    .array(z.object({ id: z.string(), text: z.string(), note: z.string().nullable(), createdAt: z.string().nullable() }))
    .optional(),
  /** Some highlights were left out (per-item cap or the call budget); read them with kb_highlights. */
  highlightsTruncated: z.boolean().optional(),
})
export const getItemsOutput = z.object({
  items: z.array(fullItemSchema),
  missing: z.array(z.string()),
  notice: z.string().optional(),
})
export type GetItemsResult = z.infer<typeof getItemsOutput>

/** The API reports ids it left out because the item is in the Archive; never call them missing. */
function archivedNotice(ids: string[]): string {
  return `${ids.length} item${ids.length === 1 ? ' is' : 's are'} in the Archive and ${ids.length === 1 ? 'was' : 'were'} not read: ${ids.join(', ')}. ${INCLUDE_ARCHIVED_HELP}`
}

function toFullItem(raw: Record<string, unknown>): z.infer<typeof fullItemSchema> {
  const url = str(raw.url) ?? ''
  return {
    id: String(raw.id),
    title: clip(str(raw.title), TITLE_CHARS),
    url,
    host: str(raw.host) ?? hostOf(url),
    author: str(raw.author),
    savedAt: str(raw.createdAt),
    location: asLocation(raw.location),
    trust: asTrust(raw.trust),
    tags: tagNamesOf(raw.tags),
    notes: str(raw.notes),
  }
}

export async function kbGetItems(client: KnowmanClient, input: z.input<typeof getItemsInput>): Promise<GetItemsResult> {
  const v = getItemsInput.parse(input)
  const ids = [...new Set(v.ids.map((id) => UUID.test(id) ? id.toLowerCase() : id))]

  // One request for the whole call (GET /api/v1/items/details): one unit of
  // the user's /api/v1 rate limit and no extraction escalation per item.
  const perItem = v.contentChars ?? (v.content === 'full' ? MAX_CONTENT_CHARS_PER_ITEM : DEFAULT_EXCERPT_CHARS)
  const valid = ids.filter((id) => UUID.test(id))
  const data =
    valid.length === 0
      ? { items: [], missing: [] }
      : await client.request<{ items?: Array<Record<string, unknown>>; missing?: unknown; highlightsDenied?: boolean; archived?: unknown }>(
          'GET',
          '/api/v1/items/details',
          {
            query: {
              ids: valid.join(','),
              includeContent: v.content === 'none' ? 'false' : 'true',
              includeHighlights: v.includeHighlights ? 'true' : 'false',
              includeTags: 'true',
              excludeArchived: v.includeArchived ? undefined : EXCLUDE_ARCHIVED,
              contentChars: v.content === 'none' ? undefined : perItem,
            },
          },
        )
  // The credential may read the items but not their highlights: say so,
  // never report highlights: [] as if the items had none (PR 940 round 3).
  if (v.includeHighlights && (data as { highlightsDenied?: boolean }).highlightsDenied === true) {
    throw new Error(HIGHLIGHTS_DENIED_MESSAGE)
  }
  const byId = new Map((Array.isArray(data.items) ? data.items : []).map((row) => [String(row.id), row]))
  const archived = Array.isArray(data.archived)
    ? (data.archived as unknown[]).filter((id): id is string => typeof id === 'string')
    : []

  // One budget per call for item text AND highlight text + notes.
  let budget = MAX_CONTENT_CHARS_PER_CALL
  let highlightsCut = false
  const items: GetItemsResult['items'] = []
  const missing: string[] = []
  for (const id of ids) {
    const item = byId.get(id)
    if (item?.location === 'archive' && !v.includeArchived) {
      archived.push(id)
      continue
    }
    if (!item) {
      // An archived id was left out on purpose (see archivedNotice); it is not missing.
      if (!archived.includes(id)) missing.push(id)
      continue
    }
    const out = toFullItem(item)
    if (v.content !== 'none') {
      const text = str(item.content) ?? ''
      const allowed = Math.max(0, Math.min(perItem, budget))
      out.content = clipUtf16(text, allowed)
      out.contentLength = typeof item.contentLength === 'number' ? item.contentLength : text.length
      out.truncated = out.contentLength > out.content.length
      budget -= out.content.length
    }
    // Item notes share the call budget with the text and the highlights
    // (the API applies the same order: text, notes, highlights).
    if (out.notes !== null) {
      const kept = clipUtf16(out.notes, budget)
      if (item.notesTruncated === true || kept.length < out.notes.length) out.notesTruncated = true
      out.notes = kept
      budget -= kept.length
    }
    if (v.includeHighlights) {
      const rows = Array.isArray(item.highlights) ? (item.highlights as Array<Record<string, unknown>>) : []
      const total = typeof item.highlightTotal === 'number' ? item.highlightTotal : rows.length
      out.highlights = []
      for (const h of rows.slice(0, MAX_HIGHLIGHTS_PER_ITEM)) {
        const hl = { id: String(h.id), text: str(h.text) ?? '', note: str(h.note), createdAt: str(h.createdAt) }
        const cost = hl.text.length + (hl.note?.length ?? 0)
        if (cost > budget) break
        budget -= cost
        out.highlights.push(hl)
      }
      if (out.highlights.length < total) {
        out.highlightsTruncated = true
        highlightsCut = true
      }
    }
    items.push(out)
  }
  const notices = [
    ...(archived.length > 0 ? [archivedNotice(archived)] : []),
    ...(highlightsCut
      ? [`Some highlights were left out (at most ${MAX_HIGHLIGHTS_PER_ITEM} per item, ${MAX_CONTENT_CHARS_PER_CALL} characters per call). For the rest, call kb_highlights with the item id.`]
      : []),
  ]
  return notices.length > 0 ? { items, missing, notice: notices.join(' ') } : { items, missing }
}

export function formatGetItemsText(r: GetItemsResult): string {
  const blocks = r.items.map((item, i) => {
    const head = `${i + 1}. ${item.title ?? '(untitled)'} — ${item.url} — ${dateOnly(item.savedAt)} — ${item.location ?? 'unknown location'} — id ${item.id}`
    const meta = [
      item.tags.length > 0 ? `tags: ${item.tags.join(', ')}` : null,
      item.notes ? `notes: ${item.notes}` : null,
      item.notesTruncated ? `notes shortened to ${item.notes?.length ?? 0} characters` : null,
      item.truncated ? `text shortened to ${item.content?.length ?? 0} of ${item.contentLength} characters` : null,
    ].filter(Boolean)
    const highlights = (item.highlights ?? []).map((h) => `  highlight: ${h.text}${h.note ? ` (note: ${h.note})` : ''}`)
    return [head, ...meta.map((m) => `  ${m}`), ...highlights, ...(item.content ? ['', item.content] : [])].join('\n')
  })
  if (r.missing.length > 0) blocks.push(`Not found: ${r.missing.join(', ')}`)
  if (r.notice) blocks.push(`Notice: ${r.notice}`)
  return blocks.length > 0 ? blocks.join('\n\n') : 'No items.'
}

// ---------------------------------------------------------------------------
// kb_highlights
// ---------------------------------------------------------------------------
export const highlightsInput = z.object({
  itemId: z.string().min(1).max(64).optional().describe('Only highlights on this item.'),
  query: z.string().min(1).max(MAX_QUERY_CHARS).optional().describe('Text inside the highlight or its note.'),
  createdAfter: dateString.optional().describe('Created on or after (YYYY-MM-DD or ISO datetime).'),
  createdBefore: dateString.optional().describe('Created before.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE)
    .describe('Highlights per page, 1-100 (default 25).'),
  cursor: z.string().max(4000).optional().describe('nextCursor from the previous page.'),
  includeArchived: includeArchivedInput,
})

export const highlightsOutput = z.object({
  highlights: z.array(
    z.object({
      id: z.string(),
      itemId: z.string(),
      text: z.string(),
      note: z.string().nullable(),
      color: z.string().nullable(),
      createdAt: z.string().nullable(),
      item: z.object({ id: z.string(), title: z.string().nullable(), url: z.string() }).nullable(),
    }),
  ),
  page: z.object({ returned: z.number(), hasMore: z.boolean(), nextCursor: z.string().nullable() }),
})
export type HighlightsResult = z.infer<typeof highlightsOutput>

const toDatetime = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00.000Z` : v)

export async function kbHighlights(client: KnowmanClient, input: z.input<typeof highlightsInput>): Promise<HighlightsResult> {
  const v = highlightsInput.parse(input)
  const filters = {
    itemId: v.itemId,
    q: v.query,
    createdAfter: toDatetime(v.createdAfter),
    createdBefore: toDatetime(v.createdBefore),
    // Part of the cursor hash: a cursor minted with the Archive out is not a continuation of a listing with it in.
    excludeArchived: v.includeArchived ? undefined : EXCLUDE_ARCHIVED,
  }
  const hash = shortHash({ t: 'kb_highlights', f: filters })
  const restCursor = v.cursor !== undefined ? readCursor(v.cursor, 'kb_highlights', hash, client).r : undefined
  let data: { items?: Array<Record<string, unknown>>; nextCursor?: string | null; hasMore?: boolean }
  try {
    data = await client.request('GET', '/api/v1/highlights', { query: { ...filters, limit: v.limit, cursor: restCursor } })
  } catch (error) {
    // /api/v1/highlights answers 403 to a valid key without highlights:read;
    // the client reports any 401/403 as "API key rejected", which reads as a
    // broken key (PR 940 round 3, Fable).
    if (error instanceof KnowmanApiError && error.status === 403) throw new Error(HIGHLIGHTS_DENIED_MESSAGE)
    throw error
  }
  const rows = Array.isArray(data.items) ? data.items : []
  const hasMore = data.hasMore === true && typeof data.nextCursor === 'string'
  const highlights = rows.map((h) => {
    const item = h.item && typeof h.item === 'object' ? (h.item as Record<string, unknown>) : null
    return {
      id: String(h.id),
      itemId: String(h.itemId),
      text: str(h.text) ?? '',
      note: str(h.note),
      color: str(h.color),
      createdAt: str(h.createdAt),
      item: item ? { id: String(item.id), title: str(item.title), url: str(item.url) ?? '' } : null,
    }
  })
  const fitted = fitPage(highlights.length, (kept): HighlightsResult => {
    const more = kept < highlights.length || hasMore
    const anchor = kept < highlights.length ? highlights[kept - 1]?.id : data.nextCursor
    return {
      highlights: highlights.slice(0, kept),
      page: {
        returned: kept,
        hasMore: more,
        nextCursor: more && typeof anchor === 'string'
          ? encodeCursor({ v: 1, t: 'kb_highlights', h: hash, b: client.principal ?? 'anonymous', r: anchor })
          : null,
      },
    }
  }, formatHighlightsText)
  if (!fitted) throw new SearchInputError('One highlight exceeded the 200 KB response limit.')
  return fitted
}

export function formatHighlightsText(r: HighlightsResult): string {
  const lines = [`${r.page.returned} highlight${r.page.returned === 1 ? '' : 's'}`]
  r.highlights.forEach((h, i) => {
    lines.push(
      `${i + 1}. "${h.text}"${h.note ? ` (note: ${h.note})` : ''} — ${h.item?.title ?? '(untitled)'} — ${dateOnly(h.createdAt)} — item ${h.itemId}`,
    )
  })
  if (r.page.nextCursor) lines.push(`More: call kb_highlights again with the same arguments and cursor "${r.page.nextCursor}".`)
  return lines.join('\n')
}
