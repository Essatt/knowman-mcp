// Write tools: undoable changes the user approves in the host (founder decision
// 2026-12-08). All need the knowman.organize permission. There is deliberately
// no tool to forget, delete, change rules or feeds, or export.
import { z } from 'zod'
import { SearchInputError } from '../search-tools'
import {
  WEB_URL,
  day,
  defineFeatureTool,
  explain,
  findQuote,
  includeArchived,
  itemId,
  loadItem,
  placeName,
  readState,
  saveView,
  writeAnnotations,
  type ItemDetail,
} from './shared'
import { KnowmanApiError, type KnowmanClient } from '../client'

/** Feature 6: highlight a sentence of a saved item. */
export const highlightCreate = defineFeatureTool({
  name: 'kb_highlight_create',
  title: 'Highlight a sentence',
  description:
    'Highlight one sentence of a saved item, only when the user asks. The text must be copied exactly from the saved item.',
  inputSchema: z.object({
    itemId,
    text: z.string().min(1).max(5_000).describe('The sentence, exactly as saved.'),
    note: z.string().max(2_000).optional(),
    // Sent by the reader view: where the selection starts and ends in the saved text. Both are checked.
    start: z.number().int().min(0).optional(),
    end: z.number().int().min(0).optional(),
    includeArchived,
  }),
  annotations: writeAnnotations(),
  // items:write because the route sits under /api/v1/items; highlights:write is the new permission.
  scopes: ['items:read', 'items:write', 'highlights:write'],
  run: async (client, input) => {
    const item = await loadItem(client, input.itemId, { content: true, includeArchived: input.includeArchived })
    const content = item.content ?? ''
    // A selection names one occurrence; without it the sentence is found by its text.
    const found =
      input.start === undefined
        ? findQuote(content, input.text)
        : content.startsWith(input.text, input.start)
          ? { start: input.start, end: input.start + input.text.length }
          : null
    if (!found) throw new SearchInputError('That sentence is not in the saved text, so nothing was highlighted.')
    if (input.end !== undefined && input.end !== found.end) {
      throw new SearchInputError('That sentence does not end there in the saved text, so nothing was highlighted.')
    }
    const text = content.slice(found.start, found.end)
    const id = item.id
    const data = await explain(
      client.request<{ highlight: { id: string } }>('POST', `/api/v1/items/${encodeURIComponent(id)}/highlights`, {
        body: {
          text,
          ...(input.note ? { note: input.note } : {}),
          textPrefix: content.slice(Math.max(0, found.start - 50), found.start),
          textSuffix: content.slice(found.end, found.end + 50),
        },
      }),
    )
    return {
      highlightId: data.highlight.id,
      itemId: item.id,
      title: item.title,
      text,
      note: input.note ?? null,
      openUrl: `${WEB_URL}/read/${item.id}`,
    }
  },
  formatText: (r) =>
    `Highlighted in ${r.title ?? '(untitled)'}: "${r.text}"${r.note ? ` Note: ${r.note}` : ''} ${r.openUrl}`,
  view: (r) => ({ view: 'highlight-done', v: 1, text: r.text, title: r.title ?? '', itemId: r.itemId }),
})

/** Features 10 and 11: remember a choice. */
export const remember = defineFeatureTool({
  name: 'kb_remember',
  title: 'Remember a choice',
  description:
    "Remember one decision or note in the user's words, only after the user says to keep it. Ask at most once per conversation.",
  inputSchema: z.object({ text: z.string().trim().min(1).max(2_000) }),
  annotations: writeAnnotations(),
  scopes: ['memories:write'],
  run: async (client, input) => {
    const data = await client.request<{ memory: { id: string; createdAt: string } }>('POST', '/api/v1/memories', {
      body: {
        kind: 'note',
        // A title is given so the server does not spend a model call writing one.
        title: input.text.slice(0, 80),
        body: input.text,
        confidence: 1,
        // The user's own choice: a 'user' memory never fades.
        createdBy: 'user',
      },
    })
    return {
      view: 'remembered' as const,
      memoryId: data.memory.id,
      text: input.text,
      savedAt: data.memory.createdAt,
      forgetUrl: `${WEB_URL}/memories/${data.memory.id}`,
    }
  },
  formatText: (r) => `Remembered (${day(r.savedAt)}): ${r.text}\nForget it in KnowMan: ${r.forgetUrl}`,
})

