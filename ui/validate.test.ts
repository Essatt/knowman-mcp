import { expect, test } from 'bun:test'
import { StrictResearchViewSchema } from '../../shared/src/contracts/research'
import { ResearchShowOutputSchema } from '../../shared/src/contracts/research-show'
import { parseResearchShow, parseResearchView } from './app/validate'

const base = { view: 'research', v: 1, coverage: 'partial', memories: [{ id: 'm', kind: 'note', text: 'memory', sourceItemIds: ['i'], url: null }], passages: [{ itemId: 'i', title: 'title', url: null, savedAt: '', score: 1, text: '', trust: 'internal' }], citations: [{ n: 1, itemId: 'i', title: 'title', site: null, savedAt: '', thumbUrl: null, quote: 'quote' }], paragraphs: [{ id: 'p', start: 0, end: 1 }], answer: [{ type: 'mark', kind: 'source', text: 'text', citation: 1, paragraphId: 'p' }] }

test('matches the strict research contract across valid views and mutations', () => {
  const valid: unknown[] = Array.from({ length: 32 }, (_, i) => {
    const v = structuredClone(base) as any
    v.coverage = ['none', 'partial', 'strong'][i % 3]
    if (i & 1) v.note = ''
    if (i & 2) v.citations[0].quoteSpan = { start: 0, end: 1, textFingerprint: 'a'.repeat(64) }
    if (i & 4) v.passages[0].quoteFlags = ['sanitized', 'capped']
    if (i & 8) v.answer[0] = { type: 'mark', kind: 'memory', text: 'remembered', memoryId: 'm', paragraphId: 'p' }
    if (i & 16) v.answer[0] = { type: 'mark', kind: 'conflict', text: 'different', paragraphId: 'p', sides: [{ citation: 1, date: '' }, { citation: 1, date: '', newer: true }] }
    return v
  })
  const large = structuredClone(base); large.citations[0]!.n = 9007199254740992; large.answer[0]!.citation = 9007199254740992; valid.push(large)
  const withSymbol = structuredClone(base) as any; withSymbol[Symbol('extra')] = 'ignored'; valid.push(withSymbol)
  const inherited = structuredClone(base) as any; delete inherited.view; Object.setPrototypeOf(inherited, { view: 'research' }); valid.push(inherited)
  const hidden = structuredClone(base); Object.defineProperty(hidden, 'view', { value: 'research', enumerable: false }); valid.push(hidden)
  const mutations: unknown[] = []
  const mutate = (fn: (v: any) => void) => { const v = structuredClone(base); fn(v); mutations.push(v) }
  for (const path of [[], ['citations', 0], ['answer', 0], ['passages', 0], ['memories', 0], ['paragraphs', 0]]) mutate(v => { let x = v; for (const k of path) x = x[k]; x.extra = true })
  mutate(v => { v.toString = 'unexpected' })
  mutate(v => { Object.setPrototypeOf(v, { extra: true }) })
  for (const key of ['view', 'v', 'coverage', 'memories', 'passages']) mutate(v => { delete v[key] })
  for (const key of ['view', 'v', 'coverage', 'memories', 'passages', 'citations', 'paragraphs', 'answer']) for (const bad of [null, 123, false]) mutate(v => { v[key] = bad })
  mutate(v => { v.answer[0].citation = 2 })
  mutate(v => { v.answer[0].paragraphId = 'missing' })
  mutate(v => { v.paragraphs[0].end = 2 })
  mutate(v => { v.answer[0].quoteSpan = { start: 2, end: 2 } })
  mutate(v => { v.answer[0].quoteSpan = { start: 0, end: 1, textFingerprint: 'bad' } })
  mutate(v => { v.answer[0] = { type: 'mark', kind: 'conflict', text: 'x', sides: [{ citation: 1, date: '', extra: true }, { citation: 1, date: '' }] } })
  expect(valid.length).toBeGreaterThanOrEqual(30)
  expect(mutations.length).toBeGreaterThanOrEqual(40)
  for (const input of valid) expect(StrictResearchViewSchema.safeParse(input).success).toBe(true)
  for (const input of mutations) expect(StrictResearchViewSchema.safeParse(input).success).toBe(false)
  for (const input of [...valid, ...mutations]) {
    const expected = StrictResearchViewSchema.safeParse(input)
    const actual = parseResearchView(input)
    expect(actual !== null).toBe(expected.success)
    if (expected.success) expect(actual).toEqual(expected.data)
  }
})

