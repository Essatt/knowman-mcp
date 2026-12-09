import type { ResearchAnswerSegment, ResearchView } from '../../../shared/src/contracts/research'
import { RESEARCH_COPY as BOARD_COPY } from '../../src/view-constants'
import { ensureContrast, mark, fold as createFold, railTick, nearestTarget } from './ink'

const palette = ['#4BA3EE', '#E39A4C', '#9A86F2', '#F07A63', '#2FB39E', '#E56BA6']
const colorRefreshers = new WeakMap<HTMLElement, () => void>()
export function refreshResearchColors(root: HTMLElement): void { colorRefreshers.get(root)?.() }

export function element(tag: string, cls: string, content?: string): HTMLElement {
  const el = document.createElement(tag)
  el.className = cls
  if (content !== undefined) el.textContent = content
  return el
}

type Mark = { kind: string; text: string; sources: number[]; label: string; open: boolean; fill: (inset: HTMLElement) => void }

/** One answer: paragraphs beside a tick rail, each mark folding open under its own line. Every answer shape draws through this. */
export function createSheet(root: HTMLElement) {
  const background = () => {
    const fallback = document.documentElement.dataset.theme === 'dark' ? [30, 30, 30] : [255, 255, 255]
    const layers: { rgb: number[]; alpha: number }[] = []
    for (let node: HTMLElement | null = root; node; node = node.parentElement) {
      const value = node.ownerDocument.defaultView?.getComputedStyle(node).backgroundColor ?? ''
      const match = value.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/)
      if (match) layers.push({ rgb: [Number(match[1]), Number(match[2]), Number(match[3])], alpha: match[4] === undefined ? 1 : Number(match[4]) })
    }
    const resolved = layers.reverse().reduce((under, layer) => under.map((v, i) => layer.rgb[i]! * layer.alpha + v * (1 - layer.alpha)), fallback)
    return `#${resolved.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`
  }
  let resolvedBackground = background()
  const colors = new Map<number, string>()
  const colorBindings: { element: HTMLElement; property: string; id: number }[] = []
  const color = (id: number) => {
    if (!colors.has(id)) colors.set(id, ensureContrast(palette[colors.size % palette.length]!, resolvedBackground))
    return colors.get(id)!
  }
  const bindColor = (target: HTMLElement, property: string, id: number) => {
    colorBindings.push({ element: target, property, id })
    target.style.setProperty(property, color(id))
  }
  colorRefreshers.set(root, () => {
    resolvedBackground = background(); colors.clear()
    for (const binding of colorBindings) binding.element.style.setProperty(binding.property, color(binding.id))
  })
  let row: HTMLElement | undefined
  let text: HTMLElement | undefined
  let rail: HTMLElement | undefined
  let current: string | number | undefined
  let paragraphFolds: HTMLElement[] = []
  let foldCount = 0
  const handlers = new WeakMap<HTMLButtonElement, () => void>()
  /** The line of the paragraph `id`; a different id starts a new paragraph and closes the folds of the one before it. */
  const paragraph = (id: string | number | undefined): HTMLElement => {
    if (row && current === id) return text!
    if (row) {
      root.append(...paragraphFolds)
      paragraphFolds = []
    }
    current = id
    row = element('div', 'row')
    rail = element('div', 'rail')
    rail.setAttribute('aria-hidden', 'true')
    text = element('p', 'tx')
    const line = text
    line.addEventListener('click', event => {
      const target = event.target instanceof HTMLButtonElement ? event.target : null
      if (!target) return
      if (event.detail === 0) { handlers.get(target)?.(); return }
      const candidates = [...line.querySelectorAll<HTMLButtonElement>('.mk')].flatMap(button => {
        const range = document.createRange(); range.selectNodeContents(button)
        return [...range.getClientRects()].map(rect => ({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, button }))
      }).filter(rect => event.clientX >= rect.left - 22 && event.clientX <= rect.right + 22 && event.clientY >= rect.top - 22 && event.clientY <= rect.bottom + 22)
      const chosen = nearestTarget(candidates, event.clientX, event.clientY)?.button ?? target
      handlers.get(chosen)?.()
    })
    row.append(rail, text)
    root.append(row)
    return text
  }
  /** A marked phrase in the current paragraph. `sources` are citation numbers: one colour, or two for a split. `fill` draws the fold. */
  const addMark = ({ kind, text: words, sources, label, open, fill }: Mark): HTMLButtonElement => {
    const button = mark(kind, words)
    if (sources[0] !== undefined) bindColor(button, '--source', sources[0])
    if (sources[1] !== undefined) bindColor(button, '--source2', sources[1])
    button.setAttribute('aria-label', `${words} ${label}`)
    const tick = railTick()
    if (sources[0] !== undefined) bindColor(tick, 'background-color', sources[0])
    rail!.append(tick)
    const foldRow = element('div', 'row fold-row')
    foldRow.append(element('div', 'rail'))
    const fold = createFold()
    fold.id = `fold-${foldCount++}`
    const inset = element('div', 'inset')
    fill(inset)
    fold.append(inset)
    foldRow.append(fold)
    paragraphFolds.push(foldRow)
    const setOpen = (value: boolean) => {
      if (!value && fold.contains(document.activeElement)) button.focus()
      fold.hidden = !value
      button.setAttribute('aria-expanded', String(value))
    }
    button.setAttribute('aria-controls', fold.id)
    setOpen(open)
    handlers.set(button, () => setOpen(button.getAttribute('aria-expanded') !== 'true'))
    text!.append(button)
    return button
  }
  return { paragraph, mark: addMark, end: () => { if (row) root.append(...paragraphFolds) } }
}

