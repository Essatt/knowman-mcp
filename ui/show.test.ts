import { describe, expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { renderResearch } from './app/render'
import { render } from './app/views/research'
import { TODAY } from './today-markup.fixture'

function withDom(theme: 'light' | 'dark', run: (root: HTMLElement, win: JSDOM['window']) => void) {
  const dom = new JSDOM('<main></main>')
  const previous = { document: globalThis.document, HTMLButtonElement: globalThis.HTMLButtonElement }
  globalThis.document = dom.window.document as unknown as Document
  ;(globalThis as { HTMLButtonElement?: unknown }).HTMLButtonElement = dom.window.HTMLButtonElement
  try {
    dom.window.document.documentElement.dataset.theme = theme
    run(dom.window.document.querySelector('main')!, dom.window)
  } finally {
    globalThis.document = previous.document
    ;(globalThis as { HTMLButtonElement?: unknown }).HTMLButtonElement = previous.HTMLButtonElement
    dom.window.close()
  }
}

const citation = (n: number, extra: Record<string, unknown> = {}) => ({ n, itemId: `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`, title: `Title ${n}`, site: `site${n}.test`, savedAt: `2026-10-2${n}T10:00:00.000Z`, thumbUrl: null, quote: `exact quote ${n}`, quoteSpan: { start: 3 * n, end: 9 + 3 * n }, quoteSource: 'items.content', ...extra })
const show = (extra: { citations?: ReturnType<typeof citation>[]; answer?: unknown[] } = {}) => ({
  answer: [
    { type: 'text', text: 'Going by your newest save, Terra is cheaper, but ' },
    { type: 'mark', kind: 'source', quoteFound: true, text: 'small calls add up fast', citation: 1, citations: [1, 2], quoteSpan: { start: 3, end: 12 }, quoteSource: 'items.content' },
    { type: 'text', text: '.\n\nYour saves disagree on ' },
    { type: 'mark', kind: 'conflict', quoteFound: true, text: 'which plan is cheapest', sides: [
      { citation: 1, date: '2026-10-21', quote: 'older side words', quoteSpan: { start: 3, end: 12 }, quoteSource: 'items.content' },
      { citation: 2, date: '2026-10-22T19:30:00.000Z', newer: true, quote: 'newer side words', quoteSpan: { start: 6, end: 15 }, quoteSource: 'items.content' },
    ] },
    { type: 'text', text: '. It ' },
    { type: 'mark', kind: 'single', quoteFound: true, text: 'scored 55', citation: 2, citations: [2], quoteSpan: { start: 6, end: 15 }, quoteSource: 'items.notes' },
    { type: 'text', text: ' on the one test you saved.' },
  ],
  citations: [citation(1), citation(2)],
  answerText: 'Going by your newest save, Terra is cheaper, but small calls add up fast [1] [2].',
  ...extra,
})

const today: any = {
  view: 'research', v: 1, coverage: 'partial',
  memories: [{ id: 'm', kind: 'note', text: 'memory text', sourceItemIds: ['i1'], url: null }],
  passages: [], paragraphs: [{ id: 'p1' }, { id: 'p2' }],
  citations: [
    { n: 1, itemId: 'i1', title: 'A source <b>', site: 'example.test', savedAt: 'Today', thumbUrl: null, quote: 'quote one', quoteSpan: { start: 3, end: 11 } },
    { n: 2, itemId: 'i2', title: 'Two', site: null, savedAt: '', thumbUrl: null, quote: 'quote two' },
    { n: 3, itemId: 'i3', title: 'Three', site: 'c.test', savedAt: 'Yesterday', thumbUrl: null, quote: 'quote three' },
  ],
  answer: [
    { type: 'text', text: 'First ', paragraphId: 'p1' },
    { type: 'mark', kind: 'source', text: 'source words', citation: 1, paragraphId: 'p1', renderState: 'open' },
    { type: 'mark', kind: 'single', text: 'single words', citation: 2, paragraphId: 'p1', accessibleLabel: 'Custom source', quoteSpan: { start: 0, end: 4 } },
    { type: 'text', text: '.', paragraphId: 'p1' },
    { type: 'text', text: 'Second ', paragraphId: 'p2' },
    { type: 'mark', kind: 'memory', text: 'memory words', memoryId: 'm', paragraphId: 'p2' },
    { type: 'mark', kind: 'conflict', text: 'conflict words', paragraphId: 'p2', sides: [{ citation: 1, date: '2025', quote: 'side one' }, { citation: 3, date: '2026', newer: true }] },
    { type: 'text', text: ' end' },
    { type: 'mark', kind: 'source', text: 'tail', citation: 1 },
  ],
}

describe('today\'s research view', () => {
  for (const theme of ['light', 'dark'] as const) test(`keeps its markup in ${theme} theme`, () => {
    withDom(theme, root => {
      render(root, today)
      expect(root.innerHTML).toBe(TODAY[theme])
      root.replaceChildren()
      renderResearch(root, today)
      expect(root.innerHTML).toBe(TODAY[theme])
    })
  })
})

describe('show answer view', () => {
  test('draws plain text, the three marks, their colours and a tick rail, with every fold closed', () => {
    withDom('light', root => {
      render(root, show() as never)
      const marks = [...root.querySelectorAll<HTMLButtonElement>('.mk')]
      expect(marks.map(button => [button.className, button.textContent, button.getAttribute('aria-expanded'), button.style.getPropertyValue('--source'), button.style.getPropertyValue('--source2')])).toEqual([
        ['mk source', 'small calls add up fast', 'false', '#3899ec', ''],
        ['mk conflict', 'which plan is cheapest', 'false', '#3899ec', '#d77f22'],
        ['mk single', 'scored 55', 'false', '#d77f22', ''],
      ])
      const ticks = [...root.querySelectorAll<HTMLElement>('.rail .tick')]
      expect(ticks.map(tick => tick.style.backgroundColor)).toEqual(['rgb(56, 153, 236)', 'rgb(56, 153, 236)', 'rgb(215, 127, 34)'])
      expect(ticks.map(tick => tick.parentElement!.getAttribute('aria-hidden'))).toEqual(['true', 'true', 'true'])
      for (const button of marks) {
        const fold = root.querySelector<HTMLElement>(`#${button.getAttribute('aria-controls')}`)!
        expect(fold.hidden).toBe(true)
        expect(fold.classList.contains('fold')).toBe(true)
      }
      expect([...root.querySelectorAll('.row:not(.fold-row) > .tx')].map(line => line.textContent)).toEqual([
        'Going by your newest save, Terra is cheaper, but small calls add up fast.',
        'Your saves disagree on which plan is cheapest. It scored 55 on the one test you saved.',
      ])
      expect(root.querySelector('img')).toBeNull()
    })
  })

  test('labels every mark with its visible text, then where the words come from', () => {
    withDom('light', root => {
      render(root, show() as never)
      const labels = [...root.querySelectorAll<HTMLButtonElement>('.mk')].map(button => button.getAttribute('aria-label'))
      expect(labels).toEqual([
        'small calls add up fast From your saves: Title 1. Show the sentence',
        'which plan is cheapest Your saves disagree here. Show both sides',
        'scored 55 Only one save says this: Title 2. Show the sentence',
      ])
      for (const banned of ['verif', 'match', 'evidence', 'provenance', 'trust', 'Knowledge Base', 'page']) for (const label of labels) expect(label!.toLowerCase()).not.toContain(banned.toLowerCase())
    })
    withDom('light', root => {
      // A save with no title is named by its site; with neither, the label still reads as a sentence.
      render(root, show({ citations: [citation(1, { title: '', site: null }), citation(2, { title: '', site: 'only.test' })] }) as never)
      expect([...root.querySelectorAll<HTMLButtonElement>('.mk')].map(button => button.getAttribute('aria-label'))).toEqual([
        'small calls add up fast From your saves. Show the sentence',
        'which plan is cheapest Your saves disagree here. Show both sides',
        'scored 55 Only one save says this: only.test. Show the sentence',
      ])
    })
  })

  test('a source unfolds to its thumbnail, title, site, date and exact quote under the line', () => {
    withDom('light', root => {
      render(root, show({ citations: [citation(1, { thumbUrl: 'https://img.test/one.png' }), citation(2)] }) as never)
      const button = root.querySelector<HTMLButtonElement>('.mk.source')!
      const fold = root.querySelector<HTMLElement>(`#${button.getAttribute('aria-controls')}`)!
      expect(fold.parentElement!.previousElementSibling).toBe(button.closest('.row'))
      expect(fold.innerHTML).toBe('<div class="inset"><div class="src"><span class="tile" aria-hidden="true"><img alt="" src="https://img.test/one.png"></span><div class="src-text"><div class="source-title">Title 1</div><div class="meta">site1.test · 2026-10-21</div></div></div><div class="quote">exact quote 1</div></div>')
      expect(fold.hidden).toBe(true)
      button.click()
      expect(fold.hidden).toBe(false)
      expect(button.getAttribute('aria-expanded')).toBe('true')
      button.click()
      expect(fold.hidden).toBe(true)
    })
  })

  test('a missing thumbnail becomes the site initial on a tile', () => {
    withDom('light', root => {
      // "www." is not a site name: the first letter comes from what follows it, or from the title when nothing does.
      render(root, show({ citations: [citation(1, { site: 'WWW.example.test' }), citation(2, { site: 'www.', title: 'Zebra' })] }) as never)
      const tiles = [...root.querySelectorAll<HTMLElement>('.tile')]
      expect(tiles.map(tile => [tile.textContent, tile.getAttribute('aria-hidden'), tile.querySelector('img')])).toEqual([['E', 'true', null], ['Z', 'true', null]])
    })
    withDom('light', root => {
      render(root, show({ citations: [citation(1, { thumbUrl: 'http://img.test/one.png' }), citation(2, { title: '', site: null })] }) as never)
      expect([...root.querySelectorAll('.tile')].map(tile => [tile.textContent, tile.querySelector('img')])).toEqual([['S', null], ['', null]])
    })
  })

  test('a thumbnail that cannot load is replaced by the initial, never a broken image', () => {
    withDom('light', (root, win) => {
      render(root, show({ citations: [citation(1, { thumbUrl: 'https://img.test/missing.png' }), citation(2)] }) as never)
      const image = root.querySelector<HTMLImageElement>('.tile img')!
      expect(image.alt).toBe('')
      image.dispatchEvent(new win.Event('error'))
      expect(root.querySelector('.tile img')).toBeNull()
      expect(root.querySelector('.tile')!.textContent).toBe('S')
      expect(root.querySelector('.tile')!.className).toBe('tile')
    })
  })

  test('a single source unfolds with its note and its tile', () => {
    withDom('light', root => {
      render(root, show() as never)
      const button = root.querySelector<HTMLButtonElement>('.mk.single')!
      expect(root.querySelector(`#${button.getAttribute('aria-controls')}`)!.innerHTML).toBe('<div class="inset"><p class="meta">Only this save says it.</p><div class="src"><span class="tile" aria-hidden="true">S</span><div class="src-text"><div class="source-title">Title 2</div><div class="meta">site2.test · 2026-10-22</div></div></div><div class="quote">exact quote 2</div></div>')
    })
  })

  test('a conflict unfolds both sides with their own quotes and marks only the newer one', () => {
    withDom('light', root => {
      render(root, show() as never)
      const button = root.querySelector<HTMLButtonElement>('.mk.conflict')!
      const fold = root.querySelector<HTMLElement>(`#${button.getAttribute('aria-controls')}`)!
      expect(fold.innerHTML).toBe('<div class="inset"><div class="two"><div class="side"><div class="quote">older side words</div><div class="source-title">Title 1</div><div class="meta">site1.test · 2026-10-21</div></div><div class="side"><div class="quote">newer side words</div><div class="source-title">Title 2</div><div class="meta"><b class="newer">Newer</b> · site2.test · 2026-10-22</div></div></div></div>')
      expect(fold.querySelectorAll('.newer')).toHaveLength(1)
      expect(fold.textContent).not.toContain('Older')
    })
    withDom('light', root => {
      const result = show() as any
      delete result.answer[3].sides[1].newer
      render(root, result)
      expect(root.querySelectorAll('.newer')).toHaveLength(0)
      expect([...root.querySelectorAll('.side .meta')].map(meta => meta.textContent)).toEqual(['site1.test · 2026-10-21', 'site2.test · 2026-10-22'])
      expect(root.querySelector('.mk.conflict')!.getAttribute('aria-label')).toBe('which plan is cheapest Your saves disagree here. Show both sides')
    })
  })

  test('blank lines start a paragraph and each paragraph keeps its own folds', () => {
    withDom('light', root => {
      render(root, { answer: [
        { type: 'text', text: '\n\nFirst paragraph ' },
        { type: 'mark', kind: 'single', quoteFound: true, text: 'one', citation: 1, citations: [1], quoteSpan: { start: 3, end: 12 }, quoteSource: 'items.content' },
        { type: 'text', text: ' ends.\n\n\nSecond paragraph starts.\nIt keeps a line break.\n\n' },
        { type: 'mark', kind: 'single', quoteFound: true, text: 'two', citation: 1, citations: [1], quoteSpan: { start: 3, end: 12 }, quoteSource: 'items.content' },
        { type: 'text', text: '\n\n' },
      ], citations: [citation(1)], answerText: '' } as never)
      // Leading and trailing blank lines draw nothing. A blank line before a mark puts the mark in the next paragraph.
      expect([...root.children].map(node => node.className)).toEqual(['row', 'row fold-row', 'row', 'row', 'row fold-row'])
      expect([...root.querySelectorAll('.row > .tx')].map(line => line.className)).toEqual(['tx pre', 'tx pre', 'tx pre'])
      expect([...root.querySelectorAll('.row > .tx')].map(line => line.textContent)).toEqual(['First paragraph one ends.', 'Second paragraph starts.\nIt keeps a line break.', 'two'])
      expect(root.children[1]!.textContent).toContain('exact quote 1')
      expect(root.children[2]!.querySelector('.mk')).toBeNull()
      expect(root.children[4]!.textContent).toContain('exact quote 1')
    })
  })

  test('a mark with no words draws no control', () => {
    withDom('light', root => {
      render(root, { answer: [{ type: 'text', text: 'Keep ' }, { type: 'mark', kind: 'source', quoteFound: true, text: ' \n', citation: 1, citations: [1], quoteSpan: { start: 3, end: 12 }, quoteSource: 'items.content' }, { type: 'text', text: 'this.' }], citations: [citation(1)], answerText: 'Keep this.' } as never)
      expect(root.querySelectorAll('.mk, .fold, .tick')).toHaveLength(0)
      expect(root.textContent).toBe('Keep this.')
      expect(root.children).toHaveLength(1)
    })
  })

  test('shows nothing for an empty answer and clears what was there', () => {
    withDom('light', root => {
      render(root, show() as never)
      expect(root.children.length).toBeGreaterThan(0)
      render(root, { answer: [], citations: [citation(1)], answerText: '' } as never)
      expect(root.innerHTML).toBe('')
      render(root, { answer: [{ type: 'text', text: '\n\n' }], citations: [], answerText: '' } as never)
      expect(root.innerHTML).toBe('')
    })
  })

  test('inserts every supplied string as text', () => {
    withDom('light', root => {
      const dangerous = '<img src=x onerror=alert(1)>'
      render(root, show({
        citations: [citation(1, { title: dangerous, site: dangerous, thumbUrl: 'https://img.test/"onerror="x.png' }), citation(2, { title: dangerous })],
        answer: [
          { type: 'text', text: dangerous },
          { type: 'mark', kind: 'source', quoteFound: true, text: dangerous, citation: 1, citations: [1, 2], quoteSpan: { start: 3, end: 12 }, quoteSource: 'items.content' },
        ],
      }) as never)
      expect(root.querySelectorAll('img').length).toBe(1)
      const image = root.querySelector('img')!
      expect(image.getAttribute('onerror')).toBeNull()
      expect(image.getAttribute('src')).toBe('https://img.test/%22onerror=%22x.png')
      for (const selector of ['.tx', '.source-title', '.meta']) expect(root.querySelector(selector)!.textContent).toContain(dangerous)
      expect(root.querySelector('.mk')!.getAttribute('aria-label')).toBe(`${dangerous} From your saves: ${dangerous}. Show the sentence`)
    })
  })

  test('folds open and close from the keyboard and give focus back', () => {
    withDom('dark', root => {
      render(root, show() as never)
      const button = root.querySelector<HTMLButtonElement>('.mk.source')!
      button.focus()
      expect(document.activeElement).toBe(button)
      button.click()
      const fold = root.querySelector<HTMLElement>(`#${button.getAttribute('aria-controls')}`)!
      expect(fold.hidden).toBe(false)
      const inside = document.createElement('button')
      fold.querySelector('.inset')!.append(inside)
      inside.focus()
      button.click()
      expect(fold.hidden).toBe(true)
      expect(document.activeElement).toBe(button)
    })
  })
})
