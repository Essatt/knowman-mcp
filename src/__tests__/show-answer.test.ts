import { describe, expect, it } from 'bun:test'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import { ResearchShowOutputSchema, type ResearchShowOutput } from '@knowman/shared/contracts'
import { KNOWMAN_SERVER_INSTRUCTIONS } from '../instructions'
import {
  RESEARCH_DESCRIPTION_WITH_SHOW_ANSWER,
  SHOW_ANSWER_SERVER_INSTRUCTIONS,
  SHOW_ANSWER_SHOWN_TEXT,
  SHOW_ANSWER_TOOL,
  formatShowAnswerText,
  showAnswerInput,
} from '../show-answer'
import { STDIO_TOOL_DEFINITIONS, TOOL_DEFINITIONS } from '../tools'

const ID_A = '3c000000-0000-4000-8000-000000000711'
const ID_B = '3c000000-0000-4000-8000-000000000712'
const ID_C = '3c000000-0000-4000-8000-000000000713'
const APP = 'https://app.knowman.io'

const FULL: ResearchShowOutput = ResearchShowOutputSchema.parse({
  answer: [
    { type: 'text', text: 'Pricing depends on usage ' },
    { type: 'mark', kind: 'single', quoteFound: true, text: 'at $10 a month', citation: 1, citations: [1], quoteSpan: { start: 0, end: 18 }, quoteSource: 'items.content' },
    { type: 'text', text: '. ' },
    {
      type: 'mark', kind: 'conflict', quoteFound: true, text: 'Your saves disagree on the cheapest plan',
      sides: [
        { citation: 2, date: '2026-11-20', quote: 'old quote words', quoteSpan: { start: 4, end: 19 }, quoteSource: 'items.notes' },
        { citation: 3, date: '2026-12-05', newer: true, quote: 'newer quote\nwords', quoteSpan: { start: 9, end: 26 }, quoteSource: 'items.content' },
      ],
    },
  ],
  citations: [
    { n: 1, itemId: ID_A, title: 'Pricing 101', site: 'example.com', savedAt: '2026-12-01T00:00:00.000Z', thumbUrl: null, quote: 'costs ten a month', quoteSpan: { start: 0, end: 18 }, quoteSource: 'items.content' },
    { n: 2, itemId: ID_B, title: 'Old  note', site: 'notes.example.com', savedAt: '2026-11-20T00:00:00.000Z', thumbUrl: null, quote: 'old quote words', quoteSpan: { start: 4, end: 19 }, quoteSource: 'items.notes' },
    { n: 3, itemId: ID_C, title: '', site: null, savedAt: '2026-12-05T00:00:00.000Z', thumbUrl: null, quote: 'newer quote words', quoteSpan: { start: 9, end: 26 }, quoteSource: 'items.content' },
  ],
  answerText: 'Pricing depends on usage at $10 a month [1]. Your saves disagree on the cheapest plan [2] [3]',
})

describe('kb_show_answer tool surface (hosted only)', () => {
  it('is not in the stdio catalog', () => {
    for (const list of [TOOL_DEFINITIONS, STDIO_TOOL_DEFINITIONS]) {
      expect(list.map((def) => def.name)).not.toContain('kb_show_answer')
    }
    expect(SHOW_ANSWER_TOOL.name).toBe('kb_show_answer')
  })

  it('is read-only and never served through an API client', async () => {
    expect(SHOW_ANSWER_TOOL.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false })
    await expect(SHOW_ANSWER_TOOL.run({} as never, {})).rejects.toThrow(/hosted MCP route/)
    expect(SHOW_ANSWER_TOOL.scope).toBeUndefined()
  })

  it('tells the model to call it once after kb_research with exact quotes, and what each result means', () => {
    const description = SHOW_ANSWER_TOOL.description
    for (const phrase of ['kb_research', 'Call it once', 'exact quote', 'words from the saved text or note', 'already shown', '[n] citations and a source list', 'Read-only']) {
      expect(description, phrase).toContain(phrase)
    }
    // Decision D7: none of the three retired words in new tool text.
    expect(description.toLowerCase()).not.toMatch(/knowledge base|evidence|provenance/)
  })

  it('takes the contract segments and includeArchived, default false, with the fixed help text', () => {
    expect(Object.keys(showAnswerInput.shape).sort()).toEqual(['includeArchived', 'segments'])
    const includeArchived = showAnswerInput.shape.includeArchived
    expect(includeArchived.description).toBe('Set only when the user explicitly asks to include archived items.')
    expect(includeArchived.isOptional()).toBe(true)
    const segments = [{ type: 'text' as const, text: 'Answer.' }]
    expect(showAnswerInput.parse({ segments })).toEqual({ segments, includeArchived: false })
    expect(showAnswerInput.parse({ segments, includeArchived: true }).includeArchived).toBe(true)
    expect(showAnswerInput.safeParse({ segments, includeArchived: 'yes' }).success).toBe(false)
    expect(showAnswerInput.safeParse({ segments, title: 'model metadata' }).success).toBe(false)
  })

  it('declares the contract as its output schema', () => {
    expect(SHOW_ANSWER_TOOL.outputSchema).toBe(ResearchShowOutputSchema)
    expect(Object.keys(SHOW_ANSWER_TOOL.outputSchema!.shape)).toEqual(['answer', 'citations', 'answerText'])
  })

  it('lists JSON schemas a host can read as they are: no $ref, no definitions', () => {
    for (const [schema, strategy] of [[showAnswerInput, 'input'], [SHOW_ANSWER_TOOL.outputSchema!, 'output']] as const) {
      const json = JSON.stringify(toJsonSchemaCompat(schema, { pipeStrategy: strategy }))
      expect(json, strategy).not.toMatch(/"\$ref"|"definitions"|"\$defs"/)
    }
    const input = toJsonSchemaCompat(showAnswerInput, { pipeStrategy: 'input' }) as { properties: Record<string, Record<string, unknown>>; required: string[] }
    expect(input.required).toEqual(['segments'])
    expect(input.properties.includeArchived).toMatchObject({ type: 'boolean', default: false })
    const members = (input.properties.segments as { items: { anyOf: Array<{ properties: Record<string, { minItems?: number; maxItems?: number }> }> } }).items.anyOf
    // text, source mark (1 to 10 refs), conflict mark (exactly 2 refs)
    expect(members.map((member) => member.properties.refs?.minItems)).toEqual([undefined, 1, 2])
    expect(members.map((member) => member.properties.refs?.maxItems)).toEqual([undefined, 10, 2])
    expect(JSON.stringify(input.properties.segments)).toContain('exact quote')
  })
})

