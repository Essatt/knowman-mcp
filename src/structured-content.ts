// Structured tool-result shapes. The MCP Apps cards bundle was removed in 0.3.1;
// only the shape function remains, so hosts that read structuredContent still get it.
export function structuredContentFor(
  toolName: string,
  result: unknown,
): Record<string, unknown> | undefined {
  switch (toolName) {
    // Both return API data as it is, so the result object is the structuredContent.
    // kb_research can succeed with no data (the client returns `null` when an API
    // answers `data: null`): a payload that is not an object is then the output
    // schema's empty result.
    case 'kb_research':
    case 'kb_get_item':
      return isObject(result) ? result : {}
    // These four are built by an explicit mapper to match their declared
    // outputSchema (search-tools.ts), so the result object is the structuredContent.
    case 'kb_search':
    case 'kb_taxonomy':
    case 'kb_get_items':
    case 'kb_highlights':
      return result as Record<string, unknown>
    case 'kb_recent':
      return { view: 'recent', results: result }
    case 'kb_ask': {
      const value = result as { answer?: unknown; citations?: unknown; otherCitations?: unknown }
      return {
        view: 'ask',
        answer: value.answer,
        citations: value.citations,
        otherCitations: Array.isArray(value.otherCitations) ? value.otherCitations : [],
      }
    }
    case 'kb_save':
      return { view: 'save', item: result }
    case 'kb_memories':
      return { view: 'memories', memories: result }
    default:
      return undefined
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