/** Features 9 (save as note) and 10: keep an answer as a note. */
export const keepAnswer = defineFeatureTool({
  name: 'kb_keep_answer',
  title: 'Keep an answer as a note',
  description:
    'Save an answer, or a note about a link that could not be read, into the Library as a note. Only when the user says to keep it.',
  inputSchema: z.object({
    title: z.string().trim().min(1).max(200),
    text: z.string().trim().min(1).max(50_000).describe('The note, in Markdown.'),
  }),
  annotations: writeAnnotations(),
  scopes: ['items:write', 'folders:write'],
  run: async (client, input) => {
    const data = await explain(
      client.request<{ page: { id: string } }>('POST', '/api/v1/pages', {
        body: { title: input.title, body: input.text },
      }),
      { 404: 'Notes are not turned on for this account yet, so nothing was saved.' },
    )
    return { view: 'kept' as const, id: data.page.id, title: input.title, openUrl: `${WEB_URL}/my-knowledge/wiki/${data.page.id}` }
  },
  formatText: (r) => `Kept in your Library: ${r.title} ${r.openUrl}`,
})

/** Features 7 and 13: move between Inbox, Library and Archive. */
export const move = defineFeatureTool({
  name: 'kb_move',
  title: 'Move a saved item',
  description:
    'Move one saved item to the Inbox, the Library or the Archive, only when the user asks. The result says where it was, so it can be moved back.',
  inputSchema: z.object({ itemId, location: z.enum(['inbox', 'knowledge_base', 'archive']), includeArchived })
    .describe('knowledge_base is the Library.'),
  annotations: writeAnnotations({ replaces: true, repeatable: true }),
  scopes: ['items:write', 'folders:write'],
  run: async (client, input) => {
    const item = await loadItem(client, input.itemId, { includeArchived: input.includeArchived })
    const location = input.location === 'knowledge_base' ? ('kb' as const) : input.location
    const id = item.id
    await explain(client.request('PATCH', `/api/v1/items/${encodeURIComponent(id)}`, { body: { location } }))
    return { view: 'moved' as const, id: item.id, title: item.title, from: item.location, to: location }
  },
  formatText: (r) =>
    `Moved ${r.title ?? '(untitled)'} from your ${placeName(r.from)} to your ${placeName(r.to)}.`,
})

const itemIds = z.array(z.string().uuid()).min(1).max(20).describe('Item ids from another KnowMan tool.')

interface Change {
  id: string
  title: string | null
  ok: boolean
  error?: string
  /** Something was written for this item although `ok` is false. */
  partial?: boolean
}

const why = (error: unknown): string =>
  error instanceof SearchInputError
    ? error.message
    : error instanceof KnowmanApiError && error.status === 429
      ? 'Rate limited. Try this one again in a minute.'
      : 'It could not be changed.'

/** One item at a time: a refused item is reported and the others still happen. */
async function forEachItem<T extends object>(
  client: KnowmanClient,
  input: { itemIds: string[]; includeArchived?: boolean },
  change: (item: ItemDetail) => Promise<T & Partial<Change>>,
): Promise<Array<Change & Partial<T>>> {
  const results: Array<Change & Partial<T>> = []
  for (const id of new Set(input.itemIds)) {
    let title: string | null = null
    try {
      const item = await loadItem(client, id, { includeArchived: input.includeArchived })
      title = item.title
      results.push({ id, title, ok: true, ...(await change(item)) })
    } catch (error) {
      if (client.signal?.aborted) throw error
      results.push({ id, title, ok: false, error: why(error) } as Change & Partial<T>)
    }
  }
  if (results.every((result) => !result.ok && !result.partial)) throw new SearchInputError(`Nothing was changed. ${results[0]!.error}`)
  return results
}

const changeText = (rows: Change[], done: (row: any) => string) =>
  rows.map((row) => `${row.title ?? row.id}: ${row.ok ? done(row) : row.error}`).join('\n')

/** Feature 14: tag saves. */
export const applyTags = defineFeatureTool({
  name: 'kb_apply_tags',
  title: 'Tag saved items',
  description: 'Add tags to up to 10 saved items, only after the user agrees. Existing tags are kept.',
  // 10 x (1 read + 5 tags) stays under the API's 100 requests a minute.
  inputSchema: z.object({ itemIds: itemIds.max(10), tags: z.array(z.string().trim().min(1).max(50)).min(1).max(5), includeArchived }),
  annotations: writeAnnotations({ repeatable: true }),
  scopes: ['items:write', 'tags:write'],
  run: async (client, input) => {
    const items = await forEachItem(client, input, async (item) => {
      const had = new Set((item.tags ?? []).map((tag) => tag.name.toLowerCase()))
      const missing = input.tags.filter((tag) => !had.has(tag.toLowerCase()))
      const added: string[] = []
      const id = item.id
      for (const tagName of missing) {
        try {
          await explain(client.request('POST', `/api/v1/items/${encodeURIComponent(id)}/tags`, { body: { tagName } }))
        } catch (error) {
          if (client.signal?.aborted || added.length === 0) throw error
          const left = missing.slice(added.length).join(', ')
          return { added, ok: false, partial: true, error: `tagged ${added.join(', ')}, but not ${left}. ${why(error)}` }
        }
        added.push(tagName)
      }
      return { added }
    })
    return { view: 'tagged' as const, tags: input.tags, items }
  },
  formatText: (r) =>
    changeText(r.items, (row) => (row.added.length > 0 ? `tagged ${row.added.join(', ')}` : 'already had these tags')),
})

