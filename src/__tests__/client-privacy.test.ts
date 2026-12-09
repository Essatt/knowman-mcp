import { expect, test } from 'bun:test'
import { createClient } from '../client'

test('debug output excludes request URLs, queries, and item identifiers', async () => {
  const messages: string[] = []
  const client = createClient({
    apiUrl: 'https://example.test', apiKey: 'private-token', userAgent: 'test',
    debug: (message) => messages.push(message),
    fetch: (async () => Response.json({ success: true, data: {} })) as unknown as typeof fetch,
  })
  await client.search({ query: 'private-search', limit: 1 })
  await client.getItem('private-item', { includeContent: false })
  expect(messages.length).toBeGreaterThan(0)
  for (const message of messages) {
    expect(message).not.toContain('private-search')
    expect(message).not.toContain('private-item')
    expect(message).not.toContain('example.test')
    expect(message).not.toContain('private-token')
  }
})
