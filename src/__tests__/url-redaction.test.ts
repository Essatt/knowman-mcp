import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { redactApiUrl } from '../redact'
import { createClient } from '../client'

const buildDir = mkdtempSync(join(tmpdir(), 'knowman-url-redaction-'))
beforeAll(() => {
  const build = spawnSync('bun', ['build', 'src/index.ts', '--target=node', '--outfile', join(buildDir, 'index.js')], { encoding: 'utf8' })
  if (build.status !== 0) throw new Error(`Build failed: ${build.stderr}`)
})
afterAll(() => rmSync(buildDir, { recursive: true, force: true }))

test('redacts URL components and fails closed for invalid input', () => {
  expect(redactApiUrl('https://user:password@example.test/path?key=secret#fragment')).toBe('https://example.test/path')
  expect(redactApiUrl('not a url?key=secret')).toBe('[invalid API URL]')
})

test('network errors cannot echo an API URL embedded in an exception', async () => {
  const apiUrl = 'https://user:synthetic_network_secret@example.test/path'
  const client = createClient({
    apiUrl, apiKey: 'key', userAgent: 'test',
    fetch: (async () => { throw new Error(`failed ${apiUrl}?token=synthetic_network_secret`) }) as unknown as typeof fetch,
  })
  try {
    await client.request('GET', '/items')
    throw new Error('Expected a network error')
  } catch (error) {
    expect(String(error)).toContain('https://example.test/path/items')
    expect(String(error)).not.toContain('synthetic_network_secret')
    expect(String(error)).not.toContain('user:')
  }
})

describe('unsafe API URL startup', () => {
  for (const entry of ['source', 'built']) {
    for (const kind of ['query', 'userinfo', 'fragment', 'invalid']) {
      test(`${entry} rejects ${kind} without outputting secrets or making requests`, async () => {
        let requests = 0
        const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch() { requests++; return new Response('unexpected') } })
        const host = `127.0.0.1:${server.port}`
        const secret = `synthetic_${kind}_secret`
        const apiUrl = kind === 'query' ? `http://${host}/path?key=${secret}`
          : kind === 'userinfo' ? `http://${secret}:password@${host}/path`
            : kind === 'fragment' ? `http://${host}/path#${secret}` : `not a url?key=${secret}`
        try {
          const child = spawn(entry === 'source' ? 'bun' : 'node', [entry === 'source' ? 'src/index.ts' : join(buildDir, 'index.js')], {
            env: { ...process.env, KNOWMAN_API_KEY: 'synthetic_api_key', KNOWMAN_API_URL: apiUrl, KNOWMAN_MCP_DEBUG: '1' },
            stdio: ['ignore', 'pipe', 'pipe'],
          })
          let output = ''
          child.stdout.on('data', (chunk) => { output += chunk })
          child.stderr.on('data', (chunk) => { output += chunk })
          const status = await new Promise<number | null>((resolve, reject) => {
            child.on('error', reject)
            child.on('close', resolve)
          })
          expect(typeof status).toBe('number')
          expect(status).not.toBe(0)
          expect(output).not.toContain(secret)
          expect(requests).toBe(0)
        } finally {
          server.stop(true)
        }
      })
    }
  }
})
