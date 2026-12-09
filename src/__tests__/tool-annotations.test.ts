import { describe, expect, test } from 'bun:test'
import { STDIO_TOOL_DEFINITIONS, TOOL_DEFINITIONS } from '../tools'

describe('tool titles and annotations', () => {
  test('item reads advertise their transport-specific side effects', () => {
    const hosted = TOOL_DEFINITIONS.find((tool) => tool.name === 'kb_get_item')!.annotations
    const stdio = STDIO_TOOL_DEFINITIONS.find((tool) => tool.name === 'kb_get_item')!.annotations
    expect([hosted.readOnlyHint, hosted.openWorldHint]).toEqual([true, false])
    expect([stdio.readOnlyHint, stdio.openWorldHint]).toEqual([false, true])
    expect([stdio.destructiveHint, stdio.idempotentHint]).toEqual([true, false])
  })
  test.each(['kb_search', 'kb_recent'])('%s advertises stdio list processing only on stdio', (name) => {
    const hosted = TOOL_DEFINITIONS.find((tool) => tool.name === name)!.annotations
    const stdio = STDIO_TOOL_DEFINITIONS.find((tool) => tool.name === name)!.annotations
    expect([hosted.readOnlyHint, hosted.openWorldHint]).toEqual([true, false])
    expect([stdio.readOnlyHint, stdio.openWorldHint]).toEqual([false, true])
    expect([hosted.idempotentHint, stdio.idempotentHint]).toEqual([true, false])
    expect(STDIO_TOOL_DEFINITIONS.find((tool) => tool.name === name)!.description).toContain('Over stdio, listing items can trigger background processing that sends eligible RSS item text to KnowMan\'s AI provider and writes candidate memories.')
    expect(TOOL_DEFINITIONS.find((tool) => tool.name === name)!.description).not.toContain('Over stdio, listing items')
  })
  test('save is marked destructive', () => {
    expect(TOOL_DEFINITIONS.find((tool) => tool.name === 'kb_save')?.annotations.destructiveHint).toBe(true)
  })

  test('every tool has a non-empty title', () => {
    for (const tool of TOOL_DEFINITIONS) {
      expect(typeof tool.title).toBe('string')
      expect(tool.title.trim().length).toBeGreaterThan(0)
    }
  })

  test('every tool has boolean annotation fields', () => {
    const fields = [
      'readOnlyHint',
      'destructiveHint',
      'idempotentHint',
      'openWorldHint',
    ] as const

    for (const tool of TOOL_DEFINITIONS) {
      expect(tool.annotations).toBeDefined()
      for (const field of fields) {
        expect(typeof tool.annotations[field]).toBe('boolean')
      }
    }
  })

  test('only kb_save is not read-only', () => {
    expect(
      TOOL_DEFINITIONS.filter((tool) => !tool.annotations.readOnlyHint).map(
        (tool) => tool.name,
      ),
    ).toEqual(['kb_save'])
  })

  test('has exactly the ten expected tools', () => {
    expect(TOOL_DEFINITIONS.map((tool) => tool.name).sort()).toEqual(
      [
        'kb_search',
        'kb_taxonomy',
        'kb_get_items',
        'kb_highlights',
        'kb_ask',
        'kb_get_item',
        'kb_save',
        'kb_recent',
        'kb_memories',
        'kb_research',
      ].sort(),
    )
  })

  test('kb_research has read-only, non-destructive, closed-world annotations', () => {
    const research = TOOL_DEFINITIONS.find((tool) => tool.name === 'kb_research')
    expect(research?.annotations.readOnlyHint).toBe(true)
    expect(research?.annotations.destructiveHint).toBe(false)
    expect(research?.annotations.openWorldHint).toBe(false)
  })
})
