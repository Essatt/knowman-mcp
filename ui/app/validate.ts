import type { ResearchShowOutput } from '../../../shared/src/contracts/research-show'
import type { ResearchView } from '../../../shared/src/contracts/research'

type Check = (value: any) => boolean
export const str: Check = v => typeof v === 'string'
export const nonempty: Check = v => str(v) && v.length > 0
export const integer: Check = v => typeof v === 'number' && Number.isInteger(v) && v >= 0
export const positive: Check = v => integer(v) && v > 0
export const bool: Check = v => typeof v === 'boolean'
const number: Check = v => typeof v === 'number' && !Number.isNaN(v)
export const one = (...values: unknown[]): Check => v => values.includes(v)
const nullable = (check: Check): Check => v => v === null || check(v)
// Every index is checked. Array.every and Array.some skip holes, so a sparse list passed and the renderer threw mid-draw.
export const array = (check: Check): Check => v => {
  if (!Array.isArray(v)) return false
  for (let i = 0; i < v.length; i++) if (!Object.prototype.hasOwnProperty.call(v, i) || !check(v[i])) return false
  return true
}
const shapes = new WeakMap<object, string[]>()
export const object = (required: Record<string, Check>, optional: Record<string, Check> = {}): Check => v => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  for (const k in v) if (!Object.prototype.hasOwnProperty.call(required, k) && !Object.prototype.hasOwnProperty.call(optional, k)) return false
  const valid = Object.entries(required).every(([k, check]) => check(v[k])) &&
    Object.entries(optional).every(([k, check]) => v[k] === undefined || check(v[k]))
  if (valid) shapes.set(v, [...Object.keys(required), ...Object.keys(optional)].filter(k => k in v))
  return valid
}
export const span = (fingerprint = true): Check => {
  const shape = object({ start: integer, end: integer }, fingerprint ? { textFingerprint: v => str(v) && /^[0-9a-f]{64}$/.test(v) } : {})
  return v => shape(v) && v.end > v.start
}
const quoteSpan = span()
const paragraphShape = object({ id: nonempty }, { start: integer, end: integer })
const paragraph: Check = v => paragraphShape(v) && ((v.start === undefined && v.end === undefined) || (v.start !== undefined && v.end !== undefined && v.start <= v.end))
const url: Check = v => { if (!str(v)) return false; try { new URL(v); return true } catch { return false } }
const citation = object({ n: positive, itemId: str, title: str, site: nullable(str), savedAt: str, thumbUrl: nullable(url), quote: nonempty }, { quoteSpan })
const memory = object({ id: str, kind: str, text: str, sourceItemIds: array(str), url: nullable(str) })
const passage = object({ itemId: str, title: str, url: nullable(str), savedAt: str, score: number, text: str, trust: one('internal', 'external') }, {
  quoteSource: one('items.content'), quoteOffsetUnit: one('utf16'), quoteFlags: array(one('sanitized', 'capped')), quoteReason: nullable(one('no-stored-text', 'capped', 'no-verbatim-sentence', 'not-in-stored-text', 'ambiguous', 'verification-failed')), quote: nullable(str), quoteSpan: nullable(quoteSpan), passageSpan: nullable(span(false)),
})
const side = object({ citation: positive, date: str }, { newer: bool, quote: nonempty, quoteSpan })
const presentation = { paragraphId: nonempty, renderState: one('open', 'closed'), accessibleLabel: nonempty, marginTick: object({ order: integer }) }
const text = object({ type: one('text'), text: str }, { paragraphId: nonempty })
const source = (kind: string) => object({ type: one('mark'), kind: one(kind), text: str, citation: positive }, { quoteSpan, ...presentation })
const memoryMark = object({ type: one('mark'), kind: one('memory'), text: str, memoryId: str }, presentation)
const conflict = object({ type: one('mark'), kind: one('conflict'), text: str, sides: v => array(side)(v) && v.length >= 2 }, presentation)
const segment: Check = v => text(v) || source('source')(v) || source('single')(v) || memoryMark(v) || conflict(v)
const viewShape = object({ view: one('research'), v: one(1), coverage: one('strong', 'partial', 'none'), memories: array(memory), passages: array(passage) }, { note: str, answer: array(segment), citations: array(citation), answerText: str, paragraphs: array(paragraph) })
const copy = (value: any): any => {
  if (Array.isArray(value)) return value.map(copy)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries((shapes.get(value) ?? Object.keys(value)).map(key => [key, copy(value[key])]))
}

export function parseResearchView(value: unknown): ResearchView | null {
  try {
    if (!viewShape(value)) return null
    const view = value as ResearchView
    const ids = new Set(view.paragraphs?.map(p => p.id) ?? [])
    const citations = new Set(view.citations?.map(c => c.n) ?? [])
    if (view.paragraphs?.some(p => p.end !== undefined && p.end > (view.answer?.length ?? 0))) return null
    if (view.answer?.some(s => (s.paragraphId !== undefined && !ids.has(s.paragraphId)) || (s.type === 'mark' && s.kind !== 'memory' && (s.kind === 'conflict' ? s.sides.some(side => !citations.has(side.citation)) : !citations.has(s.citation))))) return null
    return copy(value) as ResearchView
  } catch { return null }
}

// The show answer (ResearchShowOutputSchema): the host model's answer with the quotes KnowMan found in the user's saves.
const uuid: Check = v => str(v) && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
const showSpan = object({ start: integer, end: positive })
const quoteSource = one('items.content', 'items.notes')
const showCitation = object({ n: positive, itemId: uuid, title: str, site: nullable(str), savedAt: str, thumbUrl: nullable(url), quote: str, quoteSpan: showSpan, quoteSource })
const showSide = object({ citation: positive, date: str, quote: str, quoteSpan: showSpan, quoteSource }, { newer: one(true) })
const showMark = { type: one('mark'), quoteFound: one(true), text: str }
const cited: Record<string, Check> = { citation: positive, citations: v => array(positive)(v) && v.length >= 1, quoteSpan: showSpan, quoteSource }
const showText = object({ type: one('text'), text: str })
const showSegment: Check = v => showText(v) || object({ ...showMark, kind: one('source'), ...cited })(v) || object({ ...showMark, kind: one('single'), ...cited })(v) || object({ ...showMark, kind: one('conflict'), sides: v => array(showSide)(v) && v.length === 2 })(v)
const showShape = object({ answer: v => array(showSegment)(v) && v.length <= 100, citations: array(showCitation), answerText: str })

export function parseResearchShow(value: unknown): ResearchShowOutput | null {
  try {
    if (!showShape(value)) return null
    const result = value as ResearchShowOutput
    const known = new Set(result.citations.map(c => c.n))
    // No phrase is marked without its source. The contract has no rule for this; a mark that names a missing citation hides the whole answer.
    if (result.answer.some(s => s.type === 'mark' && (s.kind === 'conflict' ? s.sides.some(side => !known.has(side.citation)) : ![s.citation, ...s.citations].every(n => known.has(n))))) return null
    return copy(value) as ResearchShowOutput
  } catch { return null }
}
