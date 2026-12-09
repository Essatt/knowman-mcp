// Chat-app feature tools (living-text spec, features 1 and 4-18). Hosted server
// only, behind MCP_APP_FEATURES_ENABLED: they are NOT part of TOOL_DEFINITIONS,
// so the stdio server and its README are unchanged.
//
// Every REST call here is a literal `client.request('METHOD', path)`: the OAuth
// dispatch allowlist is generated from these calls
// (packages/api/src/scripts/generate-mcp-oauth-rest-routes.ts).
import type { ApiKeyScope } from '@knowman/shared/contracts/entities'
import { z } from 'zod'
import { KnowmanApiError, type KnowmanClient } from '../client'
import { SearchInputError } from '../search-tools'
import type { KnowmanToolDefinition } from '../register'

export type FeatureToolDefinition = Omit<KnowmanToolDefinition, 'run' | 'formatText'> & {
  /** Every API key scope the call needs; all of them are required. */
  scopes: ApiKeyScope[]
  formatText: (result: any) => string
  /** The strict app-view payload (packages/mcp/ui/CONTRACTS.md). Absent: the result itself, which draws nothing. */
  view?: (result: any) => Record<string, unknown>
  run: (client: KnowmanClient, rawInput: unknown) => Promise<Record<string, unknown>>
}

export const WEB_URL = 'https://app.knowman.io'

export const READ_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}

/** A change the user approves in the host. `replaces`: it overwrites a value instead of only adding one. */
export const writeAnnotations = (options: { replaces?: boolean; repeatable?: boolean; web?: boolean } = {}) => ({
  readOnlyHint: false,
  destructiveHint: options.replaces === true,
  idempotentHint: options.repeatable === true,
  openWorldHint: options.web === true,
})

export function defineFeatureTool<S extends z.AnyZodObject, R extends object>(tool: {
  name: string
  title: string
  description: string
  inputSchema: S
  annotations: FeatureToolDefinition['annotations']
  scopes: ApiKeyScope[]
  run: (client: KnowmanClient, input: z.output<S>) => Promise<R>
  formatText: (result: R) => string
  view?: (result: R) => Record<string, unknown>
}): FeatureToolDefinition {
  return {
    ...tool,
    formatText: tool.formatText as (result: any) => string,
    view: tool.view as ((result: any) => Record<string, unknown>) | undefined,
    run: async (client, rawInput) =>
      (await tool.run(client, tool.inputSchema.parse(rawInput))) as Record<string, unknown>,
  }
}

export const includeArchived = z
  .boolean()
  .optional()
  .describe('Set true only when the user explicitly asks to include archived items.')

export const itemId = z.string().uuid().describe('Item id from another KnowMan tool.')

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const parts = (iso: string) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  const year = date.getUTCFullYear() === new Date().getUTCFullYear() ? '' : ` ${date.getUTCFullYear()}`
  return { day: date.getUTCDate(), month: MONTHS[date.getUTCMonth()]!, year }
}
/** "12 Oct", with the year when it is not this one. The views print dates as sent. */
export const shortDate = (iso: string): string | undefined => {
  const p = parts(iso)
  return p ? `${p.day} ${p.month.slice(0, 3)}${p.year}` : undefined
}
/** "March", for "already saved since March". */
export const sinceDate = (iso: string): string | undefined => {
  const p = parts(iso)
  return p ? `${p.month}${p.year}` : undefined
}

/** Drop absent keys: a view rejects a null where it expects the key to be missing. */
export const present = <T extends Record<string, unknown>>(value: T): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null && v !== ''))

const viewLocation = (place: Place) => (place === 'kb' ? 'knowledge_base' : place)

/** The `save` view of one item. `already` marks a link that was saved before this request. */
export const saveView = (item: ItemDetail, already = false): Record<string, unknown> => {
  const state = readState(item.extractionStatus)
  return present({
    view: 'save',
    v: 1,
    state: state === 'couldnt_read' ? 'failed' : already ? 'already' : state,
    item: { id: item.id, title: item.title || item.url, location: viewLocation(item.location) },
    since: sinceDate(item.createdAt),
    highlights: item.highlights?.length || undefined,
  })
}

export type Place = 'inbox' | 'kb' | 'archive'
export const placeName = (place: string | null | undefined): string =>
  place === 'kb' ? 'Library' : place === 'archive' ? 'Archive' : 'Inbox'

export const day = (value: unknown): string =>
  typeof value === 'string' ? value.slice(0, 10) : ''

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

export const readState = (extractionStatus: unknown): 'reading' | 'saved' | 'couldnt_read' => {
  if (extractionStatus === 'pending' || extractionStatus === 'extracting' || extractionStatus === 'escalating') return 'reading'
  if (extractionStatus === 'failed' || extractionStatus === 'needs_capture' || extractionStatus === 'unavailable') return 'couldnt_read'
  return 'saved'
}

