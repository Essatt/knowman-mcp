#!/usr/bin/env node
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { spawn } from 'node:child_process'
import { isDeepStrictEqual } from 'node:util'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve, dirname } from 'node:path'
import { startFixture } from './code-mode/fixture-server.mjs'
import { estimate, passes, readResult, callTool } from './code-mode/measure.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const reportPath = '/Users/esatbalkir/.local/share/kn-orch/qa/code-mode/report.json'
const receiptPath = '/Users/esatbalkir/.local/share/kn-orch/audit/mcp6codemode.result'
const files = ['packages/mcp/scripts/verify-code-mode.mjs', 'packages/mcp/scripts/code-mode/fixture-server.mjs', 'packages/mcp/scripts/code-mode/measure.mjs', 'packages/mcp/scripts/code-mode/selftest.test.ts']
const mode = process.argv[2]
if (!['--report', '--assert'].includes(mode)) { console.error('Use --report or --assert'); process.exit(2) }
const report = { mode, estimator: 'estimated tokens = ceil(UTF-8 bytes / 4)', cloudflare: 'Cloudflare codemode probe: NOT MEASURED', workflows: [], errors: [], files }
let fixture, transport
try {
  fixture = await startFixture()
  const env = { ...process.env, KNOWMAN_API_URL: fixture.url, KNOWMAN_API_KEY: 'fixture-dummy-key' }
  transport = new StdioClientTransport({ command: process.execPath, args: [resolve(root, 'dist/index.js')], env, stderr: 'pipe' })
  let stderr = ''
  transport.stderr?.on('data', chunk => { stderr += chunk.toString() })
  const pending = new Map()
  let seq = 0
  transport.onmessage = message => {
    const p = pending.get(message.id)
    if (!p) return
    pending.delete(message.id); clearTimeout(p.timer)
    message.error ? p.reject(new Error(JSON.stringify(message.error))) : p.resolve(message.result)
  }
  transport.onclose = () => { for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error(`stdio server closed: ${stderr}`)) }; pending.clear() }
  await transport.start()
  const rpc = (method, params) => new Promise((resolvePromise, reject) => {
    const id = ++seq
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`stdio timeout ${method}: ${stderr}`)) }, 15000)
    pending.set(id, { resolve: resolvePromise, reject, timer })
    transport.send({ jsonrpc: '2.0', id, method, params }).catch(error => { clearTimeout(timer); pending.delete(id); reject(error) })
  })
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'code-mode-proof', version: '1.0.0' } })
  await transport.send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} })
  const catalog = await rpc('tools/list', {})
  const catalogText = (init.instructions ?? '') + JSON.stringify(catalog)
  report.catalog = estimate(catalogText)
  const mcp = (name, args) => callTool((n, a) => rpc('tools/call', { name: n, arguments: a }), name, args)
  async function cli(name, args) {
    // CLI flags are derived from the input schema: camelCase becomes kebab case;
    // underscores remain underscores and array values are comma-separated.
    const argv = [name, ...Object.entries(args).flatMap(([key, value]) => [`--${key.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`, Array.isArray(value) ? value.join(',') : String(value)]), '--format', 'json']
    const result = await new Promise((resolvePromise, reject) => {
      const child = spawn(process.execPath, [resolve(root, 'dist/cli.js'), ...argv], { env, stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = '', error = ''
      child.stdout.on('data', c => { stdout += c }); child.stderr.on('data', c => { error += c })
      child.on('error', reject); child.on('close', code => code === 0 ? resolvePromise({ stdout, argv }) : reject(new Error(`CLI ${name} exit ${code}: ${error}`)))
    })
    return { ...result, data: JSON.parse(result.stdout) }
  }
  const searchArgs = { query: 'agents', limit: 10 }
  const searchMcp = readResult(await mcp('kb_search', searchArgs))
  const searchCli = (await cli('kb_search', searchArgs)).data
  async function citations(side, search) {
    const ids = search.items.slice(0, 5).map(item => item.id)
    if (ids.length !== 5 || new Set(ids).size !== 5) throw new Error(`${side}: search did not return five distinct ids`)
    const data = side === 'MCP' ? readResult(await mcp('kb_get_items', { ids, content: 'excerpt' })) : (await cli('kb_get_items', { ids, content: 'excerpt' })).data
    if (data.items.length !== 5 || data.missing.length) throw new Error(`${side}: incomplete batch read`)
    return data.items.map((item, i) => {
      if (!ids.includes(item.id) || typeof item.content !== 'string' || !item.content.length) throw new Error(`${side}: invalid citation source`)
      const quote = item.content.slice(0, 160)
      if (!item.content.startsWith(quote)) throw new Error(`${side}: quote is not a prefix`)
      return { n: i + 1, title: item.title, url: item.url, quote }
    })
  }
  const mc = await citations('MCP', searchMcp), cc = await citations('CLI', searchCli)
  report.composition = { pass: isDeepStrictEqual(mc, cc), mcp: mc, cli: cc }
  if (!report.composition.pass) report.errors.push('composition citation lists differ')
  const ids = searchMcp.items.slice(0, 5).map(item => item.id)
  const workflows = [
    ['search', 'kb_search', searchArgs],
    ['cited answer', 'kb_research', { question: 'What do we know about agents?', max_passages: 8 }],
    ['recent', 'kb_recent', { limit: 10 }],
    ['multi-item inspection', 'kb_get_items', { ids, content: 'excerpt' }],
    ['explicit full read', 'kb_get_items', { ids: [ids[0]], content: 'full' }],
    ['save', 'kb_save', { url: 'https://example.com/fixture-save' }],
  ]
  for (const [label, name, args] of workflows) {
    try {
      const before = fixture.requests.length
      const m = await mcp(name, args)
      const middle = fixture.requests.length
      const c = await cli(name, args)
      const after = fixture.requests.length
      const data = readResult(m)
      const evidence = isDeepStrictEqual(data, c.data)
      const creates = list => list.filter(r => r.method === 'POST' && r.path === '/api/v1/items')
      const a = creates(fixture.requests.slice(before, middle)), b = creates(fixture.requests.slice(middle, after))
      const write = name !== 'kb_save' || (a.length === 1 && b.length === 1 && isDeepStrictEqual(a[0].body, b[0].body))
      const cliText = c.argv.join(' ') + c.stdout
      const callText = JSON.stringify(args)
      const resultText = (m.content ?? []).filter(part => part.type === 'text').map(part => part.text).join('')
      const textOnly = callText + resultText
      const both = textOnly + (m.structuredContent === undefined ? '' : JSON.stringify(m.structuredContent))
      const row = { workflow: label, cliWarm: estimate(cliText), cliCold: estimate(cliText), mcpWarmText: estimate(textOnly), mcpWarmBoth: estimate(both), mcpColdText: estimate(textOnly + catalogText), mcpColdBoth: estimate(both + catalogText), evidence, ...(evidence ? {} : { mcpData: data, cliData: c.data }), write, createRequests: name === 'kb_save' ? { mcp: a, cli: b } : undefined }
      row.overheadTokens = row.mcpWarmBoth.tokens - row.cliWarm.tokens
      row.thresholdPass = passes(row.mcpWarmBoth.tokens, row.cliWarm.tokens)
      report.workflows.push(row)
      if (!evidence) report.errors.push(`${label}: MCP data differs from CLI JSON`)
      if (!write) report.errors.push(`${label}: create requests differ or counts are not one per side`)
      if (mode === '--assert' && !row.thresholdPass) report.errors.push(`${label}: overhead threshold exceeded`)
    } catch (error) { report.errors.push(`${label}: ${error.message}`) }
  }
} catch (error) { report.errors.push(`harness: ${error.stack ?? error.message}`) }
finally {
  if (transport) await transport.close().catch(() => {})
  if (fixture) await fixture.close().catch(() => {})
}
const status = report.errors.length || report.workflows.length !== 6 ? 'INCOMPLETE' : 'DONE'
const fmt = value => `${value.bytes} bytes / ${value.tokens} estimated tokens`
const lines = [`STATUS: ${status}`, report.estimator, report.cloudflare, `Catalog (instructions + tools/list): ${report.catalog ? fmt(report.catalog) : 'NOT MEASURED'}`]
for (const row of report.workflows) lines.push(`${row.workflow}: CLI cold/warm ${fmt(row.cliWarm)}; MCP text cold ${fmt(row.mcpColdText)}, warm ${fmt(row.mcpWarmText)}; MCP both cold ${fmt(row.mcpColdBoth)}, warm ${fmt(row.mcpWarmBoth)}; overhead ${row.overheadTokens} tokens: ${row.thresholdPass ? 'PASS' : 'FAIL'}; evidence ${row.evidence ? 'PASS' : 'FAIL'}; write ${row.write ? 'PASS' : 'FAIL'}`)
lines.push(`Composition: ${report.composition?.pass ? 'PASS' : 'FAIL / NOT MEASURED'}`, `Errors: ${report.errors.length ? report.errors.join('; ') : 'none'}`, `Files created: ${files.join(', ')}`, `Skipped: Cloudflare codemode package is not installed; ${mode === '--report' ? 'no threshold enforcement in --report mode' : 'no other checks skipped'}.`)
for (const path of [reportPath, receiptPath]) await mkdir(dirname(path), { recursive: true })
await writeFile(reportPath, JSON.stringify({ status, ...report }, null, 2) + '\n')
await writeFile(receiptPath, lines.join('\n') + '\n')
console.log(lines.join('\n'))
if (status !== 'DONE') process.exitCode = 1