/** Feature 14: file saves into an existing folder. */
export const applyFolder = defineFeatureTool({
  name: 'kb_apply_folder',
  title: 'Move saved items into a folder',
  description:
    'Put up to 20 saved items into an existing folder (ids from kb_taxonomy), or take them out with folderId null. Only after the user agrees. The result says where each was.',
  inputSchema: z.object({ itemIds, folderId: z.string().uuid().nullable(), includeArchived }),
  annotations: writeAnnotations({ replaces: true, repeatable: true }),
  scopes: ['items:write', 'folders:write'],
  run: async (client, input) => {
    const items = await forEachItem(client, input, async (item) => {
      const id = item.id
      await explain(
        client.request('PATCH', `/api/v1/items/${encodeURIComponent(id)}`, { body: { folderId: input.folderId } }),
        { 404: 'The item or the folder was not found.' },
      )
      return { previousFolderId: item.folder?.id ?? item.folderId ?? null, previousFolder: item.folder?.name ?? null }
    })
    return { view: 'filed' as const, folderId: input.folderId, items }
  },
  formatText: (r) =>
    changeText(
      r.items,
      (row) => `${r.folderId ? 'moved into the folder' : 'taken out of its folder'} (was: ${row.previousFolder ?? 'no folder'})`,
    ),
})

/** Feature 9: try a failed link again. */
export const recapture = defineFeatureTool({
  name: 'kb_recapture',
  title: 'Try reading a link again',
  description: 'Fetch a saved link again when it could not be read. Only for items that could not be read.',
  inputSchema: z.object({ itemId, includeArchived }),
  annotations: writeAnnotations({ replaces: true, web: true }),
  scopes: ['items:write', 'folders:write'],
  run: async (client, input) => {
    const item = await loadItem(client, input.itemId, { includeArchived: input.includeArchived })
    if (readState(item.extractionStatus) !== 'couldnt_read') {
      throw new SearchInputError(
        `That link does not need another try: it is ${readState(item.extractionStatus) === 'reading' ? 'still being read' : 'already saved'}.`,
      )
    }
    const id = item.id
    await explain(client.request('POST', `/api/v1/items/${encodeURIComponent(id)}/reparse`), {
      400: "KnowMan can't fetch that address.",
      403: "KnowMan can't fetch that address.",
    })
    const after = await loadItem(client, item.id, { includeArchived: input.includeArchived })
    return {
      drawn: saveView(after),
      id: after.id,
      title: after.title,
      url: after.url,
      state: readState(after.extractionStatus),
    }
  },
  formatText: (r) =>
    r.state === 'saved'
      ? `Read it this time: ${r.title ?? r.url}`
      : r.state === 'reading'
        ? `Trying again: ${r.title ?? r.url}`
        : `Still couldn't read it: ${r.url}. I can keep a note about it instead.`,
  view: (r) => r.drawn,
})

/** Feature 9: keep a link that could not be read as a note. */
export const saveNote = defineFeatureTool({
  name: 'kb_save_note',
  title: 'Keep a link as a note',
  description: 'Keep a note with the address of a saved link that could not be read. Only when the user asks.',
  inputSchema: z.object({ itemId, includeArchived }),
  annotations: writeAnnotations(),
  scopes: ['items:read', 'items:write', 'folders:write'],
  run: async (client, input) => {
    const item = await loadItem(client, input.itemId, { includeArchived: input.includeArchived })
    if (readState(item.extractionStatus) !== 'couldnt_read') {
      throw new SearchInputError('A note like this is only for a link that could not be read, so nothing was saved.')
    }
    const title = (item.title || item.url).slice(0, 190)
    const data = await explain(
      client.request<{ page: { id: string } }>('POST', '/api/v1/pages', {
        body: { title: `Note: ${title}`, body: item.url },
      }),
      { 404: 'Notes are not turned on for this account yet, so nothing was saved.' },
    )
    return { view: 'kept' as const, id: data.page.id, title: `Note: ${title}`, openUrl: `${WEB_URL}/my-knowledge/wiki/${data.page.id}` }
  },
  formatText: (r) => `Kept in your Library: ${r.title} ${r.openUrl}`,
})