export interface ItemDetail {
  id: string
  url: string
  title: string | null
  siteName?: string | null
  content?: string | null
  location: Place
  createdAt: string
  extractionStatus?: string
  tags?: Array<{ id: string; name: string }>
  folder?: { id: string; name: string } | null
  folderId?: string | null
  /** Where each highlight was made, as its writer saved it. */
  highlights?: StoredHighlight[]
}

/** A highlight of an item and, when its writer saved it, where in the saved text it was made. */
export interface StoredHighlight {
  id: string
  text: string
  note?: string | null
  startOffset?: number | null
  endOffset?: number | null
  textPrefix?: string | null
  textSuffix?: string | null
}

/** Turn the API's refusals into the sentence the user should hear. */
export async function explain<T>(promise: Promise<T>, messages: Record<number, string> = {}): Promise<T> {
  try {
    return await promise
  } catch (error) {
    if (error instanceof KnowmanApiError && error.status !== null) {
      const message = messages[error.status] ?? (error.status === 404 ? 'Item not found.' : undefined)
      if (message) throw new SearchInputError(message)
    }
    throw error
  }
}

/** One item of the signed-in workspace. An archived one is refused unless the user asked for it. */
export async function loadItem(
  client: KnowmanClient,
  id: string,
  options: { content?: boolean; highlights?: boolean; includeArchived?: boolean } = {},
): Promise<ItemDetail> {
  const data = await explain(
    client.request<ItemDetail | { item: ItemDetail }>('GET', `/api/v1/items/${encodeURIComponent(id)}`, {
      query: {
        includeContent: options.content ? 'true' : 'false',
        includeTags: 'true',
        includeFolder: 'true',
        // The API drops them for a credential without highlights:read.
        includeHighlights: options.highlights ? 'true' : undefined,
      },
    }),
  )
  const item = 'item' in data ? data.item : data
  if (item.location === 'archive' && !options.includeArchived) {
    throw new SearchInputError('That item is in your Archive. Ask me to include archived items to use it.')
  }
  return item
}

const QUOTE_MARKS: Record<string, string> = { "'": "['‘’]", '"': '["“”]' }

/** `quote` as a pattern that tolerates line breaks and curly quote marks: empty when the quote has no word. */
function quotePattern(quote: string): string {
  return quote
    .trim()
    .split(/\s+/)
    .map((word) =>
      word
        .replace(/[‘’]/g, "'")
        .replace(/[“”]/g, '"')
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/['"]/g, (mark) => QUOTE_MARKS[mark]!),
    )
    .join('\\s+')
}

/** Where `quote` sits in `text`, tolerating line breaks and curly quote marks. */
export function findQuote(text: string, quote: string): { start: number; end: number } | null {
  const pattern = quotePattern(quote)
  if (!pattern) return null
  const found = new RegExp(pattern).exec(text)
  return found ? { start: found.index, end: found.index + found[0].length } : null
}

/**
 * Where a stored highlight sits in `text`: at its saved offsets while they hold its words, else where the words
 * saved on each side of it put it, and only then at the first copy of its words. A sentence that occurs twice
 * needs that to open where it was highlighted.
 */
export function findHighlight(
  text: string,
  highlight: Pick<StoredHighlight, 'text' | 'startOffset' | 'endOffset' | 'textPrefix' | 'textSuffix'>,
): { start: number; end: number } | null {
  const { text: words, startOffset, endOffset, textPrefix, textSuffix } = highlight
  if (startOffset != null && endOffset != null && startOffset >= 0 && text.slice(startOffset, endOffset) === words) {
    return { start: startOffset, end: endOffset }
  }
  const pattern = quotePattern(words)
  if (pattern && (textPrefix || textSuffix)) {
    const squash = (value: string) => value.replace(/\s+/g, ' ').toLowerCase()
    let best: { start: number; end: number } | null = null
    let bestScore = 0
    for (const found of text.matchAll(new RegExp(pattern, 'g'))) {
      const start = found.index
      const end = start + found[0].length
      // Twice the saved length of each side, so a line break where the other text has a space still fits.
      const before = text.slice(Math.max(0, start - 2 * (textPrefix?.length ?? 0)), start)
      const after = text.slice(end, end + 2 * (textSuffix?.length ?? 0))
      const score =
        Number(textPrefix ? squash(before).endsWith(squash(textPrefix)) : false) +
        Number(textSuffix ? squash(after).startsWith(squash(textSuffix)) : false)
      if (score > bestScore) {
        best = { start, end }
        bestScore = score
      }
      // Both sides fit: no other copy can fit better.
      if (bestScore === 2) break
    }
    if (best) return best
  }
  return findQuote(text, words)
}
