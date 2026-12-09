import { API_KEY_SCOPES, type ApiKeyScope, type Media, type RetweetMeta, type SocialMeta } from '@knowman/shared/contracts/entities'
import { type AskScopeKind, stripCitations, tidyCitationWhitespace } from '@knowman/shared'
import { boundedArray } from '@knowman/shared/contracts/validation'
import { z } from 'zod'
import {
  type AskSourcesInput,
  type CreateItemData,
  type Item,
  type ItemData,
  type ItemLocation,
  type ItemTrust,
  type KnowmanClient,
  type MemoryDetailData,
  type MemorySummary,
  type ResearchData,
  KnowmanApiError,
  truncateContent,
} from './client'
import {
  formatGetItemsText,
  formatHighlightsText,
  formatSearchText,
  formatTaxonomyText,
  getItemsInput,
  getItemsOutput,
  highlightsInput,
  highlightsOutput,
  includeArchivedInput,
  kbGetItems,
  kbHighlights,
  kbSearch,
  kbTaxonomy,
  searchInput,
  searchOutput,
  taxonomyInput,
  taxonomyOutput,
} from './search-tools'

export { kbSearch, searchInput } from './search-tools'

const writableLocationSchema = z.enum(['inbox', 'kb'])
const memoryKindSchema = z.enum(['claim', 'decision', 'playbook'])
/** First sentence of the kb_search description; the stdio variant adds its processing note after it. */
const KB_SEARCH_LEAD = 'Find, list and filter saved items.'

/**
 * D1 §2.9 provenance scope.
 *
 * DEFAULT 'all', unlike the HTTP API's 'external'. An agent acting for the
 * user should see the user's own pages and documents alongside their saved
 * articles — that is the whole point of "My knowledge" — and every result
 * carries `trust` so the agent can weigh them differently.
 */
const scopeSchema = z.enum(['internal', 'external', 'all'])

/** Read a trust value off a possibly-older API response. */
function trustOf(value: ItemTrust | null | undefined): ItemTrust {
  return value === 'internal' ? 'internal' : 'external'
}

export const researchInput = z.object({
  question: z.string().min(1).max(2000),
  max_passages: z.number().int().min(1).max(20).optional(),
  includeArchived: includeArchivedInput,
})

export const ASK_SCOPES = ['all', 'kb', 'inbox'] as const
export type AskScope = (typeof ASK_SCOPES)[number]

const ASK_KINDS: AskScopeKind[] = ['items', 'memories', 'entities']

/**
 * The same `sources` payload the web app sends for each location pick
 * (apps/web SourcePicker): All has no location facet, Knowledge Base and
 * Inbox pin facets.kbMember. Without it the API searches All (Inbox + Knowledge Base) since 2026-11-27.
 * Archive items stay out of the retrieval unless the user asked for them.
 */
export function askSourcesForScope(scope: AskScope, includeArchived = false): AskSourcesInput {
  const archived = includeArchived ? {} : { excludeArchived: true }
  switch (scope) {
    case 'all':
      return { include: [...ASK_KINDS], ...archived }
    case 'kb':
      return { include: [...ASK_KINDS], facets: { kbMember: true }, ...archived }
    case 'inbox':
      return { include: [...ASK_KINDS], facets: { kbMember: false }, ...archived }
  }
}

export const askInput = z.object({
  question: z.string().min(1).describe('Question to ask over the KnowMan Knowledge Base.'),
  itemId: z.string().min(1).optional().describe('Optional item id restricting the question.'),
  projectId: z.string().min(1).optional().describe('Optional project id restricting the question.'),
  scope: z
    .enum(ASK_SCOPES)
    .default('all')
    .describe(
      'Which part of the library to search: all (default): the whole library, Inbox and Knowledge Base; kb: Knowledge Base only; inbox: Inbox only. Ignored when itemId is given.',
    ),
  includeArchived: includeArchivedInput,
})

export const getItemInput = z.object({
  id: z.string().min(1).describe('KnowMan item id to retrieve.'),
})