test('a sparse list never passes validation', () => {
  // uikit-sol finding: Array.every skips holes, so a hole reached the renderer, which threw after drawing the text before it.
  const withHole = (list: unknown[]) => [list[0], , list[0]]
  for (const key of ['answer', 'citations', 'memories', 'passages', 'paragraphs']) {
    const v = structuredClone(base) as any
    v[key] = withHole(v[key])
    expect(parseResearchView(v)).toBeNull()
  }
  const nested = structuredClone(base) as any
  nested.memories[0].sourceItemIds = ['i', , 'i']
  nested.answer[0] = { type: 'mark', kind: 'conflict', text: 'x', paragraphId: 'p', sides: [{ citation: 1, date: '' }, , { citation: 1, date: '' }] }
  expect(parseResearchView(nested)).toBeNull()
  const leading = structuredClone(base) as any
  leading.citations = []
  leading.answer = [, { type: 'text', text: 'the text before a later hole stays on screen when the renderer throws' }]
  expect(parseResearchView(leading)).toBeNull()
  const show = structuredClone(showBase()) as any
  show.answer = [show.answer[0], , show.answer[0]]
  expect(parseResearchShow(show)).toBeNull()
  show.answer = structuredClone(showBase()).answer
  show.citations = [show.citations[0], , show.citations[0]]
  expect(parseResearchShow(show)).toBeNull()
})

const showBase = () => {
  const citation = (n: number) => ({ n, itemId: `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`, title: `Title ${n}`, site: `site${n}.test`, savedAt: `2026-10-2${n}T10:00:00.000Z`, thumbUrl: null, quote: `quote ${n}`, quoteSpan: { start: 3 * n, end: 9 + 3 * n }, quoteSource: 'items.content' })
  const side = (n: number) => ({ citation: n, date: `2026-10-2${n}`, quote: `quote ${n}`, quoteSpan: { start: 3 * n, end: 9 + 3 * n }, quoteSource: 'items.content' })
  return {
    answer: [
      { type: 'text', text: 'Answer ' },
      { type: 'mark', kind: 'source', quoteFound: true, text: 'priced per seat', citation: 1, citations: [1, 2], quoteSpan: { start: 3, end: 12 }, quoteSource: 'items.content' },
      { type: 'mark', kind: 'single', quoteFound: true, text: 'scored 55', citation: 1, citations: [1], quoteSpan: { start: 3, end: 12 }, quoteSource: 'items.notes' },
      { type: 'mark', kind: 'conflict', quoteFound: true, text: 'disagree', sides: [side(1), { ...side(2), newer: true }] },
    ],
    citations: [citation(1), citation(2)],
    answerText: 'Answer priced per seat [1] [2] scored 55 [1] disagree [1] [2]',
  }
}

