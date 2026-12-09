// Read tools that draw an offer or a list the other reads do not (features 5, 10, 11, 14, 17).
import { z } from 'zod'
import { FOLDER_MIN_SCORE, TAG_MIN_SCORE } from '../../../ai-core/src/suggest'
import { KnowmanApiError, type KnowmanClient } from '../client'
import { SearchInputError } from '../search-tools'
import {
  READ_ANNOTATIONS,
  WEB_URL,
  day,
  defineFeatureTool,
  explain,
  includeArchived,
  itemId,
  plural,
  present,
  shortDate,
  writeAnnotations,
} from './shared'

const host = (url: string | undefined): string | undefined => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, '') : undefined
  } catch {
    return undefined
  }
}

/** Feature 5: your highlights. kb_highlights keeps its own schema; this one draws. */
export const highlightList = defineFeatureTool({
  name: 'kb_highlight_list',
  title: 'Show your highlights',
  description:
    'Show the user their highlights, newest first. Use it when they ask to see highlights; use kb_highlights when you only need to read them.',
  inputSchema: z.object({
    query: z.string().trim().min(1).max(200).optional().describe('Text in the highlight or its note.'),
    itemId: itemId.optional(),
    limit: z.number().int().min(1).max(20).default(10),
    includeArchived,
  }),
  annotations: READ_ANNOTATIONS,
  scopes: ['highlights:read'],
  run: async (client, input) => {
    const data = await client.request<{
      items: Array<{
        id: string
        itemId: string
        text: string
        createdAt: string
        item?: { title: string | null; url: string } | null
      }>
    }>('GET', '/api/v1/highlights', {
      query: {
        q: input.query,
        itemId: input.itemId,
        limit: input.limit,
        excludeArchived: input.includeArchived ? undefined : 'true',
      },
    })
    return {
      highlights: data.items
        .filter((h) => h.text)
        .map((h) => ({
          id: h.id,
          itemId: h.itemId,
          text: h.text,
          title: h.item?.title ?? h.item?.url ?? '',
          url: h.item?.url,
          savedAt: h.createdAt,
        })),
    }
  },
  formatText: (r) =>
    r.highlights.length === 0
      ? 'No highlights found.'
      : r.highlights
          .map((h, i) => `${i + 1}. "${h.text}" in ${h.title || '(untitled)'} (${day(h.savedAt)}) ${WEB_URL}/read/${h.itemId}`)
          .join('\n'),
  view: (r) => ({
    view: 'highlights',
    v: 1,
    items: r.highlights.map((h) =>
      present({ id: h.id, text: h.text, itemId: h.itemId, title: h.title || 'Untitled', site: host(h.url), date: shortDate(h.savedAt) }),
    ),
  }),
})

/** Features 10 and 11: the offer line. Nothing is saved until the user taps or says yes. */
export const offer = defineFeatureTool({
  name: 'kb_offer',
  title: 'Offer to keep or remember',
  description:
    'Show the user one offer line after an answer drawn from their saves, at most once per conversation: keep the answer (send title and answer), remember a choice they just stated (send remember), or both. It saves nothing.',
  inputSchema: z.object({
    title: z.string().trim().min(1).max(200).optional().describe('A short title for the answer.'),
    answer: z.string().trim().min(1).max(50_000).optional().describe('The answer to keep, in Markdown.'),
    remember: z.string().trim().min(1).max(2_000).optional().describe("The choice to remember, in the user's words."),
  }),
  annotations: READ_ANNOTATIONS,
  scopes: ['items:read'],
  run: async (_client, input) => {
    const keep = input.title && input.answer ? { title: input.title, answer: input.answer } : null
    if (!keep && !input.remember) throw new SearchInputError('Send title and answer, or remember.')
    return { keep, remember: input.remember ?? null }
  },
  formatText: (r) =>
    [
      'If the user can see the offer, say nothing about it. Otherwise ask once:',
      r.keep
        ? `Keep this answer in your library? Show this exact note with the question.\nTitle: ${r.keep.title}\n${r.keep.answer}`
        : '',
      r.remember ? `Remember: ${r.remember}?` : '',
      'Save only after they agree.',
    ]
      .filter(Boolean)
      .join('\n'),
  view: (r) =>
    r.keep
      ? present({ view: 'keep-offer', v: 1, title: r.keep.title, text: r.keep.answer, remember: r.remember })
      : { view: 'remember-offer', v: 1, text: r.remember },
})

const TIDY_ITEMS = 8

interface Loose {
  id: string
  title: string | null
  url: string
  description?: string | null
  folderId?: string | null
  tags?: Array<{ id: string; name: string }>
}
interface Scored {
  id: string
  score: number
}
interface Suggestion {
  id: string
  kind: 'folder' | 'tag'
  targetId: string
  target: string
  items: Array<{ itemId: string; title: string }>
}

