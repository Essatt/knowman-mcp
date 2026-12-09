import { createServer } from 'node:http'

export const items = Array.from({ length: 10 }, (_, i) => {
  const n = i + 1
  const id = `0${n.toString(16)}000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
  const content = `Evidence ${n}: ` + `Saved knowledge about agents and reliable software. `.repeat(15)
  return { id, url: `https://example.com/${id}`, title: `Title ${id}`, description: `Description of ${id}`, author: null, location: 'kb', status: 'unread', createdAt: '2026-06-01T00:00:00.000Z', updatedAt: '2026-06-02T00:00:00.000Z', trust: 'external', tags: [{ id: 't1', name: 'ai' }], host: 'example.com', content, contentLength: content.length, notes: null }
})

export async function startFixture() {
  const requests = []
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    let raw = ''
    for await (const chunk of req) raw += chunk
    let body
    try { body = raw ? JSON.parse(raw) : undefined } catch { res.writeHead(400).end(); return }
    requests.push({ method: req.method, path: url.pathname, body })
    const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean)
    const selected = ids.length ? items.filter(item => ids.includes(item.id)) : items
    let data
    if (req.method === 'GET' && url.pathname === '/api/v1/search') data = { hits: items, totalHits: items.length, offset: 0, limit: 25, hasMore: false }
    else if (req.method === 'GET' && url.pathname === '/api/v1/items') data = { items: selected, nextCursor: null, hasMore: false }
    else if (req.method === 'GET' && url.pathname === '/api/v1/items/details') data = { items: selected, missing: ids.filter(id => !items.some(item => item.id === id)) }
    else if (req.method === 'GET' && url.pathname === '/api/v1/items/count') data = { count: items.length }
    else if (req.method === 'GET' && url.pathname === '/api/v1/items/facets') data = { tags: [], folders: [], locations: [], sourceTypes: [] }
    else if (req.method === 'GET' && url.pathname === '/api/v1/highlights') data = { highlights: [], hasMore: false, nextCursor: null }
    else if (req.method === 'POST' && url.pathname === '/api/v1/research') data = { coverage: 'strong', memories: [], passages: items.slice(0, 8).map((item, i) => ({ itemId: item.id, title: item.title, url: item.url, savedAt: item.createdAt, score: 1 - i / 10, text: item.content, trust: 'external' })) }
    else if (req.method === 'POST' && url.pathname === '/api/v1/items') data = { item: { ...items[0], url: body?.url }, duplicate: false, outcome: 'created' }
    else if (req.method === 'GET' && /^\/api\/v1\/items\/[^/]+$/.test(url.pathname)) data = items.find(item => item.id === url.pathname.split('/').at(-1)) ?? items[0]
    else if (req.method === 'PATCH' && /^\/api\/v1\/items\/[^/]+$/.test(url.pathname)) data = { updated: true }
    else if (req.method === 'POST' && /^\/api\/v1\/items\/[^/]+\/kb-member$/.test(url.pathname)) data = { updated: true }
    else { res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ success: false, message: 'Unknown path' })); return }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ success: true, data }))
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return { url: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
}
