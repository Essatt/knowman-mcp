// Shape (a): a written list with blue word-actions (features 5, 12, 13, 14, 15, 17).
import { BOARD_COPY } from '../../src/view-constants'
import type { DigestView, FeedsView, HighlightsView, InboxView, MemoriesView, TidyView } from './contracts'
import { action, mark, suggestionLine } from './ink'
import { confirmWord, el, meta, toolWord, type Bridge } from './dom'
import { openReader } from './reader'

const SHORT = 5
const palette = ['#4BA3EE', '#E39A4C', '#9A86F2', '#F07A63', '#2FB39E', '#E56BA6']

/** Rows, with the rest behind "See all N" in fullscreen. */
function rows(root: HTMLElement, bridge: Bridge, all: HTMLElement[], shown = SHORT): void {
  root.append(...all.slice(0, shown))
  if (all.length <= shown) return
  const more = action(BOARD_COPY.seeAll.replace('{count}', String(all.length)), () => {
    void bridge.requestFullscreen()
    more.replaceWith(...all.slice(shown))
  })
  root.append(more)
}

/** An inked phrase that unfolds into its item. */
function unfolding(root: HTMLElement, bridge: Bridge, index: number, phrase: string, item: { itemId: string; title: string; site?: string; date?: string; id?: string }) {
  const button = mark('source', phrase, { color: palette[index % palette.length]! })
  const fold = el('div', 'fold inset', el('div', 'source-title', item.title), meta(item.site, item.date))
  fold.append(action(BOARD_COPY.open, () => void openReader(root, bridge, { itemId: item.itemId, ...(item.id ? { highlightId: item.id } : {}) }, fold)))
  fold.hidden = true
  button.setAttribute('aria-expanded', 'false')
  button.addEventListener('click', () => {
    fold.hidden = !fold.hidden
    button.setAttribute('aria-expanded', String(!fold.hidden))
  })
  return { button, fold }
}

export function highlights(root: HTMLElement, view: HighlightsView, bridge: Bridge): void {
  root.replaceChildren(el('p', 'tx', 'Your highlights'))
  rows(root, bridge, view.items.map((item, index) => {
    const { button, fold } = unfolding(root, bridge, index, item.text, item)
    return el('div', 'kn-row', button, fold)
  }))
}

export function digest(root: HTMLElement, view: DigestView, bridge: Bridge): void {
  const paragraph = el('p', 'tx')
  const folds: HTMLElement[] = []
  for (const segment of view.segments) {
    if (segment.type === 'text') { paragraph.append(segment.text); continue }
    const { button, fold } = unfolding(root, bridge, folds.length, segment.text, { itemId: segment.itemId, title: segment.title, site: segment.site, date: segment.date })
    paragraph.append(button)
    folds.push(fold)
  }
  root.replaceChildren(paragraph, ...folds)
}

export function memories(root: HTMLElement, view: MemoriesView, bridge: Bridge): void {
  root.replaceChildren(el('p', 'tx', 'What I remember'))
  rows(root, bridge, view.memories.map(memory => el('div', 'kn-row',
    el('span', 'memory', memory.text), meta(memory.date), confirmWord(bridge, BOARD_COPY.forgetAction, memory.confirmUrl))))
}

export function inbox(root: HTMLElement, view: InboxView, bridge: Bridge): void {
  let done = 0
  const total = view.items.length
  const progress = el('p', 'tx', `${total} unread.`)
  progress.setAttribute('aria-live', 'polite')
  const list = view.items.map((item, index) => {
    const row = el('div', 'kn-row', el('div', 'source-title', item.title), meta(item.site, item.date))
    if (item.why) row.append(el('div', 'meta', item.why))
    const words = el('div')
    const finish = (said: string) => {
      words.replaceChildren(el('span', 'meta', said))
      progress.textContent = `${++done} of ${total} done.`
      // The next one in the stack appears when only the first was showing.
      const next = list[index + 1]
      if (next && !next.isConnected) row.after(next)
    }
    const move = (label: string, location: string, said: string) => toolWord(bridge, words, label, 'kb_move', { itemId: item.itemId, location }, () => finish(said))
    words.append(
      move(BOARD_COPY.keepLibrary, 'knowledge_base', 'Kept in your Library.'),
      action(BOARD_COPY.later, () => finish('Left for later.')),
      move(BOARD_COPY.archive, 'archive', 'Archived.'),
    )
    row.append(words)
    return row
  })
  root.replaceChildren(progress)
  rows(root, bridge, list, 1)
}

export function tidy(root: HTMLElement, view: TidyView, bridge: Bridge): void {
  root.replaceChildren()
  rows(root, bridge, view.suggestions.map(s => {
    const folder = s.kind === 'folder'
    // The board's wording names a topic and a source; the server has neither, so these lines name only the saves.
    const saves = (count: number) => `${count} ${count === 1 ? 'save' : 'saves'}`
    const itemIds = s.items.map(item => item.itemId)
    const holder = el('div', 'kn-row')
    const line: HTMLElement = suggestionLine(folder ? `Move ${saves(itemIds.length)} into ${s.target}?` : `Tag ${saves(itemIds.length)} as “${s.target}”?`, [])
    line.append(
      ' ',
      toolWord(bridge, line, folder ? BOARD_COPY.move : BOARD_COPY.tag,
        folder ? 'kb_apply_folder' : 'kb_apply_tags',
        folder ? { itemIds, folderId: s.targetId } : { itemIds, tags: [s.target] },
        content => {
          // Some saves can be refused: count only the ones that changed.
          const changed = (content as { items?: { ok?: boolean }[] } | undefined)?.items
          const count = changed ? changed.filter(item => item.ok).length : itemIds.length
          holder.replaceChildren(el('div', 'meta', folder ? `Moved ${saves(count)} into ${s.target}` : `Tagged ${saves(count)} “${s.target}”`))
        }),
      action(BOARD_COPY.notNow, () => holder.replaceChildren(el('div', 'meta', folder ? BOARD_COPY.leftWhereTheyAre : BOARD_COPY.noTags))),
    )
    holder.append(line, el('div', 'meta', s.items.map(item => item.title).join(' · ')))
    return holder
  }))
}

export function feeds(root: HTMLElement, view: FeedsView, bridge: Bridge): void {
  const count = (kind: string, word: string) => {
    const n = view.sources.filter(s => s.kind === kind).length
    return n ? `${n} ${word}${n === 1 ? '' : 's'}` : ''
  }
  const failed = view.sources.filter(s => s.failed).map(s => `${s.title} failed ${s.failed}`)
  const status = [[count('feed', 'feed'), count('newsletter', 'newsletter')].filter(Boolean).join(', '), ...failed].join('; ')
  root.replaceChildren(el('p', 'tx', `${status}.`))
  rows(root, bridge, view.sources.map(source => {
    const word = confirmWord(bridge, source.on ? 'on' : 'off', source.confirmUrl, () => ({ id: source.id, set: source.on ? 'off' : 'on' }))
    word.setAttribute('aria-label', `${source.on ? 'on' : 'off'}: turn ${source.title} ${source.on ? 'off' : 'on'}`)
    return el('div', 'kn-row', `${source.title} `, word)
  }))
}
