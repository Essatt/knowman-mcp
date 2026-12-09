import { parseResearchShow, parseResearchView } from './validate'
import { checks } from './contracts'
import { views } from './views'

type Name = keyof typeof views

export function route(payload: unknown): { kind: 'view'; name: Name; data: object } | { kind: 'empty' } | { kind: 'unsupported' } {
  try {
    // A show answer is the contract alone, with no view key.
    if (payload && typeof payload === 'object' && !('view' in payload)) {
      const show = parseResearchShow(payload)
      return show ? { kind: 'view', name: 'research', data: show } : { kind: 'empty' }
    }
    if (!payload || typeof payload !== 'object' || !('view' in payload) || typeof payload.view !== 'string' || !Object.hasOwn(views, payload.view)) return { kind: 'empty' }
    const name = payload.view as Name
    const data = name === 'research' ? parseResearchView(payload) : checks[name](payload) ? payload as object : null
    return data ? { kind: 'view', name, data } : { kind: 'empty' }
  } catch { return { kind: 'empty' } }
}
