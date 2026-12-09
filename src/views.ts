import { StrictResearchViewSchema } from '@knowman/shared/contracts'

export const VIEWS = ['search', 'recent', 'ask', 'save', 'memories'] as const

export type View = (typeof VIEWS)[number] | 'research'
export type { ResearchView } from '@knowman/shared/contracts'

export function viewOf(structuredContent: unknown): View | undefined {
  try {
    if (
      typeof structuredContent !== 'object' ||
      structuredContent === null ||
      Array.isArray(structuredContent)
    ) {
      return undefined
    }
    const view = (structuredContent as Record<string, unknown>).view
    if (view === 'research') {
      return StrictResearchViewSchema.safeParse(structuredContent).success ? 'research' : undefined
    }
    if (typeof view !== 'string') {
      return undefined
    }
    return (VIEWS as readonly string[]).includes(view) ? (view as View) : undefined
  } catch {
    return undefined
  }
}

