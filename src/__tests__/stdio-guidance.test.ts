import { expect, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { HIGHLIGHTS_DENIED_MESSAGE } from '../search-tools'

async function call(scenario: string, name: string, args: Record<string, unknown>): Promise<string> {
  const client = new Client({ name: 'guidance-test', version: '1.0.0' })
  const transport = new StdioClientTransport({ command: process.execPath, args: ['src/__tests__/stdio-guidance-fixture.ts'], env: { ...process.env, GUIDANCE_SCENARIO: scenario } })
  await client.connect(transport)
  try {
    const result = await client.callTool({ name, arguments: args })
    expect(result.isError).toBe(true)
    return (result.content as Array<{ text: string }>)[0]!.text
  } finally { await client.close() }
}

test.each(['publishedAt', 'readAt', 'readingTime'])('stdio preserves exact-mode sort guidance for %s', async (sort) => {
  expect(await call('sort', 'kb_search', { query: 'cats', sort })).toBe(`sort ${sort} works only in mode exact; ranked modes (keyword, semantic, hybrid) are ordered by relevance.`)
})
test('stdio preserves the recent scan limit guidance', async () => {
  expect(await call('scan', 'kb_recent', { offset: 1000, limit: 1 })).toBe('paging stopped at the scan bound before the requested offset and limit could be reached; narrow the filters or lower offset')
})
test('stdio preserves key rejection and original retry delay', async () => {
  expect(await call('unauthorized', 'kb_recent', {})).toBe('KnowMan API key rejected')
  expect(await call('throttle', 'kb_recent', {})).toBe('rate limited, retry in 1e+24 s')
})
test('stdio preserves cursor restart guidance', async () => {
  const cursor = Buffer.from(JSON.stringify({ v: 1, t: 'kb_search', h: 'hash', b: 'another-account' })).toString('base64url')
  expect(await call('cursor', 'kb_search', { query: 'cats', cursor })).toBe('Invalid cursor for this account; restart without a cursor.')
})
test('stdio preserves highlight guidance and passes through unexpected errors', async () => {
  expect(await call('highlight', 'kb_highlights', {})).toBe(HIGHLIGHTS_DENIED_MESSAGE)
  expect(await call('private', 'kb_recent', {})).toBe('private data sentinel')
})
test.each([
  ['project', 'kb_memories', { project: 'not-a-uuid' }, 'project must be a project id (UUID); name lookup is not available in this API version'],
  ['timeout', 'kb_recent', {}, 'KnowMan API did not answer within 30 s'],
  ['malformed', 'kb_recent', {}, 'KnowMan API returned a malformed response (200)'],
] as const)('stdio retains origin/main guidance for %s', async (scenario, name, args, message) => {
  expect(await call(scenario, name, args)).toBe(message)
})
