// Input shapes for every view except research. Mirrors ui/CONTRACTS.md.
import { str, nonempty, integer, positive, bool, one, array, object, span } from './validate'

type Base<V> = { view: V; v: 1 }
type Meta = { site?: string; date?: string }
export type Range = { start: number; end: number }
export type FirstRunView = Base<'first-run'>
export type ReaderView = Base<'reader'> & Meta & { itemId: string; title: string; text: string; url?: string; highlights: Range[]; focus?: Range; truncated?: boolean; offset?: number }
export type HighlightsView = Base<'highlights'> & { items: (Meta & { id: string; text: string; itemId: string; title: string })[] }
export type HighlightDoneView = Base<'highlight-done'> & { text: string; title: string; itemId: string }
export type SaveView = Base<'save'> & { state: 'reading' | 'saved' | 'already' | 'failed'; item: { id: string; title: string; location?: string }; since?: string; highlights?: number }
export type KeepOfferView = Base<'keep-offer'> & { title: string; text: string; remember?: string }
export type RememberOfferView = Base<'remember-offer'> & { text: string }
export type MemoriesView = Base<'memories'> & { memories: { id: string; text: string; date?: string; confirmUrl: string }[] }
export type InboxView = Base<'inbox'> & { items: (Meta & { itemId: string; title: string; why?: string })[] }
export type TidyView = Base<'tidy'> & { suggestions: { id: string; kind: 'folder' | 'tag'; targetId: string; target: string; items: { itemId: string; title: string }[] }[] }
export type DigestSegment = { type: 'text'; text: string } | (Meta & { type: 'item'; text: string; itemId: string; title: string })
export type DigestView = Base<'digest'> & { segments: DigestSegment[] }
export type RuleView = Base<'rule'> & { sources: { host: string; recent: number }[]; folders: { id: string; name: string }[]; confirmUrl: string }
export type FeedsView = Base<'feeds'> & { sources: { id: string; title: string; kind: 'feed' | 'newsletter'; on: boolean; failed?: string; confirmUrl: string }[] }
export type ExportFormat = 'markdown' | 'epub' | 'obsidian'
export type ExportView = Base<'export'> & { count: number; topic?: string; formats: ExportFormat[]; confirmUrl: string }

type Check = (value: any) => boolean
const parsed = (test: (u: URL) => boolean): Check => v => { if (!str(v)) return false; try { return test(new URL(v)) } catch { return false } }
const link = parsed(u => u.protocol === 'https:' || u.protocol === 'http:')
const confirmUrl = parsed(u => u.protocol === 'https:' && u.host === 'app.knowman.io' && !u.username && !u.password)
const some = (check: Check): Check => v => array(check)(v) && v.length > 0
const meta = { site: str, date: str }
const view = (name: string, required: Record<string, Check> = {}, optional: Record<string, Check> = {}): Check => object({ view: one(name), v: one(1), ...required }, optional)
const range = span(false)
const reader = view('reader', { itemId: nonempty, title: str, text: nonempty, highlights: array(range) }, { ...meta, url: link, focus: range, truncated: bool, offset: integer })
const saveItem: Check = v => !!v && typeof v === 'object' && nonempty(v.id) && str(v.title) && (v.location === undefined || str(v.location))
const tidy = object({ id: nonempty, kind: one('folder', 'tag'), targetId: nonempty, target: nonempty, items: some(object({ itemId: nonempty, title: str })) })
const text = object({ type: one('text'), text: str })
const mention = object({ type: one('item'), text: nonempty, itemId: nonempty, title: str }, meta)

export const checks = {
  'first-run': view('first-run'),
  reader: v => reader(v) && [...v.highlights, ...(v.focus ? [v.focus] : [])].every((r: Range) => r.end <= v.text.length),
  highlights: view('highlights', { items: some(object({ id: nonempty, text: nonempty, itemId: nonempty, title: str }, meta)) }),
  'highlight-done': view('highlight-done', { text: nonempty, title: str, itemId: nonempty }),
  save: view('save', { state: one('reading', 'saved', 'already', 'failed'), item: saveItem }, { since: nonempty, highlights: integer }),
  'keep-offer': view('keep-offer', { title: nonempty, text: nonempty }, { remember: nonempty }),
  'remember-offer': view('remember-offer', { text: nonempty }),
  memories: view('memories', { memories: some(object({ id: nonempty, text: nonempty, confirmUrl }, { date: str })) }),
  inbox: view('inbox', { items: some(object({ itemId: nonempty, title: str }, { ...meta, why: nonempty })) }),
  tidy: view('tidy', { suggestions: some(tidy) }),
  digest: view('digest', { segments: some(v => text(v) || mention(v)) }),
  rule: view('rule', { sources: some(object({ host: nonempty, recent: integer })), folders: some(object({ id: nonempty, name: nonempty })), confirmUrl }),
  feeds: view('feeds', { sources: some(object({ id: nonempty, title: nonempty, kind: one('feed', 'newsletter'), on: bool, confirmUrl }, { failed: nonempty })) }),
  export: view('export', { count: positive, formats: some(one('markdown', 'epub', 'obsidian')), confirmUrl }, { topic: nonempty }),
} satisfies Record<string, Check>
