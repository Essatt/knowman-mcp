// Shared pieces for the written views. Text is always set as text, never as markup.
import type { createBridge } from './bridge'
import { action } from './ink'

export type Bridge = ReturnType<typeof createBridge>

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  node.append(...children)
  return node
}
export const meta = (...parts: (string | undefined)[]) => el('div', 'meta', parts.filter(Boolean).join(' · '))

/** A blue word that calls an app tool. One call at a time; a failure leaves the word in place. */
export function toolWord(bridge: Bridge, line: HTMLElement, label: string, name: string, args: Record<string, unknown>, done: (content: unknown) => void): HTMLButtonElement {
  const button = action(label, async () => {
    const words = [...line.querySelectorAll<HTMLButtonElement>('.kn-action')]
    words.forEach(word => { word.disabled = true })
    line.querySelector('.kn-failed')?.remove()
    const result = await bridge.callTool(name, args)
    words.forEach(word => { word.disabled = false })
    if (result.ok) done(result.structuredContent)
    else line.append(el('span', 'meta kn-failed', ' That did not work.'))
  })
  return button
}

/** A blue word that opens KnowMan in the browser, where the change is confirmed. */
export function confirmWord(bridge: Bridge, label: string, url: string, params: () => Record<string, string> = () => ({})): HTMLButtonElement {
  return action(label, () => {
    const target = new URL(url)
    for (const [key, value] of Object.entries(params())) target.searchParams.set(key, value)
    void bridge.openLink(target.href)
  })
}
