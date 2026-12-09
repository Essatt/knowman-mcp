// kb_show_answer: the hosted-only tool that draws an answer written by the host's own model
// (design decision 2026-12-08, docs/design/2026-11-23-chat-apps-living-text-spec.md sections 2, 5 and 6).
// The hosted route (packages/api/src/routes/mcp-remote.ts) lists it for a caller with the chat-app features,
// and serves it itself with the caller it authenticated; it is not part of TOOL_DEFINITIONS, so the stdio
// server never lists it.
import { z } from 'zod'
import { ResearchShowOutputSchema, ResearchShowSegmentsSchema, type ResearchShowOutput } from '@knowman/shared/contracts'
import { KNOWMAN_SERVER_INSTRUCTIONS } from './instructions'
import type { KnowmanToolDefinition } from './register'
import { TOOL_DEFINITIONS } from './tools'

/** What a client that shows the answer view is told (spec 2.1, exact text). */
export const SHOW_ANSWER_SHOWN_TEXT =
  'The answer with sources is already shown to the user. Do not repeat it. Reply with at most one short follow-up question, or nothing.'

export const showAnswerInput = z.object({
  segments: ResearchShowSegmentsSchema.describe(
    'Your whole answer, in reading order. A text segment is a plain sentence. A mark is a phrase the sources support: its text, and refs. '
    + 'Each ref names a passage by itemId and copies an exact quote from that passage text (10 to 500 characters). '
    + 'kind "source": 1 to 10 refs that all support the phrase. kind "conflict": exactly 2 refs whose passages disagree with each other. '
    + 'A mark whose quotes are not found in the saved item stays plain text.',
  ),
  includeArchived: z.boolean().default(false).describe('Set only when the user explicitly asks to include archived items.'),
}).strict()

export const SHOW_ANSWER_TOOL: KnowmanToolDefinition = {
  name: 'kb_show_answer',
  title: 'Show your answer with its sources',
  description:
    'Show the user an answer you wrote from kb_research passages, with the sources that support it. Call it once, right after kb_research, '
    + 'instead of repeating the answer in chat; send the answer as segments in order, marking supported phrases with exact quotes from the returned passages. '
    + 'Each quote must be words from the saved text or note. When the result says the answer is already shown, '
    + 'reply with at most one short follow-up question, or nothing. When the result returns the answer as text with [n] citations and a source list, '
    + 'give the user that answer with those citations. Read-only: nothing is saved.',
  inputSchema: showAnswerInput,
  outputSchema: ResearchShowOutputSchema,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  // Never called through a client: the hosted route runs the show service with the caller it authenticated.
  run: async () => { throw new Error('kb_show_answer is served by the hosted MCP route, never through an API client') },
}

/** kb_research's description while the show tool is on: the main text unchanged, then the one extra step. */
export const RESEARCH_DESCRIPTION_WITH_SHOW_ANSWER =
  `${TOOL_DEFINITIONS.find((def) => def.name === 'kb_research')!.description} After you write your answer, you may call kb_show_answer once with it and exact quotes from the returned passages that support its claims, so the user sees it with its sources.`

const TEXT_ONLY_STEP =
  'Write one answer yourself in normal chat, using the returned evidence. Cite supporting sources inline as [title](URL).'
// Short on purpose: the whole instruction text stays within 1000 characters.
const SHOW_STEP =
  'Write one answer yourself from the returned evidence. You may send it once to kb_show_answer with exact quotes; else cite inline as [title](URL).'

/** The server instructions while the show tool is on: the same text with one sentence replaced. */
export const SHOW_ANSWER_SERVER_INSTRUCTIONS = KNOWMAN_SERVER_INSTRUCTIONS.replace(TEXT_ONLY_STEP, SHOW_STEP)

/**
 * The text for a client that cannot show the answer view (spec 5): the answer with [n] citations,
 * a numbered source list with a link into KnowMan, and each disagreement with what each side says.
 */
export function formatShowAnswerText(output: ResearchShowOutput, appUrl: string): string {
  const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim()
  const lines = [output.answerText]
  if (output.citations.length > 0) {
    lines.push('', 'Sources')
    for (const citation of output.citations) {
      const details = [citation.site, citation.savedAt.slice(0, 10)].filter(Boolean).join(', ')
      lines.push(`[${citation.n}] ${oneLine(citation.title) || 'Untitled'}${details ? ` — ${details}` : ''} — ${appUrl.replace(/\/+$/, '')}/read/${citation.itemId}`)
    }
  }
  for (const segment of output.answer) {
    if (segment.type !== 'mark' || segment.kind !== 'conflict') continue
    const sides = segment.sides.map((side) => `[${side.citation}] (${side.date}${side.newer ? ', newer' : ''}) says "${oneLine(side.quote)}"`)
    lines.push('', `Your saves disagree: ${sides.join('; ')}`)
  }
  return lines.join('\n')
}
