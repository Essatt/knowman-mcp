import { describe, expect, test } from 'bun:test'
import { TOOL_DEFINITIONS } from '../tools'
import { structuredContentFor } from '../structured-content'
import { VIEWS, viewOf } from '../views'

const SAMPLES: Record<string, unknown> = {
  kb_research: { answer: 'x', extra: 1 },
  kb_search: { items: [{ id: 'r1' }], page: { returned: 1, hasMore: false, nextCursor: null } },
  kb_taxonomy: { tags: [], total: 0, totalIsLowerBound: false, truncated: [] },
  kb_get_items: { items: [], missing: [] },
  kb_highlights: { highlights: [], page: { returned: 0, hasMore: false, nextCursor: null } },
  kb_ask: { answer: 'a', citations: [{ n: 1 }], otherCitations: [{ n: 2 }] },
  kb_get_item: { id: 'item_1' },
  kb_save: { id: 'item_1' },
  kb_recent: [{ id: 'r2' }],
  kb_memories: [{ id: 'm1' }],
}

const EXPECTED: Record<string, unknown> = {
  kb_research: SAMPLES.kb_research,
  // Tools with an outputSchema pass their mapped result through unchanged (stage S1).
  kb_search: SAMPLES.kb_search,
  kb_taxonomy: SAMPLES.kb_taxonomy,
  kb_get_items: SAMPLES.kb_get_items,
  kb_highlights: SAMPLES.kb_highlights,
  kb_ask: {
    view: 'ask',
    answer: 'a',
    citations: [{ n: 1 }],
    otherCitations: [{ n: 2 }],
  },
  // The item as it is: kb_get_item gained structuredContent with its output schema.
  kb_get_item: SAMPLES.kb_get_item,
  kb_save: { view: 'save', item: SAMPLES.kb_save },
  kb_recent: { view: 'recent', results: SAMPLES.kb_recent },
  kb_memories: { view: 'memories', memories: SAMPLES.kb_memories },
}

describe('structuredContent contract', () => {
  test('every tool in TOOL_DEFINITIONS has a decided sample and expected output', () => {
    const names = TOOL_DEFINITIONS.map(t => t.name).sort()
    expect(Object.keys(EXPECTED).sort()).toEqual(names)
    expect(Object.keys(SAMPLES).sort()).toEqual(names)
  })

  test('structuredContentFor matches the expected output for every tool', () => {
    for (const tool of TOOL_DEFINITIONS) {
      const actual = structuredContentFor(tool.name, SAMPLES[tool.name])
      if (tool.name === 'kb_research') {
        expect<unknown>(actual).toBe(SAMPLES.kb_research)
      } else {
        expect<unknown>(actual).toEqual(EXPECTED[tool.name])
      }
    }
  })

  test('legacy result serialization stays byte-identical for every result kind', () => {
    const snapshots: Record<string, string | undefined> = {
      kb_research: '{"answer":"x","extra":1}',
      kb_search: '{"items":[{"id":"r1"}],"page":{"returned":1,"hasMore":false,"nextCursor":null}}',
      kb_taxonomy: '{"tags":[],"total":0,"totalIsLowerBound":false,"truncated":[]}',
      kb_get_items: '{"items":[],"missing":[]}',
      kb_highlights: '{"highlights":[],"page":{"returned":0,"hasMore":false,"nextCursor":null}}',
      kb_ask: '{"view":"ask","answer":"a","citations":[{"n":1}],"otherCitations":[{"n":2}]}',
      kb_get_item: '{"id":"item_1"}',
      kb_save: '{"view":"save","item":{"id":"item_1"}}',
      kb_recent: '{"view":"recent","results":[{"id":"r2"}]}',
      kb_memories: '{"view":"memories","memories":[{"id":"m1"}]}',
    }
    for (const tool of TOOL_DEFINITIONS) {
      expect<string | undefined>(JSON.stringify(structuredContentFor(tool.name, SAMPLES[tool.name]))).toBe(snapshots[tool.name])
    }
  })

  test('kb_ask defaults otherCitations to [] when missing or not an array', () => {
    const askBase = { answer: 'a', citations: [{ n: 1 }] }
    expect(structuredContentFor('kb_ask', askBase)).toEqual({
      view: 'ask',
      answer: 'a',
      citations: [{ n: 1 }],
      otherCitations: [],
    })
    expect(structuredContentFor('kb_ask', { ...askBase, otherCitations: 'nope' })).toEqual({
      view: 'ask',
      answer: 'a',
      citations: [{ n: 1 }],
      otherCitations: [],
    })
  })

  test('kb_research adds and removes no keys', () => {
    const input = { answer: 'x', extra: 1 }
    const keysBefore = Object.keys(input)
    const output = structuredContentFor('kb_research', input)
    expect(output).toBe(input)
    expect(Object.keys(output as Record<string, unknown>)).toEqual(keysBefore)
    expect(Object.keys(input)).toEqual(keysBefore)
  })

  test('each view tool emits a known view and VIEWS lists exactly those five in order', () => {
    const viewTools: Array<[string, string]> = [
      ['kb_recent', 'recent'],
      ['kb_ask', 'ask'],
      ['kb_save', 'save'],
      ['kb_memories', 'memories'],
    ]
    for (const [toolName, view] of viewTools) {
      expect<unknown>(viewOf(structuredContentFor(toolName, SAMPLES[toolName]))).toBe(view)
    }
    expect(VIEWS).toEqual(['search', 'recent', 'ask', 'save', 'memories'])
  })

  test('viewOf accepts only known views on non-array objects', () => {
    const { proxy, revoke } = Proxy.revocable({ view: 'recent' }, {})
    revoke()
    const bad: unknown[] = [
      null,
      undefined,
      [],
      'recent',
      42,
      {},
      { view: 'bogus' },
      { view: 42 },
      { view: 'toString' },
      { view: '__proto__' },
      { get view() { throw new Error('boom') } },
      proxy,
    ]
    for (const input of bad) {
      expect(viewOf(input)).toBeUndefined()
    }
    expect(viewOf({ view: 'recent', results: [] })).toBe('recent')
  })
})
