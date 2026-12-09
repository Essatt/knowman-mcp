import { expect, test } from 'bun:test'
import { route } from './app/router'

test('routes only supported, valid views', () => {
  expect(route({ view: 'research', v: 1, coverage: 'none', memories: [], passages: [] }).kind).toBe('view')
  for (const value of [null, {}, { view: 'unknown', v: 1 }, { view: 'research', v: 2 }, { view: 'research', v: 1 }]) expect(route(value)).toEqual({ kind: 'empty' })
})

const show = () => ({
  answer: [
    { type: 'text', text: 'Answer ' },
    { type: 'mark', kind: 'source', quoteFound: true, text: 'priced per seat', citation: 1, citations: [1, 2], quoteSpan: { start: 3, end: 12 }, quoteSource: 'items.content' },
    { type: 'mark', kind: 'single', quoteFound: true, text: 'scored 55', citation: 1, citations: [1], quoteSpan: { start: 3, end: 12 }, quoteSource: 'items.notes' },
    { type: 'mark', kind: 'conflict', quoteFound: true, text: 'disagree', sides: [
      { citation: 1, date: '2026-10-21', quote: 'quote 1', quoteSpan: { start: 3, end: 12 }, quoteSource: 'items.content' },
      { citation: 2, date: '2026-10-22', newer: true, quote: 'quote 2', quoteSpan: { start: 6, end: 15 }, quoteSource: 'items.content' },
    ] },
  ],
  citations: [1, 2].map(n => ({ n, itemId: `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`, title: `Title ${n}`, site: `site${n}.test`, savedAt: `2026-10-2${n}T10:00:00.000Z`, thumbUrl: null, quote: `quote ${n}`, quoteSpan: { start: 3 * n, end: 9 + 3 * n }, quoteSource: 'items.content' })),
  answerText: 'Answer priced per seat [1] [2] scored 55 [1] disagree [1] [2]',
})

test('routes a show answer to the research view when it carries no view key', () => {
  const result = show()
  const drawn: unknown = { kind: 'view', name: 'research', data: result }
  const bare: unknown = { kind: 'view', name: 'research', data: { answer: [], citations: [], answerText: '' } }
  expect(route(result)).toEqual(drawn as never)
  expect(route({ ...result, answer: [], citations: [], answerText: '' })).toEqual(bare as never)
  expect(route({ ...result, view: 'research', v: 1 })).toEqual({ kind: 'empty' })
})

test('a show answer that fails validation renders nothing', () => {
  const result = show()
  const bad: unknown[] = [null, undefined, 'text', 7, [], {}, { answer: [], citations: [] }, { answer: [], citations: [], answerText: '', extra: 1 }]
  const vary = (fn: (v: any) => void) => { const v = structuredClone(result) as any; fn(v); bad.push(v) }
  for (const key of ['answer', 'citations']) for (const wrong of [null, 1, false, 'x', {}]) vary(v => { v[key] = wrong })
  for (const wrong of [null, 1, false, {}]) vary(v => { v.answerText = wrong })
  vary(v => { v.answer[1].quoteFound = false })
  vary(v => { v.answer[1].citation = 3 })
  vary(v => { v.answer[3].sides[1].citation = 3 })
  vary(v => { v.citations[0].itemId = 'not-an-id' })
  vary(v => { v.citations[0].thumbUrl = 'not a url' })
  vary(v => { v.answer[0].paragraphId = 'p' })
  vary(v => { v.answer = [, { type: 'text', text: 'text before the hole' }] })
  vary(v => { v.citations = [v.citations[0], , v.citations[0]] })
  for (const value of bad) expect(route(value)).toEqual({ kind: 'empty' })
})
