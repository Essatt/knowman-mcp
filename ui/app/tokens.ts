type Kind = 'color' | 'length' | 'font'
const family = /^(?:"[a-z\d _-]+"|'[a-z\d _-]+'|[a-z][a-z\d _-]*)$/i
export function safeCssValue(value: unknown, kind: Kind): value is string {
  if (typeof value !== 'string' || value.length > 200 || /[;{}\\<>]|url\s*\(/i.test(value)) return false
  const v = value.trim()
  if (kind === 'color') return /^(?:#[\da-f]{3,4}|#[\da-f]{6}|#[\da-f]{8}|(?:rgb|rgba|hsl|hsla|oklch)\([\d\s.,%+\-/]+\)|transparent|currentColor|black|white|red|green|blue|gray|grey)$/i.test(v)
  if (kind === 'length') return /^-?(?:\d+\.?\d*|\.\d+)(?:px|em|rem|%)$/i.test(v)
  // One family at a time: spaces beside a comma belong to either side, so a repeated group over the whole list backtracked exponentially.
  const list = v.endsWith(',') ? v.slice(0, -1) : v
  return list.split(',').every(part => family.test(part.trim()))
}
const tokens = ['--color-text-primary', '--color-text-secondary', '--color-background-secondary', '--color-border-primary', '--color-text-info'] as const
type Context = { styles?: { variables?: Record<string, unknown> }; safeAreaInsets?: Partial<Record<'top' | 'right' | 'bottom' | 'left', number>> }
export function applyHostTokens(context: Context | undefined): void {
  const style = document.documentElement.style
  const vars = context?.styles?.variables
  if (vars) for (const name of tokens) {
    if (!(name in vars)) continue
    const value = vars[name]
    if (safeCssValue(value, 'color')) style.setProperty(`--kn-${name.slice(2)}`, value.trim())
    else style.removeProperty(`--kn-${name.slice(2)}`)
  }
  if (vars) for (const family of ['sans', 'serif'] as const) {
    const name = `--font-${family}`
    if (!(name in vars)) continue
    const value = vars[name]
    if (safeCssValue(value, 'font')) style.setProperty(`--kn-font-${family}`, value.trim())
    else style.removeProperty(`--kn-font-${family}`)
  }
  if (context?.safeAreaInsets) for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const value = context.safeAreaInsets[side]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) style.setProperty(`--kn-safe-${side}`, `${value}px`)
    else style.removeProperty(`--kn-safe-${side}`)
  }
}
