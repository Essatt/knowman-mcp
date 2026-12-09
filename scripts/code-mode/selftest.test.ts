import { describe, expect, test } from 'bun:test'
import { estimate, passes, readResult, callTool } from './measure.mjs'
import { startFixture } from './fixture-server.mjs'

describe('code mode measurement', () => {
  test('estimates UTF-8 bytes and rounds up', () => {
    expect(estimate('ééa')).toEqual({ bytes: 5, tokens: 2 })
  })
  test('threshold includes both boundaries', () => {
    expect(passes(1100, 1000)).toBe(true)
    expect(passes(1101, 1000)).toBe(false)
    expect(passes(150, 50)).toBe(true)
    expect(passes(151, 50)).toBe(false)
    expect(passes(2200, 2000)).toBe(true)
    expect(passes(2201, 2000)).toBe(false)
  })
  test('reads JSON text if structured content is absent', () => {
    expect(readResult({ content: [{ type: 'text', text: '{"x":1}' }] })).toEqual({ x: 1 })
  })
  test('reports a failing call without retry', async () => {
    let calls = 0
    await expect(callTool(async () => { calls++; return { isError: true, content: [{ type: 'text', text: 'bad' }] } }, 'x', {})).rejects.toThrow('bad')
    expect(calls).toBe(1)
  })
  test('fixture serves all paths, records creates, and rejects unknown paths', async () => {
    const fixture = await startFixture()
    try {
      for (const path of ['/api/v1/items', '/api/v1/search', '/api/v1/items/details', '/api/v1/items/count', '/api/v1/items/facets', '/api/v1/items/01000000-0000-4000-8000-000000000001', '/api/v1/highlights']) {
        const response = await fetch(fixture.url + path)
        expect(response.status).toBe(200)
        const json = await response.json()
        expect(json.success).toBe(true)
        if (path === '/api/v1/search') expect(json.data).toMatchObject({ hits: expect.any(Array), totalHits: 10 })
        if (path === '/api/v1/items' || path === '/api/v1/items/details') expect(json.data.items).toHaveLength(10)
        if (path === '/api/v1/items/count') expect(json.data.count).toBe(10)
        if (path === '/api/v1/items/facets') expect(json.data).toMatchObject({ tags: [], folders: [] })
        if (path === '/api/v1/highlights') expect(json.data.highlights).toEqual([])
        if (path.endsWith('000000000001')) expect(json.data.id).toBe('01000000-0000-4000-8000-000000000001')
      }
      for (const [method, path] of [['POST', '/api/v1/research'], ['POST', '/api/v1/items'], ['PATCH', '/api/v1/items/01000000-0000-4000-8000-000000000001'], ['POST', '/api/v1/items/01000000-0000-4000-8000-000000000001/kb-member']]) {
        const response = await fetch(fixture.url + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://example.com/new' }) })
        expect(response.status).toBe(200)
        const json = await response.json()
        if (path.endsWith('/research')) expect(json.data).toMatchObject({ coverage: 'strong', memories: [], passages: expect.any(Array) })
        if (path === '/api/v1/items') expect(json.data).toMatchObject({ duplicate: false, outcome: 'created' })
        if (method === 'PATCH' || path.endsWith('/kb-member')) expect(json.data).toEqual({ updated: true })
      }
      expect(fixture.requests.filter((r: any) => r.method === 'POST' && r.path === '/api/v1/items')[0].body).toEqual({ url: 'https://example.com/new' })
      expect((await fetch(fixture.url + '/unknown')).status).toBe(404)
    } finally { await fixture.close() }
  })
})
