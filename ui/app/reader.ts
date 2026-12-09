// Shape (e): the reader (features 4 and 6).
import { BOARD_COPY } from '../../src/view-constants'
import { checks, type Range, type ReaderView } from './contracts'
import { action } from './ink'
import { el, meta, toolWord, type Bridge } from './dom'

/** Fetches the reader and swaps it in; "Back" restores the very same nodes. */
export async function openReader(root: HTMLElement, bridge: Bridge, args: Record<string, unknown>, status: HTMLElement): Promise<void> {
  const result = await bridge.callTool('kb_reader_open', args)
  status.querySelector('.kn-failed')?.remove()
  if (!result.ok || !checks.reader(result.structuredContent)) {
    status.append(el('span', 'meta kn-failed', ' That did not work.'))
    return
  }
  const previous = [...root.childNodes]
  void bridge.requestFullscreen()
  reader(root, result.structuredContent as ReaderView, bridge, () => root.replaceChildren(...previous))
}

export function reader(root: HTMLElement, view: ReaderView, bridge: Bridge, back?: () => void): void {
  const body = el('div', 'kn-reader')
  const marks: Range[] = [...view.highlights]
  let focus: HTMLElement | undefined
  // Cut the text at every boundary so overlapping ranges still render each letter once.
  const paint = () => {
    const ranges = view.focus ? [...marks, view.focus] : marks
    const cuts = [...new Set([0, view.text.length, ...ranges.flatMap(r => [r.start, r.end])])].sort((a, b) => a - b)
    focus = undefined
    body.replaceChildren(...cuts.slice(0, -1).map((start, i) => {
      const part = view.text.slice(start, cuts[i + 1])
      if (!ranges.some(r => r.start <= start && r.end > start)) return document.createTextNode(part)
      const inked = el('mark', 'source', part)
      if (view.focus && view.focus.start === start) focus = inked
      return inked
    }))
  }
  paint()

  const bar = el('div', 'kn-bar')
  const offer = el('span')
  const readSelection = () => {
    if (!body.isConnected) { document.removeEventListener('selectionchange', readSelection); return }
    const selection = document.getSelection()
    if (!selection?.rangeCount || selection.isCollapsed) return
    const range = selection.getRangeAt(0)
    if (!body.contains(range.startContainer) || !body.contains(range.endContainer)) return
    const before = document.createRange()
    before.selectNodeContents(body)
    before.setEnd(range.startContainer, range.startOffset)
    const start = before.toString().length
    const end = start + range.toString().length
    if (!view.text.slice(start, end).trim()) return
    const word = toolWord(bridge, offer, BOARD_COPY.highlight, 'kb_highlight_create', { itemId: view.itemId, start: (view.offset ?? 0) + start, end: (view.offset ?? 0) + end, text: view.text.slice(start, end) }, () => {
      marks.push({ start, end })
      paint()
      offer.replaceChildren(el('span', 'meta', BOARD_COPY.highlighted))
    })
    offer.replaceChildren(word)
  }
  document.addEventListener('selectionchange', readSelection)
  offer.append(el('span', 'meta', 'Select a sentence to highlight it.'))

  if (back) bar.append(action('Back', back))
  const url = view.url
  if (url?.startsWith('https:')) bar.append(action(BOARD_COPY.keepReading, () => void bridge.openLink(url)))
  bar.append(offer)
  root.replaceChildren(el('h1', 'kn-title', view.title), meta(view.site, view.date), bar, body)
  if (view.truncated) root.append(el('div', 'meta', 'The rest is in your library.'))
  focus?.scrollIntoView?.({ block: 'center' })
}