export function renderResearch(root: HTMLElement, view: ResearchView): void {
  root.replaceChildren()
  colorRefreshers.delete(root)
  if (!view.answer?.length && !view.answerText) return
  const citations = new Map(view.citations?.map(c => [c.n, c]) ?? [])
  const memories = new Map(view.memories.map(m => [m.id, m]))
  const sheet = createSheet(root)
  const segments: ResearchAnswerSegment[] = view.answer?.length ? view.answer : [{ type: 'text', text: view.answerText! }]
  for (const segment of segments) {
    const text = sheet.paragraph(segment.paragraphId)
    if (segment.type === 'text') {
      text.append(document.createTextNode(segment.text))
      continue
    }
    const refs = segment.kind === 'memory' ? [] : segment.kind === 'conflict' ? segment.sides.map(s => s.citation) : [segment.citation]
    const primary = refs[0] === undefined ? undefined : citations.get(refs[0])
    const label = segment.accessibleLabel ?? (segment.kind === 'memory' ? BOARD_COPY.memory : segment.kind === 'conflict' ? BOARD_COPY.conflict : (segment.kind === 'single' ? BOARD_COPY.single : BOARD_COPY.source) + (primary?.title ?? '') + BOARD_COPY.showSentence)
    sheet.mark({
      kind: segment.kind, text: segment.text, sources: refs, label, open: segment.renderState === 'open',
      fill: inset => {
        if (segment.kind === 'memory') {
          const memory = memories.get(segment.memoryId)
          if (memory) inset.append(element('div', 'quote', memory.text))
        } else if (segment.kind === 'conflict') {
          const sides = element('div', 'two')
          for (const side of segment.sides) {
            const citation = citations.get(side.citation)
            const item = element('div', 'side')
            item.append(element('div', 'quote', side.quote ?? citation?.quote ?? ''), element('div', 'source-title', citation?.title ?? ''), element('div', 'meta', (side.newer ? BOARD_COPY.newer : BOARD_COPY.older) + side.date))
            sides.append(item)
          }
          inset.append(sides)
        } else if (primary) {
          if (segment.kind === 'single') inset.append(element('p', 'meta', BOARD_COPY.onlyOne))
          inset.append(element('div', 'quote', primary.quote), element('div', 'source-title', primary.title), element('div', 'meta', [primary.site, primary.savedAt].filter(Boolean).join(' · ')))
        }
      },
    })
  }
  sheet.end()
}
