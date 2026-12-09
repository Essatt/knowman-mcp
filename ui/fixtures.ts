// One payload per view (and per save state), shared by the unit and screenshot checks.
const confirm = (path: string) => `https://app.knowman.io${path}`
const text = 'Agents bill per call.\n\nSmall calls add up quickly, so batch them before you ship.'

export const fixtures = {
  'first-run': { view: 'first-run', v: 1 },
  reader: { view: 'reader', v: 1, itemId: 'i1', title: 'The cost of agents', site: 'example.com', date: '12 Oct', url: 'https://example.com/a', text, highlights: [{ start: 0, end: 21 }], focus: { start: 23, end: 48 } },
  highlights: { view: 'highlights', v: 1, items: [{ id: 'h1', text: 'Small calls add up quickly', itemId: 'i1', title: 'The cost of agents', site: 'example.com', date: '12 Oct' }, { id: 'h2', text: 'Price the outcome, not the seat', itemId: 'i2', title: 'Pricing agents' }] },
  'highlight-done': { view: 'highlight-done', v: 1, text: 'Small calls add up quickly', title: 'The cost of agents', itemId: 'i1' },
  'save-reading': { view: 'save', v: 1, state: 'reading', item: { id: 'i1', title: 'example.com/agents' } },
  'save-saved': { view: 'save', v: 1, state: 'saved', item: { id: 'i1', title: 'The cost of agents', location: 'inbox', status: 'ready' } },
  'save-already': { view: 'save', v: 1, state: 'already', since: 'March', highlights: 3, item: { id: 'i1', title: 'The cost of agents' } },
  'save-failed': { view: 'save', v: 1, state: 'failed', item: { id: 'i1', title: 'example.com/agents' } },
  'keep-offer': { view: 'keep-offer', v: 1, title: 'Agent pricing', text: 'Price the outcome.', remember: 'per-resolution pricing' },
  'remember-offer': { view: 'remember-offer', v: 1, text: 'you chose per-resolution pricing' },
  memories: { view: 'memories', v: 1, memories: [{ id: 'm1', text: 'You chose per-resolution pricing', date: '12 Oct', confirmUrl: confirm('/memories/m1') }, { id: 'm2', text: 'Ship the API before the clients', confirmUrl: confirm('/memories/m2') }] },
  inbox: { view: 'inbox', v: 1, items: [{ itemId: 'i1', title: 'The cost of agents', site: 'example.com', date: '12 Oct', why: 'It adds to your 3 saves on pricing.' }, { itemId: 'i2', title: 'Pricing agents' }] },
  tidy: { view: 'tidy', v: 1, suggestions: [{ id: 's1', kind: 'folder', targetId: 'f1', target: 'Research › Agents', items: [{ itemId: 'i1', title: 'The cost of agents' }] }, { id: 's2', kind: 'tag', targetId: 't1', target: 'pricing', items: [{ itemId: 'i2', title: 'Pricing agents' }] }] },
  digest: { view: 'digest', v: 1, segments: [{ type: 'text', text: 'This week you saved 6 things, mostly about agents. Start with ' }, { type: 'item', text: 'what agent calls really cost', itemId: 'i1', title: 'The cost of agents', site: 'example.com' }, { type: 'text', text: '.' }] },
  rule: { view: 'rule', v: 1, sources: [{ host: 'github.blog', recent: 3 }, { host: 'example.com', recent: 1 }], folders: [{ id: 'f1', name: 'Engineering' }, { id: 'f2', name: 'Reading list' }], confirmUrl: confirm('/settings') },
  feeds: { view: 'feeds', v: 1, sources: [{ id: 'a', title: 'Stratechery', kind: 'feed', on: true, failed: 'yesterday', confirmUrl: confirm('/feeds') }, { id: 'b', title: 'Lenny’s Newsletter', kind: 'newsletter', on: false, confirmUrl: confirm('/newsletters') }] },
  export: { view: 'export', v: 1, count: 12, topic: 'agents', formats: ['markdown', 'epub', 'obsidian'], confirmUrl: confirm('/settings') },
}