export const saveInput = z.object({
  url: z.string().url().describe('URL to save into KnowMan.'),
  location: writableLocationSchema
    .default('inbox')
    .describe('inbox = normal save placement; kb = also try to add the item to the Knowledge Base.'),
  note: z.string().optional().describe('Optional note. Replaces the existing note if the separate update succeeds; blank text clears it.'),
  trust: z
    .enum(['internal', 'external'])
    .optional()
    .describe(
      "Mark the saved link as the user's own knowledge ('internal' — their company docs, their own posts) rather than an outside article ('external', the default).",
    ),
})

export const recentInput = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(10)
    .describe('Maximum number of recent items to return.'),
  offset: z
    .number()
    .int()
    .min(0)
    .max(1000)
    .default(0)
    .describe('Number of results to skip for paging.'),
  location: writableLocationSchema
    .optional()
    .describe('Optional Inbox or Knowledge Base location filter.'),
  scope: scopeSchema
    .default('all')
    .describe(
      "Which knowledge to list: 'internal', 'external', or 'all' (default).",
    ),
  sourceType: z
    .union([
      z
        .string()
        .max(6 * 255 + 5, 'At most 6 source types are allowed')
        .transform((val) => val.split(',').map((s) => s.trim()).filter(Boolean))
        .pipe(
          boundedArray(
            z.array(z.enum(['manual', 'extension', 'rss', 'newsletter', 'inbox', 'import'])).max(6),
            6,
            'At most 6 source types are allowed',
          ),
        ),
      boundedArray(
        z.array(z.enum(['manual', 'extension', 'rss', 'newsletter', 'inbox', 'import'])).max(6),
        6,
        'At most 6 source types are allowed',
      ),
    ])
    .optional()
    .describe(
      "Optional source type filter: manual, extension, rss, newsletter, inbox, or import. Array or comma-separated string. Use sourceType:['manual','extension'] to return only the user's own saves (manual and extension saves). Defaults to all types.",
    ),
  includeArchived: includeArchivedInput,
})