test('matches the show answer contract across valid results and mutations', () => {
  const valid: unknown[] = Array.from({ length: 128 }, (_, i) => {
    const v = structuredClone(showBase()) as any
    if (i & 1) delete v.answer[3].sides[1].newer
    if (i & 2) { v.citations[1].thumbUrl = 'https://img.test/thumb.png'; v.citations[1].site = null; v.citations[1].title = '' }
    if (i & 4) { v.answer = []; v.citations = []; v.answerText = ''; return v }
    if (i & 8) { v.answer[3].sides = [{ ...v.answer[3].sides[0], newer: true }, v.answer[3].sides[1]]; delete v.answer[3].sides[1].newer }
    if (i & 16) v.answer.push(...Array.from({ length: 96 }, () => ({ type: 'text', text: '' })))
    if (i & 32) v.answer[3].sides[0].newer = undefined
    if (i & 64) v.citations[0].thumbUrl = 'data:image/png;base64,AAAA'
    if (i & 128) { v.citations[0].itemId = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'; v.citations[0].savedAt = '' }
    return v
  })
  for (const n of [1, 9007199254740992]) {
    const v = structuredClone(showBase()) as any
    v.citations[0].n = n
    v.answer[1].citation = n; v.answer[1].citations = [n, 2]
    v.answer[2].citation = n; v.answer[2].citations = [n]
    v.answer[3].sides[0].citation = n
    valid.push(v)
  }
  const withSymbol = structuredClone(showBase()) as any; withSymbol[Symbol('extra')] = 'ignored'; withSymbol.answer[1][Symbol('extra')] = 1; valid.push(withSymbol)
  const inherited = structuredClone(showBase()) as any; delete inherited.answerText; Object.setPrototypeOf(inherited, { answerText: 'inherited' }); delete inherited.answer[0].text; Object.setPrototypeOf(inherited.answer[0], { text: 'inherited' }); valid.push(inherited)
  const hidden = structuredClone(showBase()) as any; Object.defineProperty(hidden, 'citations', { value: hidden.citations, enumerable: false }); Object.defineProperty(hidden.answer[3].sides[1], 'newer', { value: true, enumerable: false }); valid.push(hidden)
  const mutations: unknown[] = []
  const mutate = (fn: (v: any) => void) => { const v = structuredClone(showBase()) as any; fn(v); mutations.push(v) }
  const at = (v: any, path: (string | number)[]) => { let x = v; for (const k of path) x = x[k]; return x }
  for (const path of [[], ['answer', 1], ['answer', 1, 'quoteSpan'], ['answer', 0], ['answer', 3], ['answer', 3, 'sides', 0], ['answer', 3, 'sides', 0, 'quoteSpan'], ['citations', 0], ['citations', 0, 'quoteSpan']]) mutate(v => { at(v, path).extra = true })
  for (const path of [['answer', 3, 'sides', 1], ['citations', 1]]) mutate(v => { at(v, path).toString = 'unexpected' })
  mutate(v => { Object.setPrototypeOf(v, { extra: true }) })
  mutate(v => { Object.setPrototypeOf(v.answer[1], { extra: true }) })
  for (const path of [['answer'], ['citations'], ['answerText'], ['answer', 1, 'type'], ['answer', 1, 'kind'], ['answer', 1, 'text'], ['answer', 1, 'quoteFound'], ['answer', 1, 'citation'], ['answer', 1, 'citations'], ['answer', 1, 'quoteSource'], ['answer', 0, 'type'], ['answer', 0, 'text'], ['answer', 3, 'sides'], ['answer', 3, 'sides', 0, 'citation'], ['answer', 3, 'sides', 0, 'date'], ['answer', 3, 'sides', 0, 'quote'], ['answer', 3, 'sides', 0, 'quoteSource'], ...['n', 'itemId', 'title', 'site', 'savedAt', 'thumbUrl', 'quote', 'quoteSpan', 'quoteSource'].map(key => ['citations', 0, key])]) mutate(v => { delete at(v, path.slice(0, -1))[path.at(-1)!] })
  for (const key of ['answer', 'citations', 'answerText']) for (const bad of [null, 123, false, {}]) mutate(v => { v[key] = bad })
  for (const key of ['answer', 'citations']) mutate(v => { v[key] = 'x' })
  for (const bad of [null, 123, 'text', false, []]) mutate(v => { v.answer[1] = bad })
  for (const bad of [null, 1, 'x', {}]) mutate(v => { v.answer[3].sides = bad })
  mutate(v => { v.answer[3].sides = [v.answer[3].sides[0]] })
  mutate(v => { v.answer[3].sides = [...v.answer[3].sides, v.answer[3].sides[0]] })
  for (const [key, values] of Object.entries({ type: ['text', 'mark ', ''], kind: ['memory', 'conflict', 'SOURCE'], quoteFound: [false, 'true', 1], text: [1, null], citation: [0, -1, 1.5, '1', null], citations: [[], [0], [1, '2'], 1], quoteSource: ['items.title', '', null] })) for (const bad of values) mutate(v => { v.answer[1][key] = bad })
  for (const bad of [{ start: -1, end: 3 }, { start: 0, end: 0 }, { start: 0.5, end: 3 }, { start: 0 }, { start: 0, end: 3, textFingerprint: 'a'.repeat(64) }, { start: 0, end: 3, extra: 1 }, null, [0, 3]]) mutate(v => { v.answer[1].quoteSpan = bad })
  for (const bad of [{ type: 'text', text: 'x', paragraphId: 'p' }, { type: 'mark', kind: 'source', text: 'x' }, { type: 'mark', kind: 'source', quoteFound: true, text: 'x', citation: 1, citations: [1], quoteSpan: { start: 0, end: 1 }, quoteSource: 'items.content', sides: [] }]) mutate(v => { v.answer[0] = bad })
  for (const [key, values] of Object.entries({ newer: [false, 'yes', 1], date: [1, null], citation: [1.5] })) for (const bad of values) mutate(v => { v.answer[3].sides[1][key] = bad })
  for (const [key, values] of Object.entries({ n: [0, -1, 1.5, '1'], itemId: ['nope', '01900000-0000-7000-8000-00000000000', 'g1900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000001 ', 1, null], title: [null, 1], site: [5, {}], savedAt: [null], thumbUrl: ['not a url', 5, {}], quote: [null], quoteSource: ['items.title', null] })) for (const bad of values) mutate(v => { v.citations[0][key] = bad })
  for (const bad of [null, 1, 'x']) mutate(v => { v.citations[0] = bad })
  mutate(v => { v.answer.push(...Array.from({ length: 97 }, () => ({ type: 'text', text: '' }))) })
  expect(valid.length).toBeGreaterThanOrEqual(130)
  expect(mutations.length).toBeGreaterThanOrEqual(128)
  for (const input of valid) expect(ResearchShowOutputSchema.safeParse(input).success).toBe(true)
  for (const input of mutations) expect(ResearchShowOutputSchema.safeParse(input).success).toBe(false)
  for (const input of [...valid, ...mutations]) {
    const expected = ResearchShowOutputSchema.safeParse(input)
    const actual = parseResearchShow(input)
    expect(actual !== null).toBe(expected.success)
    if (expected.success) expect(actual).toEqual(expected.data)
  }
})

test('a show answer whose marks cite a missing source renders nothing', () => {
  // The show contract has no referential rule, unlike the research contract. The view adds one: no phrase is marked without its source.
  const add = (fn: (v: any) => void) => {
    const v = structuredClone(showBase()) as any
    fn(v)
    expect(ResearchShowOutputSchema.safeParse(v).success).toBe(true)
    expect(parseResearchShow(v)).toBeNull()
  }
  add(v => { v.answer[1].citation = 3 })
  add(v => { v.answer[1].citations = [1, 2, 3] })
  add(v => { v.answer[1].citations = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] })
  add(v => { v.answer[2].citation = 3; v.answer[2].citations = [3] })
  add(v => { v.answer[3].sides[1].citation = 3 })
  add(v => { v.citations = [] })
  add(v => { v.citations[0].n = 7 })
})
