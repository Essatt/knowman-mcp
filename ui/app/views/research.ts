import type { ResearchShowOutput } from '../../../../shared/src/contracts/research-show'
import type { ResearchView } from '../../../../shared/src/contracts/research'
import { RESEARCH_COPY as BOARD_COPY } from '../../../src/view-constants'
import { createSheet, element, renderResearch } from '../render'

type Citation = ResearchShowOutput['citations'][number]
type Answer = ResearchShowOutput['answer'][number]
type Conflict = Extract<Answer, { kind: 'conflict' }>

export function render(root: HTMLElement, data: ResearchView | ResearchShowOutput): void {
  if ('view' in data) renderResearch(root, data)
  else renderShow(root, data)
}

/** A date is shown as its day. A value that is not a date is shown as it came. */
const day = (value: string) => { const time = Date.parse(value); return Number.isNaN(time) ? value : new Date(time).toISOString().slice(0, 10) }
const name = (citation: Citation) => citation.title || citation.site || ''
/** The mark's accessible name: its source when the save has one, phrased so it still reads as a sentence without one. */
const label = (lead: string, citation?: Citation) => citation && name(citation) ? `${lead}${name(citation)}${BOARD_COPY.showSentence}` : `${lead.trimEnd().replace(/:$/, '.')}${BOARD_COPY.showSentence.slice(1)}`

const initial = (citation: Citation) => [...(citation.site?.replace(/^www\./i, '') || citation.title).trim()][0]?.toUpperCase() ?? ''
/** The save's thumbnail when it loads over https; otherwise the site's first letter on a plain tile. Never a broken image. */
function tile(citation: Citation): HTMLElement {
  const el = element('span', 'tile')
  el.setAttribute('aria-hidden', 'true')
  const plain = () => { el.textContent = initial(citation) }
  let url: URL | undefined
  try { url = new URL(citation.thumbUrl ?? '') } catch { /* no usable thumbnail */ }
  if (url?.protocol !== 'https:') { plain(); return el }
  const image = document.createElement('img')
  image.alt = ''
  image.addEventListener('error', plain)
  image.src = url.href
  el.append(image)
  return el
}

/** The fold under a source mark: tile, title, site, date, then the exact quote. */
function source(inset: HTMLElement, citation: Citation | undefined): void {
  if (!citation) return
  const head = element('div', 'src')
  const text = element('div', 'src-text')
  if (citation.title) text.append(element('div', 'source-title', citation.title))
  text.append(element('div', 'meta', [citation.site, day(citation.savedAt)].filter(Boolean).join(' · ')))
  head.append(tile(citation), text)
  inset.append(head, element('div', 'quote', citation.quote))
}

/** Both sides of a disagreement, each with its own quote, source and date. Only the newer one is marked. */
function conflict(inset: HTMLElement, sides: Conflict['sides'], citations: Map<number, Citation>): void {
  const both = element('div', 'two')
  for (const side of sides) {
    const citation = citations.get(side.citation)
    const meta = element('div', 'meta')
    if (side.newer) meta.append(element('b', 'newer', BOARD_COPY.newer.trim()))
    const rest = [citation?.site, day(side.date)].filter(Boolean).join(' · ')
    if (rest) meta.append(`${side.newer ? ' · ' : ''}${rest}`)
    const item = element('div', 'side')
    item.append(element('div', 'quote', side.quote))
    if (citation?.title) item.append(element('div', 'source-title', citation.title))
    item.append(meta)
    both.append(item)
  }
  inset.append(both)
}

/** The show answer: the host model's own writing, with a mark wherever it quoted a save. Every fold starts closed. */
export function renderShow(root: HTMLElement, result: ResearchShowOutput): void {
  root.replaceChildren()
  const citations = new Map(result.citations.map(c => [c.n, c]))
  const sheet = createSheet(root)
  let at = 0
  let line: HTMLElement | undefined
  const start = (): HTMLElement => {
    if (!line) { line = sheet.paragraph(at); line.classList.add('pre') }
    return line
  }
  for (const segment of result.answer) {
    if (segment.type === 'text') {
      // A blank line starts a new paragraph, so its folds sit under it. One line break stays a line break.
      segment.text.split(/\n\s*\n/).forEach((part, index) => {
        if (index) { at++; line = undefined }
        if (part && (index === 0 || part.trim())) start().append(document.createTextNode(part))
      })
      continue
    }
    // A mark with no words is not a control: there is nothing to read, tap or unfold.
    if (!segment.text.trim()) continue
    start()
    if (segment.kind === 'conflict') {
      sheet.mark({ kind: segment.kind, text: segment.text, sources: segment.sides.map(side => side.citation), label: BOARD_COPY.conflict, open: false, fill: inset => conflict(inset, segment.sides, citations) })
      continue
    }
    const citation = citations.get(segment.citation)
    sheet.mark({
      kind: segment.kind, text: segment.text, sources: [segment.citation], label: label(segment.kind === 'single' ? BOARD_COPY.single : BOARD_COPY.source, citation), open: false,
      fill: inset => {
        if (segment.kind === 'single') inset.append(element('p', 'meta', BOARD_COPY.onlyOne))
        source(inset, citation)
      },
    })
  }
  sheet.end()
}