export const memoriesInput = z.object({
  project: z
    .string()
    .optional()
    .describe('Optional project id as a UUID; project name lookup is unavailable.'),
  kind: memoryKindSchema.optional().describe('Optional memory kind: claim, decision, or playbook.'),
  query: z
    .string()
    .optional()
    .describe('Optional case-insensitive title and body substring filter.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20)
    .describe('Maximum number of memories to return.'),
  offset: z
    .number()
    .int()
    .min(0)
    .max(1000)
    .default(0)
    .describe('Number of results to skip for paging.'),
  includeArchived: includeArchivedInput,
})

export interface Row {
  id: string
  title: string | null
  url: string
  snippet: string | null
  savedAt: string
  location: ItemLocation | null
  /**
   * D1 §2.9 — `internal` is the user's OWN knowledge and should be weighed
   * above `external` when the two disagree about the user's own situation.
   */
  trust: ItemTrust
}

export interface CitationResult {
  itemId: string
  title: string | null
  url: string | null
  quote: string
  number?: number
}

export interface OtherCitationResult {
  kind: 'memory' | 'highlight' | 'note' | 'evidence' | 'entity'
  id: string
  title?: string
  preview?: string
  trust?: string
  origin?: string
  sourceItemId?: string
}

export interface AskResult {
  answer: string
  citations: CitationResult[]
  conversationId: null
  otherCitations: OtherCitationResult[]
  hint?: string
}

export const ABSTAIN_HINT =
  'Not enough direct evidence for kb_ask. Try kb_memories (kind playbook), kb_search with other phrasings, then kb_get_item on the best hits.'

export function abstainHint(data: { modelTier?: string; answer: string }): { hint?: string } {
  const abstained =
    data.modelTier !== undefined
      ? data.modelTier === 'abstain'
      : data.answer.startsWith("I don't have enough")
  return abstained ? { hint: ABSTAIN_HINT } : {}
}

export interface ItemResult {
  id: string
  title: string | null
  url: string
  author: string | null
  savedAt: string
  location: ItemLocation
  tags: string[]
  content: string
  truncated: boolean
  trust?: ItemTrust
  media?: Media[]
  retweet?: RetweetMeta | null
  social?: SocialMeta | null
}

export interface SaveResult {
  id: string
  /** Absent when the saved URL stays in the Archive: the assistant reads nothing stored of it. */
  title?: string | null
  location: ItemLocation
  /** Absent together with `title`. */
  status?: string
  trust: ItemTrust
  /** Forwarded from the create response when the server sends it. */
  outcome?: string
  replaced?: boolean
}

export interface MemoryResult {
  id: string
  kind: string
  title: string | null
  body: string
  project: string | null
  steps?: unknown
  triggerCond?: unknown
  outcome?: unknown
  playbookStepsUnavailable?: boolean
  updatedAt: string
}

// ---------------------------------------------------------------------------
// Output schemas of the four tools that return API data as it is:
// kb_research, kb_get_item, kb_save and kb_recent.
//
// Their text is the JSON of the result, so the result cannot be normalised the
// way search-tools.ts maps its rows to match a schema. A field copied from an
// API response is therefore optional and nullable: an older server omits it or
// sends null, and a success must never fail its own schema. A field the tool
// sets itself is required and typed. Unknown fields stay allowed for a newer
// server.
// ---------------------------------------------------------------------------
const fromApi = <T extends z.ZodTypeAny>(field: T) => field.nullable().optional()

const itemTrust = z.enum(['internal', 'external'])
// Passed through from a free-text database column: an unfamiliar value must not turn a success into an error.
const itemLocation = z.string()
/** A nested API payload (a media entry, social or retweet metadata) passes through with no contract of its own here. */
const apiObject = () => z.object({}).passthrough()

/** The research result of POST /api/v1/research, as the API sends it. */
export const researchOutput = z.object({
  coverage: fromApi(z.enum(['strong', 'partial', 'none'])),
  memories: fromApi(z.array(z.object({
    id: fromApi(z.string()),
    kind: fromApi(z.string()),
    text: fromApi(z.string()),
    sourceItemIds: fromApi(z.array(z.string())),
    url: fromApi(z.string()),
  }).passthrough())),
  passages: fromApi(z.array(z.object({
    itemId: fromApi(z.string()),
    title: fromApi(z.string()),
    url: fromApi(z.string()),
    savedAt: fromApi(z.string()),
    score: fromApi(z.number()),
    text: fromApi(z.string()),
    trust: fromApi(itemTrust),
  }).passthrough())),
  note: fromApi(z.string()),
}).passthrough()

/** One saved item read by kb_get_item. */
export const getItemOutput = z.object({
  id: fromApi(z.string()),
  title: fromApi(z.string()),
  url: fromApi(z.string()),
  author: fromApi(z.string()),
  savedAt: fromApi(z.string()),
  location: fromApi(itemLocation),
  tags: z.array(z.string()),
  content: z.string(),
  truncated: z.boolean(),
  trust: itemTrust.optional(),
  media: z.array(apiObject()).optional(),
  retweet: apiObject().optional(),
  social: apiObject().optional(),
  /** Modern stdio only: the resource that holds the full text of a truncated item. */
  resourceUri: z.string().optional(),
}).passthrough()

/** The receipt of kb_save, wrapped as { view, item }. */
export const saveOutput = z.object({
  view: z.literal('save'),
  item: z.object({
    id: fromApi(z.string()),
    title: fromApi(z.string()),
    location: fromApi(itemLocation),
    status: fromApi(z.string()),
    trust: itemTrust,
    outcome: fromApi(z.string()),
    replaced: fromApi(z.boolean()),
  }).passthrough(),
}).passthrough()

/** The rows of kb_recent, wrapped as { view, results }. */
export const recentOutput = z.object({
  view: z.literal('recent'),
  results: z.array(z.object({
    id: fromApi(z.string()),
    title: fromApi(z.string()),
    url: fromApi(z.string()),
    snippet: z.string().nullable(),
    savedAt: fromApi(z.string()),
    location: fromApi(itemLocation),
    trust: itemTrust,
  }).passthrough()),
}).passthrough()

const projectIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function unwrapItem(data: ItemData | CreateItemData): Item {
  if ('item' in data && data.item !== undefined) {
    return data.item
  }

  return data as Item
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function unwrapMemoryDetail(data: MemoryDetailData): Record<string, unknown> {
  if (isRecord(data) && isRecord(data.memory)) {
    return data.memory
  }

  return data as unknown as Record<string, unknown>
}

function firstDefined(...values: unknown[]): unknown {
  return values.find((value) => value !== undefined)
}

function addPlaybookSidecar(row: MemoryResult, detailData: MemoryDetailData): MemoryResult {
  const detail = unwrapMemoryDetail(detailData)
  const playbook = isRecord(detail.playbook) ? detail.playbook : undefined
  const payload = isRecord(detail.payload) ? detail.payload : undefined

  const steps = firstDefined(detail.steps, playbook?.steps, payload?.steps)
  const triggerCond = firstDefined(detail.triggerCond, playbook?.triggerCond, payload?.triggerCond)
  const outcome = firstDefined(detail.outcome, playbook?.outcome, payload?.outcome)

  return {
    ...row,
    ...(steps !== undefined ? { steps } : {}),
    ...(triggerCond !== undefined ? { triggerCond } : {}),
    ...(outcome !== undefined ? { outcome } : {}),
  }
}

function mapMemory(memory: MemorySummary, project?: string): MemoryResult {
  return {
    id: memory.id,
    kind: memory.kind,
    title: memory.title,
    body: memory.body,
    project: project ?? memory.projectId ?? null,
    updatedAt: memory.updatedAt ?? memory.createdAt,
  }
}

// Cap scans at 1000 raw rows and MAX_REQUESTS fetches to keep API calls bounded.
// A walk that hits a bound before collecting `need` rows throws instead of
// silently returning a truncated window.
const MAX_REQUESTS = 12

async function walkPages<TRaw, TOut>(
  fetchPage: (
    cursor: string | undefined,
    pageSize: number,
  ) => Promise<{ items: TRaw[]; nextCursor?: string | null; hasMore: boolean }>,
  map: (raw: TRaw) => TOut | null,
  need: number,
  mayDrop: boolean,
): Promise<TOut[]> {
  const collected: TOut[] = []
  let cursor: string | undefined
  let rawScanned = 0
  let requests = 0
  let exhausted = false

  while (collected.length < need && rawScanned < 1000 && requests < MAX_REQUESTS) {
    const remaining = 1000 - rawScanned
    const pageSize = mayDrop
      ? Math.min(100, remaining)
      : Math.min(100, need - collected.length, remaining)
    const page = await fetchPage(cursor, pageSize)
    requests += 1
    rawScanned += page.items.length

    for (const raw of page.items.slice(0, remaining)) {
      const mapped = map(raw)
      if (mapped !== null) {
        collected.push(mapped)
      }
    }

    if (!page.hasMore || !page.nextCursor) {
      exhausted = true
      break
    }
    if (page.nextCursor === cursor) break
    cursor = page.nextCursor
  }

  if (collected.length >= need) {
    exhausted = true
  }

  if (!exhausted) {
    throw new Error(
      'paging stopped at the scan bound before the requested offset and limit could be reached; narrow the filters or lower offset',
    )
  }

  return collected
}

export async function kbAsk(
  client: KnowmanClient,
  input: z.input<typeof askInput>,
): Promise<AskResult> {
  const values = askInput.parse(input)
  const data =
    values.itemId !== undefined
      ? await client.ask({
          query: values.question,
          itemId: values.itemId,
          ...(values.projectId !== undefined ? { projectId: values.projectId } : {}),
        })
      : await client.ask({
          query: values.question,
          ...(values.projectId !== undefined ? { projectId: values.projectId } : {}),
          sources: askSourcesForScope(values.scope, values.includeArchived),
        })

  const chunksById = new Map<string, (typeof data.chunkContext)[number]>()
  for (const chunk of data.chunkContext) {
    const id = chunk.id ?? chunk.chunkId
    if (id !== undefined) {
      chunksById.set(id, chunk)
    }
  }

  const otherCitations: OtherCitationResult[] = []
  const otherCitationIds = new Set<string>()
  const knownOtherCitationKinds = new Set([
    'memory',
    'highlight',
    'note',
    'evidence',
    'entity',
  ])
  for (const citation of data.citations) {
    if (citation.kind === 'chunk') continue
    if (!knownOtherCitationKinds.has(citation.kind)) {
      client.debug('kb_ask ignored unknown citation kind')
      continue
    }
    const id = citation.id ?? citation.targetId
    if (id === undefined || otherCitationIds.has(id)) continue
    otherCitationIds.add(id)
    const fields = citation as typeof citation & {
      title?: string
      preview?: string
      trust?: string
      origin?: string
      sourceItemId?: string
    }
    otherCitations.push({
      kind: citation.kind as OtherCitationResult['kind'],
      id,
      ...(fields.title !== undefined ? { title: fields.title } : {}),
      ...(fields.preview !== undefined
        ? { preview: Array.from(fields.preview).slice(0, 160).join('') }
        : {}),
      ...(fields.trust !== undefined ? { trust: fields.trust } : {}),
      ...(fields.origin !== undefined ? { origin: fields.origin } : {}),
      ...(fields.sourceItemId !== undefined ? { sourceItemId: fields.sourceItemId } : {}),
    })
  }

  // Resolve chunk→item grouping, one citation per itemId
  const citationsByItem = new Map<string, { chunk: (typeof data.chunkContext)[number]; sourceNumber?: number }>()
  for (const citation of data.citations) {
    if (citation.kind !== 'chunk') continue
    const chunkId = citation.id ?? citation.targetId
    if (chunkId === undefined) continue
    const chunk = chunksById.get(chunkId)
    if (chunk === undefined) continue
    if (citationsByItem.has(chunk.itemId)) continue
    const sourceNumber = data.sources?.find(
      (s) => s.kind === 'item' && s.id === chunk.itemId
    )?.number
    citationsByItem.set(chunk.itemId, { chunk, sourceNumber })
  }

  // Order citations: prefer data.sources order, else first-appearance order
  const itemKindSources = data.sources?.filter((s) => s.kind === 'item') ?? []
  const itemOrder: string[] =
    itemKindSources.length > 0
      ? itemKindSources.map((s) => s.id)
      : Array.from(citationsByItem.keys())

  const citations: CitationResult[] = itemOrder
    .filter((id) => citationsByItem.has(id))
    .map((itemId) => {
      const { chunk, sourceNumber } = citationsByItem.get(itemId)!
      const quote =
        chunk.text.length > 500 ? chunk.text.substring(0, 500) + '…' : chunk.text
      return {
        itemId: chunk.itemId,
        title: chunk.itemTitle ?? null,
        url: null,
        quote,
        number: sourceNumber,
      }
    })

  const itemIds = [...new Set(citations.map((citation) => citation.itemId))]
  const resolvedItems = new Map<string, Item>()

  await Promise.all(
    itemIds.map(async (itemId) => {
      try {
        const item = unwrapItem(await client.getItem(itemId, { includeContent: false }))
        resolvedItems.set(itemId, item)
      } catch {
        client.debug('kb_ask could not resolve item')
      }
    }),
  )

  // Use answerText if available (server-rendered with numeric citations),
  // otherwise strip tokens from raw answer and clean whitespace
  const answerText = data.answerText
    ? data.answerText
    : tidyCitationWhitespace(stripCitations(data.answer))

  return {
    answer: answerText,
    citations: citations.map((citation) => {
      const item = resolvedItems.get(citation.itemId)
      return {
        ...citation,
        title: citation.title ?? item?.title ?? null,
        url: item?.url ?? null,
      }
    }),
    conversationId: null,
    otherCitations,
    ...abstainHint(data),
  }
}

export async function kbGetItem(
  client: KnowmanClient,
  input: z.input<typeof getItemInput>,
): Promise<ItemResult> {
  const values = getItemInput.parse(input)
  const item = unwrapItem(await client.getItem(values.id, { includeContent: true }))
  const content = truncateContent(item.content ?? '')

  const result: ItemResult = {
    id: item.id,
    title: item.title,
    url: item.url,
    author: item.author,
    savedAt: item.createdAt,
    location: item.location,
    tags: (item.tags ?? []).map((tag) => tag.name),
    content: content.content,
    truncated: content.truncated,
  }

  if (item.trust != null) result.trust = trustOf(item.trust)
  if (item.media != null) result.media = item.media
  if (item.retweet != null) result.retweet = item.retweet
  if (item.social != null) result.social = item.social

  return result
}

export async function kbSave(
  client: KnowmanClient,
  input: z.input<typeof saveInput>,
): Promise<SaveResult> {
  client.signal?.throwIfAborted()
  const values = saveInput.parse(input)
  const createdData = await client.createItem({
    url: values.url,
    ...(values.trust !== undefined ? { trust: values.trust } : {}),
  })
  const created = unwrapItem(createdData)
  client.signal?.throwIfAborted()
  let location = created.location

  if (values.location === 'kb') {
    try {
      await client.setKbMember(created.id, true)
      location = 'kb'
    } catch {
      client.signal?.throwIfAborted()
      client.debug('kb_save could not add item to Knowledge Base')
    }
  }

  if (values.note !== undefined) {
    client.signal?.throwIfAborted()
    try {
      await client.updateItem(created.id, { notes: values.note })
    } catch {
      client.signal?.throwIfAborted()
      client.debug('kb_save could not attach note')
    }
  }

  client.signal?.throwIfAborted()
  // Founder decision 2026-12-08: an AI assistant reads Archive items only when
  // the user asks. The URL was in the Archive and this save left it there, so
  // the receipt names the item and where it is, and no stored field of it
  // (kb_get_item reads it on request).
  const inArchive = created.location === 'archive'
  return {
    id: created.id,
    ...(inArchive ? {} : { title: created.title, status: created.status }),
    location,
    // Echo what was ASKED for, not what the response happened to project: the
    // create response's item shape carries no `trust` field, and an agent
    // saving an ordinary link must not start failing because of it.
    trust: values.trust ?? 'external',
    ...(createdData.outcome !== undefined ? { outcome: createdData.outcome } : {}),
    ...(createdData.replaced !== undefined ? { replaced: createdData.replaced } : {}),
  }
}

export async function kbRecent(
  client: KnowmanClient,
  input: z.input<typeof recentInput>,
): Promise<Row[]> {
  const values = recentInput.parse(input)
  const need = values.offset + values.limit
  const rows = await walkPages(
    (cursor, pageSize) =>
      client.listItems({
        limit: pageSize,
        cursor,
        ...(values.location !== undefined ? { location: values.location } : {}),
        ...(values.sourceType !== undefined ? { sourceType: values.sourceType } : {}),
        excludeArchived: !values.includeArchived,
        scope: values.scope,
      }),
    (item) => ({
      id: item.id,
      title: item.title,
      url: item.url,
      snippet: item.description ?? null,
      savedAt: item.createdAt,
      location: item.location,
      trust: trustOf(item.trust),
    }),
    need,
    false,
  )

  return rows.filter((row) => values.includeArchived || row.location !== 'archive').slice(values.offset, values.offset + values.limit)
}

export async function kbMemories(
  client: KnowmanClient,
  input: z.input<typeof memoriesInput>,
): Promise<MemoryResult[]> {
  const values = memoriesInput.parse(input)

  if (values.project !== undefined && !projectIdPattern.test(values.project)) {
    throw new Error(
      'project must be a project id (UUID); name lookup is not available in this API version',
    )
  }

  const queryTokens =
    values.query === undefined
      ? undefined
      : values.query
          .toLocaleLowerCase()
          .split(/\s+/)
          .filter((token) => token.length > 0)
  const need = values.offset + values.limit
  const mayDrop = queryTokens !== undefined && queryTokens.length > 0
  const rows = await walkPages(
    async (cursor, pageSize) => {
      const data = await client.listMemories({
        ...(values.kind !== undefined ? { kind: values.kind } : {}),
        limit: pageSize,
        cursor,
        ...(values.project !== undefined ? { projectId: values.project } : {}),
        lifecycleStates: ['active'],
        excludeArchived: !values.includeArchived,
      })
      return { items: data.memories, nextCursor: data.nextCursor, hasMore: data.hasMore }
    },
    (memory) => {
      if (queryTokens !== undefined && queryTokens.length > 0) {
        const title = (memory.title ?? '').toLocaleLowerCase()
        const body = memory.body.toLocaleLowerCase()
        if (!queryTokens.every((token) => title.includes(token) || body.includes(token))) {
          return null
        }
      }

      return mapMemory(memory, values.project)
    },
    need,
    mayDrop,
  )
  const slicedRows = rows.slice(values.offset, values.offset + values.limit)

  if (values.kind !== 'playbook') {
    return slicedRows
  }

  const expanded = await Promise.all(
    slicedRows.map(async (row) => {
      try {
        return addPlaybookSidecar(row, await client.getMemory(row.id))
      } catch (error) {
        client.debug('kb_memories could not load playbook')
        if (error instanceof KnowmanApiError && (error.status === 401 || error.status === 403 || error.status === 404)) {
          return null
        }
        return { ...row, playbookStepsUnavailable: true }
      }
    }),
  )
  return expanded.filter((row): row is NonNullable<typeof row> => row !== null)
}

export const TOOL_DEFINITIONS: Array<{
  name: string
  title: string
  description: string
  inputSchema: z.AnyZodObject
  annotations: {
    readOnlyHint: boolean
    destructiveHint: boolean
    idempotentHint: boolean
    openWorldHint: boolean
  }
  scope?: ApiKeyScope
  /** Declared result shape: structuredContent is built to match it exactly. */
  outputSchema?: z.AnyZodObject
  /** Compact text fallback for clients that do not read structuredContent (default: JSON). */
  formatText?: (result: any) => string
  run: (client: KnowmanClient, rawInput: unknown) => Promise<unknown>
}> = [
  {
    name: 'kb_research',
    title: 'Research the library',
    description:
      'Retrieve selected passages from eligible Inbox and Knowledge Base items, including text from item notes. Items in the Archive, and memories whose source item is archived, are left out unless includeArchived is true. Returns source passages, not an answer, and not every match. Saved memories require memory access and can include the id and URL of a source item you own in another workspace where you are an active member.',
    inputSchema: researchInput,
    outputSchema: researchOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    run: (client, rawInput) => {
      const values = researchInput.parse(rawInput)
      return client.research({
        question: values.question,
        ...(values.max_passages !== undefined ? { max_passages: values.max_passages } : {}),
        excludeArchived: !values.includeArchived,
      })
    },
  },
  {
    name: 'kb_search',
    title: 'Search the library',
    description:
      `${KB_SEARCH_LEAD} Archive items are left out unless location is archive; set that only when the user explicitly asks to include archived items. Leave the query blank and omit mode or choose exact to list matching items. Ranked search returns selected matches and can miss some, especially with filters. Results can include short description snippets, including saved post text. Use kb_get_item to read saved text up to its limit, or pass content "full" to kb_get_items for longer text from several items.`,
    inputSchema: searchInput,
    outputSchema: searchOutput,
    formatText: formatSearchText,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    run: (client, rawInput) => kbSearch(client, searchInput.parse(rawInput)),
  },
  {
    name: 'kb_ask',
    title: 'Ask your knowledge base',
    description:
      'Deprecated: use kb_research. Ask a question over the whole KnowMan library by default (Inbox and Knowledge Base; pass scope to narrow to kb or inbox), or a single item when itemId is given; returns an answer plus citations whose itemId resolves via kb_get_item. Items in the Archive, and memories whose source item is archived, are left out unless includeArchived is true. Answers specific questions with citations; may abstain on broad questions: then use kb_memories, kb_search and kb_get_item.',
    inputSchema: askInput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    run: (client, rawInput) => kbAsk(client, askInput.parse(rawInput)),
  },
  {
    name: 'kb_get_item',
    title: 'Get a saved item',
    description:
      'Read one saved item by id, archived or not. Long content is cut and marked as truncated. Over stdio, reading an item can change its extraction status, queue reindexing, or retry fetching its source. A retry can replace stored content or clear an unusable capture.',
    inputSchema: getItemInput,
    outputSchema: getItemOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    run: (client, rawInput) => kbGetItem(client, getItemInput.parse(rawInput)),
  },
  {
    name: 'kb_get_items',
    title: 'Get several saved items',
    description:
      'Read up to 20 saved items by id in one call: title, URL, tags and notes, plus an excerpt (default 500 characters) or the full text (up to 20,000 characters per item), and optionally their highlights (up to 50 per item; highlightsTruncated marks the rest, read them with kb_highlights). Text, highlights and notes share 60,000 characters per call. Ids that are not found are listed in missing. Items in the Archive are not read unless includeArchived is true; their ids are named in the notice.',
    inputSchema: getItemsInput,
    outputSchema: getItemsOutput,
    formatText: formatGetItemsText,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    run: (client, rawInput) => kbGetItems(client, getItemsInput.parse(rawInput)),
  },
  {
    name: 'kb_taxonomy',
    title: 'Tags, folders and sites',
    description:
      "List the tags, folders, sites (hosts), source types, feeds and locations in the user's saved KnowMan library, each with an item count, plus the total number of matching items. Archive items are not counted unless location is archive; set that only when the user explicitly asks to include archived items. Accepts the same filters as kb_search, so the counts can be conditional (for example the tags used by Knowledge Base items saved this year). A tag or folder is listed only when at least one matching item uses it. Up to 200 values per list; a longer list is reported as truncated.",
    inputSchema: taxonomyInput,
    outputSchema: taxonomyOutput,
    formatText: formatTaxonomyText,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    run: (client, rawInput) => kbTaxonomy(client, taxonomyInput.parse(rawInput)),
  },
  {
    name: 'kb_highlights',
    title: 'Your highlights',
    description:
      "List the user's highlights in the saved KnowMan library, newest first, each with the item it belongs to. Highlights of items in the Archive are left out unless includeArchived is true. Filter by item id, by text in the highlight or its note, and by creation date. Up to 100 per page; nextCursor returns the next page.",
    inputSchema: highlightsInput,
    outputSchema: highlightsOutput,
    formatText: formatHighlightsText,
    // Hosted MCP uses this scope to refresh the grant or show reconnect guidance.
    scope: API_KEY_SCOPES.HIGHLIGHTS_READ,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    run: (client, rawInput) => kbHighlights(client, highlightsInput.parse(rawInput)),
  },
  {
    name: 'kb_save',
    title: 'Save a link',
    description:
      "Save a URL; KnowMan may fetch the page. When webhooks are enabled, creating an item can send its id, title, URL and location to your item.created webhook destinations. Re-saving can reset the saved date, move the item, or fetch it again and replace a poor capture; restoring from Trash also marks it unread. A note, if given, replaces the existing note when that separate update succeeds (blank text clears it); the result does not confirm it. A Knowledge Base request is a second step that can fail while the save succeeds. Links marked trust:'internal' can be placed in the Knowledge Base even when Inbox is requested.",
    inputSchema: saveInput,
    outputSchema: saveOutput,
    scope: API_KEY_SCOPES.ITEMS_WRITE,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    run: (client, rawInput) => kbSave(client, saveInput.parse(rawInput)),
  },
  {
    name: 'kb_recent',
    title: 'Recent saved items',
    description:
      "List the user's most recently saved items, newest first (up to 100), optionally by location, scope or source type. Items in the Archive are left out unless includeArchived is true. kb_search lists and filters the whole library.",
    inputSchema: recentInput,
    outputSchema: recentOutput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    run: (client, rawInput) => kbRecent(client, recentInput.parse(rawInput)),
  },
  {
    name: 'kb_memories',
    title: 'Your memories',
    description:
      "Deprecated: use kb_research. List saved memories (claims, decisions, playbooks) from the Knowledge Base; use kind 'playbook' to find step-by-step processes the user has taught KnowMan. Read-only. Best first stop for process, strategy and how-to questions (kind 'playbook'). Memories whose source item is in the Archive are left out unless includeArchived is true.",
    formatText: (rows: MemoryResult[]) => JSON.stringify(rows.map((row) => row.playbookStepsUnavailable
      ? { ...row, partial: true, note: 'Playbook steps are temporarily unavailable.' }
      : row)),
    inputSchema: memoriesInput,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    run: (client, rawInput) => kbMemories(client, memoriesInput.parse(rawInput)),
  },
]

export const STDIO_TOOL_DEFINITIONS = TOOL_DEFINITIONS.map((def) => {
  if (def.name === 'kb_get_item') return {
    ...def,
    annotations: { ...def.annotations, readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }
  if (def.name === 'kb_search' || def.name === 'kb_recent') return {
    ...def,
    description: def.name === 'kb_search'
      ? def.description.replace(KB_SEARCH_LEAD, `${KB_SEARCH_LEAD} Over stdio, listing items can trigger background processing that sends eligible RSS item text to KnowMan's AI provider and writes candidate memories.`)
      : `${def.description} Over stdio, listing items can trigger background processing that sends eligible RSS item text to KnowMan's AI provider and writes candidate memories.`,
    annotations: { ...def.annotations, readOnlyHint: false, idempotentHint: false, openWorldHint: true },
  }
  return def
})
