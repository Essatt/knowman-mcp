// Shape (b): a link token with states (features 1, 7, 8, 9).
import { BOARD_COPY } from '../../src/view-constants'
import { openReader } from './reader'
import { checks, type SaveView } from './contracts'
import { action, inkToken, suggestionLine } from './ink'
import { el, toolWord, type Bridge } from './dom'

const POLL_MS = 3000
const POLL_LIMIT = 20

export function firstRun(root: HTMLElement): void {
  root.replaceChildren(el('p', 'tx', BOARD_COPY.emptyLibrary), suggestionLine(BOARD_COPY.tryLink, []))
}

export function save(root: HTMLElement, view: SaveView, bridge: Bridge, polls = 0): void {
  const { state } = view
  // kb_save's own receipt calls the Library 'kb'.
  const item = view.item.location === 'kb' ? { ...view.item, location: 'knowledge_base' } : view.item
  const line = el('p', 'tx')
  line.setAttribute('aria-live', 'polite')
  const redraw = (content: unknown, count = 0) => {
    if (!checks.save(content)) return false
    save(root, content as SaveView, bridge, count)
    return true
  }
  const say = (text: string) => line.replaceChildren(inkToken(item.title), ` ${text}`)
  const move = (label: string, location: string, said: string, again: () => void) =>
    toolWord(bridge, line, label, 'kb_move', { itemId: item.id, location }, () => { say(said); again() })
  const placed = (location: string | undefined) => {
    if (location === 'inbox') line.append(' ', move(BOARD_COPY.moveToLibrary, 'knowledge_base', `${BOARD_COPY.saved} ✓ ${BOARD_COPY.inLibrary}`, () => placed('knowledge_base')))
    else if (location === 'knowledge_base') line.append(' ', move(BOARD_COPY.moveBack, 'inbox', `${BOARD_COPY.saved} ✓ ${BOARD_COPY.inInbox}`, () => placed('inbox')))
  }
  const where = item.location === 'inbox' ? BOARD_COPY.inInbox : item.location === 'knowledge_base' ? BOARD_COPY.inLibrary : ''

  if (state === 'reading') say(BOARD_COPY.reading)
  else if (state === 'saved') { say(`${BOARD_COPY.saved} ✓ ${where}`); placed(item.location) }
  else if (state === 'already') {
    say(['already saved', view.since ? `since ${view.since}` : '', view.highlights ? `· ${view.highlights} highlights` : ''].filter(Boolean).join(' '))
    line.append(' ', action(BOARD_COPY.open.toLowerCase(), () => void openReader(root, bridge, { itemId: item.id }, line)))
  } else {
    say(BOARD_COPY.linkSavedUnreadable)
    line.append(' ',
      toolWord(bridge, line, BOARD_COPY.retry, 'kb_recapture', { itemId: item.id }, content => { if (!redraw(content)) say(BOARD_COPY.reading) }),
      toolWord(bridge, line, BOARD_COPY.saveNote, 'kb_save_note', { itemId: item.id }, () => say(BOARD_COPY.savedAsNote)))
  }
  root.replaceChildren(line)

  // Bounded: at most POLL_LIMIT checks, only while this very line is on screen.
  if (state !== 'reading' || polls >= POLL_LIMIT) return
  const poll = (count: number) => setTimeout(async () => {
    if (!line.isConnected) return
    if (document.hidden) { document.addEventListener('visibilitychange', () => poll(count), { once: true }); return }
    const result = await bridge.callTool('kb_save_status', { itemId: item.id })
    if (!line.isConnected) return
    if (result.ok && redraw(result.structuredContent, count + 1)) return
    if (count + 1 < POLL_LIMIT) poll(count + 1)
  }, POLL_MS)
  poll(polls)
}
