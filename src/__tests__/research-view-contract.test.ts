import { expect, test } from 'bun:test'
import { viewOf } from '../views'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BOARD_COPY, BOARD_MARK_KINDS, BOARD_TOKEN_STATES } from '../view-constants'

test('routes only valid versioned research views', () => {
  const view = { view: 'research', v: 1, coverage: 'none', memories: [], passages: [] }
  expect(viewOf(view)).toBe('research')
  expect(viewOf({ ...view, v: 2 })).toBeUndefined()
  expect(viewOf({ ...view, extra: true })).toBeUndefined()
  expect(viewOf({ ...view, answer: [{ type: 'mark', kind: 'source', text: 'x', citation: 1 }] })).toBeUndefined()
  expect(viewOf({ ...view, answer: [{ type: 'mark', kind: 'memory', text: 'x', memoryId: 'm', paragraphId: 'missing' }] })).toBeUndefined()
})

test('board constants are present in the design source', () => {
  const board = readFileSync(new URL('../../../../docs/design/chat-apps-living-text/board/ChatV4Ink.dc.html', import.meta.url), 'utf8')
  for (const value of [...Object.values(BOARD_COPY), ...BOARD_MARK_KINDS, ...BOARD_TOKEN_STATES]) {
    if (!value.includes('{')) expect(board).toContain(value)
  }
})

test('board suggestion copy includes the empty library prompt', () => {
  expect(Object.values(BOARD_COPY)).toContain('Try it with one link you liked this week.')
})

test('every literal board suggestion is inventoried', () => {
  const board = readFileSync(new URL('../../../../docs/design/chat-apps-living-text/board/ChatV4Ink.dc.html', import.meta.url), 'utf8')
  const component = board.slice(board.indexOf('class Component extends DCLogic'))
  const suggestions = [...component.matchAll(/ghost\('([^']+)'/g)].map(match => match[1]!)
  expect(suggestions.length).toBe(8)
  const copy: readonly string[] = Object.values(BOARD_COPY)
  for (const suggestion of suggestions.filter(s => !/^(Remember|Move 4|Tag 3)/.test(s))) expect(copy).toContain(suggestion)
})

test('board transition templates are independently extracted and mutations are detected', async () => {
  const board = readFileSync(new URL('../../../../docs/design/chat-apps-living-text/board/ChatV4Ink.dc.html', import.meta.url), 'utf8')
  const component = board.slice(board.indexOf('class Component extends DCLogic'))
  const cases: [RegExp, (s: string) => string][] = [
    [/Remember that you chose [^']+\?/, s => s.replace('per-resolution pricing', '{choice}')],
    [/Remember: per-resolution pricing/, s => s.replace('per-resolution pricing', '{memory}')],
    [/already saved, since [^']+ highlights/, s => s.replace('14 March', '{date}').replace('2 highlights', '{count} highlights')],
    [/Updated ' \+ CHK\(14\) \+ ', your 2 highlights stayed/, s => s.replace("' + CHK(14) + '", '{check}').replace('2 highlights', '{count} highlights')],
    [/Remembered: <span class="pn"[^>]*>per-resolution pricing<\/span>/, s => s.replace(/<span[^>]*>per-resolution pricing<\/span>/, '{memory}')],
    [/Remembered: you chose <span class="pn"[^>]*>per-resolution pricing<\/span>' \+ PEN \+ ', 22 Nov/, s => s.replace(/<span[^>]*>per-resolution pricing<\/span>' \+ PEN \+ '/, '{choice}').replace('22 Nov', '{date}')],
    [/New saves from ' \+ src \+ ' go to ' \+ dest \+ '\./, s => s.replace("' + src + '", '{source}').replace("' + dest + '", '{folder}')],
    [/Move 4 saves about agents into Research › Agents\?/, s => s.replace('4', '{count}').replace('agents', '{topic}').replace('Research › Agents', '{folder}')],
    [/Moved 4 saves into Research › Agents /, s => s.replace('4', '{count}').replace('Research › Agents', '{folder}')],
    [/Tag 3 OpenAI posts about cost as “Pricing”\?/, s => s.replace('3', '{count}').replace('OpenAI', '{source}').replace('cost', '{topic}').replace('Pricing', '{tag}')],
    [/Tagged 3 posts “Pricing” /, s => s.replace('3', '{count}').replace('Pricing', '{tag}')],
    [/OK, left where they are\./, s => s], [/OK, no tags added\./, s => s],
    [/OK, I won’t remember it\./, s => s], [/Second copy saved /, s => s],
    [/Rule on /, s => s], [/Turn off/, s => s], [/OK, the rule stays a draft\./, s => s],
  ]
  const extracted = cases.map(([pattern, normalize]) => { const match = component.match(pattern); expect(match).not.toBeNull(); return normalize(match![0]) })
  const missing = (values: readonly string[]) => extracted.filter(value => !values.includes(value))
  const inventory: readonly string[] = Object.values(BOARD_COPY)
  expect(missing(inventory)).toEqual([])
  expect(missing(inventory.filter(value => value !== extracted[0]!))).toEqual([extracted[0]!])
  expect(inventory.some(value => /per-resolution pricing|14 March|Research › Agents|OpenAI posts|“Pricing”/.test(value))).toBe(false)
  const scratch = mkdtempSync(join(tmpdir(), 'mcp-board-'))
  try {
    const original = readFileSync(new URL('../view-constants.ts', import.meta.url), 'utf8')
    const changed = original.replace(extracted[0]!, 'mutated template')
    expect(changed).not.toBe(original)
    const path = join(scratch, 'view-constants.ts')
    writeFileSync(path, changed)
    const mutated = await import(path)
    expect(missing(Object.values(mutated.BOARD_COPY) as string[])).toContain(extracted[0]!)
  } finally { rmSync(scratch, { recursive: true, force: true }) }
})

test('board action and suggestion literals are independently inventoried', () => {
  const board = readFileSync(new URL('../../../../docs/design/chat-apps-living-text/board/ChatV4Ink.dc.html', import.meta.url), 'utf8')
  const component = board.slice(board.indexOf('class Component extends DCLogic'))
  expect(component.length).toBeGreaterThan(1000)
  // This one action is the board's example question, not reusable UI copy.
  const literals = [...component.matchAll(/\b(?:ac|ghost)\('([^']+)'/g)].map(match => match[1]!).filter(value => value !== 'Freemium or a free trial?')
  expect(literals.length).toBeGreaterThan(20)
  const inventory: readonly string[] = Object.values(BOARD_COPY)
  for (const literal of literals.filter(s => !/^(See all 14|Remember: per-resolution pricing|Remember that you chose|Move 4 saves|Tag 3 OpenAI)/.test(s))) expect(inventory).toContain(literal)
})

test('board copy includes reusable conflict and reader labels', () => {
  const values: readonly string[] = Object.values(BOARD_COPY)
  for (const value of ['Newer ', 'Older, ', ' in the reader', 'Saved']) {
    expect(values).toContain(value)
  }
})