/** Feature 14: suggestions for saves with no folder or no tags, from the user's own folders and tags. */
export const tidy = defineFeatureTool({
  name: 'kb_tidy',
  title: 'Suggest where to file saves',
  description:
    'Look at recent saves that have no folder or no tags and suggest the user\'s own folders and tags for them. It moves and tags nothing, but each call can compute embeddings and use up some of the account\'s usage budget, so call it only when the user asks to tidy. Apply one with kb_apply_folder or kb_apply_tags only after the user agrees.',
  inputSchema: z.object({}),
  // Not read-only: the suggestions route computes embeddings and counts them against the usage budget.
  annotations: writeAnnotations(),
  scopes: ['items:read', 'ask', 'folders:read', 'tags:read'],
  run: async (client) => {
    const [list, facets] = await Promise.all([
      client.request<{ items: Loose[] }>('GET', '/api/v1/items', {
        query: { limit: 40, sortBy: 'createdAt', sortOrder: 'desc', excludeArchived: 'true', includeTags: 'true' },
      }),
      client.request<{ folders?: Array<{ id: string; name: string }>; tags?: Array<{ id: string; name: string }> }>(
        'GET',
        '/api/v1/items/facets',
        { query: { include: 'folders,tags', limit: 100 } },
      ),
    ])
    const names = {
      folder: new Map((facets.folders ?? []).map((f) => [f.id, f.name])),
      tag: new Map((facets.tags ?? []).map((t) => [t.id, t.name])),
    }
    const loose = list.items.filter((item) => !item.folderId || !item.tags?.length).slice(0, TIDY_ITEMS)
    const found = new Map<string, Suggestion>()
    const add = (kind: 'folder' | 'tag', targetId: string, item: Loose) => {
      const target = names[kind].get(targetId)
      if (!target) return
      const key = `${kind}:${targetId}`
      const suggestion = found.get(key) ?? { id: key, kind, targetId, target, items: [] }
      suggestion.items.push({ itemId: item.id, title: item.title ?? item.url })
      found.set(key, suggestion)
    }
    let looked = 0
    for (const item of loose) {
      let ranked: { existing: { folders: Scored[]; tags: Scored[] } }
      try {
        ranked = await client.request('POST', '/api/v1/suggestions', {
          query: { part: 'existing' },
          body: { title: (item.title ?? '').slice(0, 500), url: /^https?:\/\//i.test(item.url) ? item.url : undefined, excerpt: (item.description ?? '').slice(0, 20_000) },
        })
      } catch (error) {
        // A limit part way through: offer what was found so far.
        if (looked > 0 && error instanceof KnowmanApiError && error.status === 429) break
        throw error
      }
      looked++
      const folder = ranked.existing.folders[0]
      if (!item.folderId && folder && folder.score >= FOLDER_MIN_SCORE) add('folder', folder.id, item)
      const tag = ranked.existing.tags[0]
      if (!item.tags?.length && tag && tag.score >= TAG_MIN_SCORE) add('tag', tag.id, item)
    }
    return { looked, suggestions: [...found.values()].sort((a, b) => b.items.length - a.items.length).slice(0, 5) }
  },
  formatText: (r) =>
    r.suggestions.length === 0
      ? 'Nothing to tidy among your recent saves.'
      : r.suggestions
          .map((s) => {
            const ids = s.items.map((i) => i.itemId).join(', ')
            const what = s.kind === 'folder' ? `move into the folder ${s.target} (folder id ${s.targetId})` : `tag ${s.target}`
            return `${plural(s.items.length, 'save')}: ${what}. ${s.items.map((i) => i.title).join('; ')} (item ids ${ids})`
          })
          .join('\n'),
  view: (r) => ({ view: 'tidy', v: 1, suggestions: r.suggestions }),
})

const proOnly = {
  403: 'Feeds and newsletters could not be read. They need KnowMan Pro; if you have it, reconnect the KnowMan connector.',
}

const feedRows = async (client: KnowmanClient) =>
  explain(
    client.request<{
      items: Array<{ id: string; title: string; customTitle?: string | null; type?: string; status: string; lastPolledAt?: string | null }>
    }>('GET', '/api/v1/feeds'),
    proOnly,
  )

/** Feature 17: feed and newsletter status. Read only; changes are made in KnowMan. */
export const sourcesStatus = defineFeatureTool({
  name: 'kb_sources_status',
  title: 'Check feeds and newsletters',
  description:
    'The user\'s feeds and newsletter senders: which are on and which failed. Read only: give the user the link to change one.',
  inputSchema: z.object({}),
  annotations: READ_ANNOTATIONS,
  scopes: ['feeds:read'],
  run: async (client) => {
    const [feeds, senders] = await Promise.all([
      feedRows(client),
      explain(
        client.request<{ items: Array<{ id: string; fromEmail: string; fromName?: string | null; status: string }> }>(
          'GET',
          '/api/v1/newsletters/senders',
          { query: { limit: 100 } },
        ),
        proOnly,
      ),
    ])
    return {
      sources: [
        ...feeds.items.slice(0, 100).map((feed) => ({
          id: feed.id,
          title: feed.customTitle || feed.title || 'Untitled feed',
          kind: feed.type === 'email' ? ('newsletter' as const) : ('feed' as const),
          on: feed.status !== 'paused',
          failed: feed.status === 'error' ? ((feed.lastPolledAt && shortDate(feed.lastPolledAt)) || 'recently') : undefined,
        })),
        ...senders.items.map((sender) => ({
          id: sender.id,
          title: sender.fromName || sender.fromEmail,
          kind: 'newsletter' as const,
          on: sender.status !== 'blocked',
          failed: undefined,
        })),
      ],
    }
  },
  formatText: (r) =>
    r.sources.length === 0
      ? `No feeds or newsletters yet. Add them in KnowMan: ${WEB_URL}/feeds`
      : [
          ...r.sources.map(
            (s) => `${s.title} (${s.kind}, ${s.on ? 'on' : 'off'}${s.failed ? `, failed ${s.failed}` : ''})`,
          ),
          `Change them in KnowMan: ${WEB_URL}/feeds and ${WEB_URL}/newsletters`,
        ].join('\n'),
  view: (r) => ({
    view: 'feeds',
    v: 1,
    sources: r.sources.map((s) => present({ ...s, confirmUrl: `${WEB_URL}/${s.kind === 'feed' ? 'feeds' : 'newsletters'}` })),
  }),
})
