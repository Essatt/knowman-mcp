type Box = { left: number; right: number; top: number; bottom: number }
export function nearestTarget<T extends Box>(candidates: readonly T[], x: number, y: number): T | undefined {
  let best: T | undefined; let distance = Infinity
  for (const box of candidates) {
    const dx = Math.max(box.left - x, 0, x - box.right); const dy = Math.max(box.top - y, 0, y - box.bottom)
    const d = dx * dx + dy * dy
    if (d < distance) { best = box; distance = d }
  }
  return best
}
const hex = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0')
const rgb = (s: string) => {
  const functional = s.match(/^rgb\(\s*(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)\s*\)$/i)
  if (functional) return functional.slice(1).map(v => Math.min(255, Number(v)) / 255)
  const names: Record<string, string> = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', gray: '#808080', grey: '#808080' }
  s = names[s.toLowerCase()] ?? s
  const v = s.match(/^#([\da-f]{3}|[\da-f]{6})$/i)?.[1]
  if (!v) {
    if (typeof document === 'undefined' || typeof CSS === 'undefined' || !CSS.supports('color', s)) return null
    const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    if (!context) return null
    context.fillStyle = s; context.fillRect(0, 0, 1, 1)
    const pixel = context.getImageData(0, 0, 1, 1).data
    return pixel[3] === 255 ? [pixel[0]! / 255, pixel[1]! / 255, pixel[2]! / 255] : null
  }
  const full = v.length === 3 ? [...v].map(c => c + c).join('') : v
  return [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) / 255)
}
const light = (c: number[]) => c.map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4).reduce((n, x, i) => n + x * [0.2126, 0.7152, 0.0722][i]!, 0)
export function ensureContrast(color: string, background: string, minimum = 3): string {
  const original = rgb(color), bg = rgb(background)
  if (!original || !bg) return color
  const ratio = (c: number[]) => { const a = light(c), b = light(bg); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05) }
  if (ratio(original) >= minimum) return color
  const max = Math.max(...original), min = Math.min(...original), delta = max - min
  const l = (max + min) / 2, s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1))
  const h = delta === 0 ? 0 : max === original[0] ? ((original[1]! - original[2]!) / delta + 6) % 6 : max === original[1] ? (original[2]! - original[0]!) / delta + 2 : (original[0]! - original[1]!) / delta + 4
  const at = (level: number) => {
    const c = (1 - Math.abs(2 * level - 1)) * s, x = c * (1 - Math.abs(h % 2 - 1)), m = level - c / 2
    const p = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x]
    return p.map(v => Math.round((v + m) * 255) / 255)
  }
  const choices: { level: number; color: number[] }[] = []
  for (const end of [0, 1]) {
    if (ratio(at(end)) < minimum) continue
    let near = l, far = end
    for (let i = 0; i < 30; i++) { const mid = (near + far) / 2; if (ratio(at(mid)) >= minimum) far = mid; else near = mid }
    choices.push({ level: far, color: at(far) })
  }
  choices.sort((a, b) => Math.abs(a.level - l) - Math.abs(b.level - l))
  return choices[0] ? `#${choices[0].color.map(hex).join('')}` : color
}
export function mark(kind: string, text: string, options: { color?: string } = {}): HTMLButtonElement {
  const el = document.createElement('button'); el.type = 'button'; el.className = `mk ${kind}`; el.textContent = text
  if (options.color) el.style.setProperty('--source', options.color)
  return el
}
export function fold(): HTMLElement { const el = document.createElement('div'); el.className = 'fold'; return el }
export function railTick(color?: string): HTMLElement { const el = document.createElement('i'); el.className = 'tick'; if (color) el.style.backgroundColor = color; return el }
export function action(text: string, onClick: () => void): HTMLButtonElement {
  const el = document.createElement('button'); el.type = 'button'; el.textContent = text; el.className = 'kn-action'; el.style.minWidth = '44px'; el.style.minHeight = '44px'; el.addEventListener('click', onClick); return el
}
export function suggestionLine(text: string, actions: HTMLElement[]): HTMLElement {
  const el = document.createElement('div'); el.className = 'kn-suggestion'; el.append(document.createTextNode(text), ...actions.slice(0, 2)); return el
}
export function inkToken(state: string): HTMLElement { const el = document.createElement('span'); el.className = 'kn-ink-token'; el.textContent = state; return el }
