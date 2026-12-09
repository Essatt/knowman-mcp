// Shape (d): one sentence with tappable blanks (features 16 and 18).
import { BOARD_COPY } from '../../src/view-constants'
import type { ExportFormat, ExportView, RuleView } from './contracts'
import { action } from './ink'
import { confirmWord, el, type Bridge } from './dom'

/** A blank: a blue word that moves to the next choice on each tap. */
function blank(name: string, choices: string[], changed: () => void) {
  let index = 0
  const word = action(choices[0]!, () => {
    index = (index + 1) % choices.length
    show()
    changed()
  })
  const show = () => {
    word.textContent = choices[index]!
    word.setAttribute('aria-label', `${choices[index]}: change ${name}`)
  }
  show()
  return { word, index: () => index }
}

export function rule(root: HTMLElement, view: RuleView, bridge: Bridge): void {
  const preview = el('div', 'meta')
  preview.setAttribute('aria-live', 'polite')
  const update = () => {
    const n = view.sources[source.index()]!.recent
    preview.textContent = `${n} recent ${n === 1 ? 'save' : 'saves'} would have gone there.`
  }
  const source = blank('source', view.sources.map(s => s.host), update)
  const folder = blank('folder', view.folders.map(f => f.name), update)
  update()
  root.replaceChildren(
    el('p', 'tx', 'When I save from ', source.word, ', put it in ', folder.word),
    preview,
    confirmWord(bridge, BOARD_COPY.turnOn, view.confirmUrl, () => ({ source: view.sources[source.index()]!.host, folder: view.folders[folder.index()]!.id })),
  )
}

const formatNames: Record<ExportFormat, string> = { markdown: 'Markdown', epub: 'EPUB', obsidian: 'Obsidian' }

export function exportSentence(root: HTMLElement, view: ExportView, bridge: Bridge): void {
  const format = blank('format', view.formats.map(f => formatNames[f]), () => {})
  const what = `${view.count} ${view.count === 1 ? 'save' : 'saves'}${view.topic ? ` about ${view.topic}` : ''}`
  root.replaceChildren(
    el('p', 'tx', `Export your ${what} as `, format.word),
    confirmWord(bridge, BOARD_COPY.download, view.confirmUrl, () => ({ format: view.formats[format.index()]! })),
  )
}
