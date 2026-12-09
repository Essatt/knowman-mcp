// One line per tool. Order is part of the contract: reads first, writes last.
import { inbox, itemStatus, libraryStatus, memoryList, openInKnowman, readerOpen, rulePreview, week } from './read'
import { highlightList, offer, sourcesStatus, tidy } from './more'
import { applyFolder, applyTags, highlightCreate, keepAnswer, move, recapture, remember, saveNote } from './write'
import { loadItem, saveView, type FeatureToolDefinition } from './shared'
import type { KnowmanClient } from '../client'
import type { KnowmanToolResult } from '../register'

export type { FeatureToolDefinition } from './shared'

export const FEATURE_TOOL_DEFINITIONS: readonly FeatureToolDefinition[] = [
  libraryStatus,
  itemStatus,
  readerOpen,
  highlightList,
  memoryList,
  offer,
  inbox,
  tidy,
  week,
  rulePreview,
  sourcesStatus,
  openInKnowman,
  highlightCreate,
  remember,
  keepAnswer,
  move,
  applyTags,
  applyFolder,
  recapture,
  saveNote,
]

/**
 * Adds the `save` view's keys to kb_save's receipt (features 7 and 8). The text
 * and the receipt's own fields are untouched, so kb_save's outputSchema still
 * holds. An item that cannot be read here (archived, gone) keeps the receipt as it was.
 */
export async function withSaveView(client: KnowmanClient, result: KnowmanToolResult, receipt: unknown): Promise<KnowmanToolResult> {
  const { id, outcome } = (receipt ?? {}) as { id?: unknown; outcome?: unknown }
  if (typeof id !== 'string') return result
  try {
    const item = await loadItem(client, id)
    const { item: drawn, ...view } = saveView(item, typeof outcome === 'string' && outcome.startsWith('already'))
    const kept = (result.structuredContent?.item ?? {}) as Record<string, unknown>
    const title = (drawn as { title: string }).title
    const location = kept.location ?? (drawn as { location?: string }).location
    return { ...result, structuredContent: { ...result.structuredContent, ...view, item: { ...kept, location, title } } }
  } catch {
    return result
  }
}

/** Plain-word text for hosts without views, and the app-view payload as structuredContent. */
export async function runFeatureTool(
  def: FeatureToolDefinition,
  client: KnowmanClient,
  args: Record<string, unknown>,
): Promise<KnowmanToolResult> {
  const data = await def.run(client, args)
  return { content: [{ type: 'text', text: def.formatText(data) }], structuredContent: def.view?.(data) ?? data }
}
