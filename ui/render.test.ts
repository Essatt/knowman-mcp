import { describe, expect, it } from 'bun:test'
import { JSDOM } from 'jsdom'
import { renderResearch } from './app/render'
import type { ResearchView } from '../../shared/src/contracts/research'

describe('research renderer', () => {
  it('inserts all supplied text and labels literally', () => {
    const dom = new JSDOM('<main></main>')
    const previous = globalThis.document
    globalThis.document = dom.window.document
    try {
      const root = dom.window.document.querySelector('main')!
      const dangerous = '<img src=x onerror=alert(1)>'
      const view: ResearchView = {
        view: 'research', v: 1, coverage: 'partial', memories: [], passages: [],
        citations: [{ n: 1, itemId: 'i', title: dangerous, site: null, savedAt: 'now', thumbUrl: null, quote: dangerous }],
        answer: [{ type: 'mark', kind: 'source', text: dangerous, citation: 1, accessibleLabel: dangerous, renderState: 'open' }],
      }
      renderResearch(root, view)
      expect(root.querySelector('img')).toBeNull()
      expect(root.querySelector('button')?.getAttribute('aria-label')).toBe(`${dangerous} ${dangerous}`)
      expect(root.querySelector('.quote')?.textContent).toBe(dangerous)
      expect(root.querySelector('.source-title')?.textContent).toBe(dangerous)
    } finally {
      globalThis.document = previous
      dom.window.close()
    }
  })

  it('starts each mark label with its visible text, including supplied labels', () => {
    const dom = new JSDOM('<main></main>')
    const previous = globalThis.document
    globalThis.document = dom.window.document
    try {
      const root = dom.window.document.querySelector('main')!
      const citations = [{ n: 1, itemId: 'i', title: 'Title', site: null, savedAt: '', thumbUrl: null, quote: 'Quote' }]
      const answer = [
        { type: 'mark', kind: 'source', text: 'Source words', citation: 1 },
        { type: 'mark', kind: 'single', text: 'Single words', citation: 1, accessibleLabel: 'Custom source' },
        { type: 'mark', kind: 'memory', text: 'Memory words', memoryId: 'm' },
        { type: 'mark', kind: 'conflict', text: 'Conflict words', sides: [{ citation: 1, date: '2025' }, { citation: 1, date: '2026' }], accessibleLabel: 'Custom conflict' },
      ] as ResearchView['answer']
      renderResearch(root, { view: 'research', v: 1, coverage: 'partial', memories: [], passages: [], citations, answer })
      for (const button of root.querySelectorAll('button')) expect(button.getAttribute('aria-label')?.startsWith(button.textContent!)).toBe(true)
      expect(root.querySelectorAll('button')).toHaveLength(4)
    } finally { globalThis.document = previous; dom.window.close() }
  })

  it('keeps each paragraph before its own fold rows', () => {
    const dom = new JSDOM('<main></main>')
    const previous = globalThis.document
    globalThis.document = dom.window.document
    try {
      const root = dom.window.document.querySelector('main')!
      const view: ResearchView = {
        view: 'research', v: 1, coverage: 'partial', memories: [], passages: [],
        paragraphs: [{ id: 'p1' }, { id: 'p2' }],
        citations: [
          { n: 1, itemId: 'i1', title: 'One', site: null, savedAt: '', thumbUrl: null, quote: 'quote one' },
          { n: 2, itemId: 'i2', title: 'Two', site: null, savedAt: '', thumbUrl: null, quote: 'quote two' },
        ],
        answer: [
          { type: 'text', text: 'First ', paragraphId: 'p1' },
          { type: 'mark', kind: 'source', text: 'source', citation: 1, paragraphId: 'p1' },
          { type: 'text', text: 'Second ', paragraphId: 'p2' },
          { type: 'mark', kind: 'source', text: 'source', citation: 2, paragraphId: 'p2' },
        ],
      }
      renderResearch(root, view)
      expect([...root.children].map(node => node.className)).toEqual(['row', 'row fold-row', 'row', 'row fold-row'])
      expect(root.children[0]?.textContent).toContain('First source')
      expect(root.children[2]?.textContent).toContain('Second source')
      expect(root.children[1]?.textContent).toContain('quote one')
      expect(root.children[3]?.textContent).toContain('quote two')
    } finally {
      globalThis.document = previous
      dom.window.close()
    }
  })
})