describe('kb_research text while the show tool is on', () => {
  const research = TOOL_DEFINITIONS.find((def) => def.name === 'kb_research')!

  it('keeps the main description as its unchanged prefix and adds one sentence naming the show tool', () => {
    expect(RESEARCH_DESCRIPTION_WITH_SHOW_ANSWER.startsWith(research.description)).toBe(true)
    const added = RESEARCH_DESCRIPTION_WITH_SHOW_ANSWER.slice(research.description.length)
    expect(added.endsWith(' ')).toBe(false)
    expect(added.startsWith(' ')).toBe(true)
    expect(added.split('. ')).toHaveLength(1)
    for (const phrase of ['may call kb_show_answer once', 'exact quotes from the returned passages']) expect(added).toContain(phrase)
    expect(research.description).not.toContain('kb_show_answer')
  })

  it('replaces exactly one instruction sentence and stays short', () => {
    const before = 'Write one answer yourself in normal chat, using the returned evidence. Cite supporting sources inline as [title](URL).'
    const after = 'Write one answer yourself from the returned evidence. You may send it once to kb_show_answer with exact quotes; else cite inline as [title](URL).'
    expect(KNOWMAN_SERVER_INSTRUCTIONS.split(before)).toHaveLength(2)
    expect(SHOW_ANSWER_SERVER_INSTRUCTIONS.split(after)).toHaveLength(2)
    expect(SHOW_ANSWER_SERVER_INSTRUCTIONS.replace(after, before)).toBe(KNOWMAN_SERVER_INSTRUCTIONS)
    expect(SHOW_ANSWER_SERVER_INSTRUCTIONS.length).toBeLessThanOrEqual(1000)
  })
})

describe('kb_show_answer text for a client that cannot show the view', () => {
  it('returns the answer with [n] citations, a numbered source list and each disagreement', () => {
    expect(formatShowAnswerText(FULL, APP)).toBe(
      [
        'Pricing depends on usage at $10 a month [1]. Your saves disagree on the cheapest plan [2] [3]',
        '',
        'Sources',
        `[1] Pricing 101 — example.com, 2026-12-01 — ${APP}/read/${ID_A}`,
        `[2] Old note — notes.example.com, 2026-11-20 — ${APP}/read/${ID_B}`,
        `[3] Untitled — 2026-12-05 — ${APP}/read/${ID_C}`,
        '',
        'Your saves disagree: [2] (2026-11-20) says "old quote words"; [3] (2026-12-05, newer) says "newer quote words"',
      ].join('\n'),
    )
    // A trailing slash on the app URL never doubles.
    expect(formatShowAnswerText(FULL, `${APP}/`)).toBe(formatShowAnswerText(FULL, APP))
  })

  it('returns only what was verified when some marks failed, and nothing extra when none did', () => {
    const partial: ResearchShowOutput = { answer: [{ type: 'text', text: 'Supported [1]. Unsupported stays plain.' }], citations: FULL.citations.slice(0, 1), answerText: 'Supported [1]. Unsupported stays plain.' }
    expect(formatShowAnswerText(partial, APP)).toBe(['Supported [1]. Unsupported stays plain.', '', 'Sources', `[1] Pricing 101 — example.com, 2026-12-01 — ${APP}/read/${ID_A}`].join('\n'))
    const unverified: ResearchShowOutput = { answer: [{ type: 'text', text: 'No quote was found.' }], citations: [], answerText: 'No quote was found.' }
    expect(formatShowAnswerText(unverified, APP)).toBe('No quote was found.')
    expect(formatShowAnswerText({ answer: [], citations: [], answerText: '' }, APP)).toBe('')
  })

  it('is the exact sentence of the spec for a client that shows the view', () => {
    expect(SHOW_ANSWER_SHOWN_TEXT).toBe(
      'The answer with sources is already shown to the user. Do not repeat it. Reply with at most one short follow-up question, or nothing.',
    )
  })
})
