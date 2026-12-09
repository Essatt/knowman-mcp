// Shape (c): one suggestion line that never acts without a tap (features 10, 11, 6).
import { BOARD_COPY } from '../../src/view-constants'
import type { HighlightDoneView, KeepOfferView, RememberOfferView } from './contracts'
import { action, suggestionLine } from './ink'
import { el, toolWord, type Bridge } from './dom'

function offer(bridge: Bridge, question: (Node | string)[], yes: [string, string, Record<string, unknown>, string], no: string): HTMLElement {
  const holder = el('div')
  holder.setAttribute('aria-live', 'polite')
  const line: HTMLElement = suggestionLine('', [])
  const done = (said: string) => () => holder.replaceChildren(el('div', 'meta', said))
  const [yesLabel, tool, args, yesDone] = yes
  line.append(...question, ' ', toolWord(bridge, line, yesLabel, tool, args, done(yesDone)))
  line.append(action(BOARD_COPY.notNow, done(no)))
  holder.append(line)
  return holder
}

const remember = (bridge: Bridge, text: string) => {
  const [before, after] = BOARD_COPY.rememberPricing.split('{memory}')
  return offer(bridge, [before!, el('span', 'memory', text), after ?? ''],
    [BOARD_COPY.remember, 'kb_remember', { text }, BOARD_COPY.remembered.replace('{memory}', () => text)],
    BOARD_COPY.notRemembered)
}

export function keepOffer(root: HTMLElement, view: KeepOfferView, bridge: Bridge): void {
  root.replaceChildren(offer(bridge, [BOARD_COPY.keepAnswer],
    [BOARD_COPY.keep, 'kb_keep_answer', { title: view.title, text: view.text }, BOARD_COPY.keepAnswerDone.trim()],
    BOARD_COPY.notKept))
  // Exactly what Keep sends: the user reads the note before saving it.
  root.prepend(el('p', 'tx', el('strong', '', view.title)), el('div', 'kn-reader', view.text))
  if (view.remember) root.append(remember(bridge, view.remember))
}

export function rememberOffer(root: HTMLElement, view: RememberOfferView, bridge: Bridge): void {
  root.replaceChildren(remember(bridge, view.text))
}

export function highlightDone(root: HTMLElement, view: HighlightDoneView): void {
  root.replaceChildren(el('p', 'tx', `${BOARD_COPY.highlighted} in ${view.title}: `, el('mark', 'source', view.text)))
}
