#!/usr/bin/env bun

import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import type { Transport as ModernTransport } from '@modelcontextprotocol/server'
import { McpServer as LegacyMcpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Transport as LegacyTransport } from '@modelcontextprotocol/sdk/shared/transport.js'
import pkg from '../package.json' with { type: 'json' }
import { authFilePath, readAuthFile, resolveCredentials } from './auth-file'
import { createClient } from './client'
import { redactSecret } from './redact'
import { STDIO_TOOL_DEFINITIONS } from './tools'
import { KNOWMAN_SERVER_INSTRUCTIONS } from './instructions'
import { registerKnowmanTools, registerKnowmanToolsModern, toolResultFor } from './register'
import { createSkillsExtension } from './skills'
import { registerStdioResourceReader } from './item-resources'

// KNOWMAN_API_KEY wins; otherwise the credential `knowman login` saved is used, so a CLI
// sign-in unlocks this server without a second one. The key itself is never logged. The file is
// not opened at all when an env key exists, and a present-but-unsafe file (loose, foreign-owned,
// symlinked...) is refused with the reason instead of silently ignored.
let storedAuth: ReturnType<typeof readAuthFile> = null
if (!process.env.KNOWMAN_API_KEY) {
  try {
    storedAuth = readAuthFile(authFilePath(process.env))
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    console.error(`Saved login not used: ${reason} Run "npx -p @knowman/mcp knowman login" again or set KNOWMAN_API_KEY.`)
    process.exit(1)
  }
}
const credentials = resolveCredentials({
  env: process.env,
  stored: storedAuth,
})

if (credentials === null) {
  console.error('KNOWMAN_API_KEY is required (or run "npx -p @knowman/mcp knowman login" once)')
  process.exit(1)
}

const debug =
  process.env.KNOWMAN_MCP_DEBUG === '1'
    ? (message: string) => console.error(`[knowman-mcp] ${message}`)
    : () => undefined

const clientConfig = {
  apiUrl: credentials.apiUrl,
  apiKey: credentials.apiKey,
  userAgent: `knowman-mcp/${pkg.version}`,
  debug,
}
debug(`credentials from ${credentials.source}`)

serveStdio(({ era }) => {
  if (era === 'legacy') {
    const legacy = new LegacyMcpServer(
      { name: 'knowman', version: pkg.version },
      { instructions: KNOWMAN_SERVER_INSTRUCTIONS, maxToolInputElements: 256 },
    )
    registerKnowmanTools(legacy, STDIO_TOOL_DEFINITIONS, async (definition, args) => {
      try {
        const result = await definition.run(createClient({ ...clientConfig, toolName: definition.name }), args)
        return toolResultFor(definition, result, { prettyJson: true })
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: redactSecret(error instanceof Error ? error.message : String(error), clientConfig.apiKey) }] }
      }
    })
    // v2 owns era selection; its connection channel implements the same transport contract used by the pinned v1 server.
    return {
      connect: (channel: ModernTransport) => legacy.connect(channel as unknown as LegacyTransport),
      close: () => legacy.close(),
    } as unknown as McpServer
  }
  const server = new McpServer(
    { name: 'knowman', version: pkg.version },
    { instructions: KNOWMAN_SERVER_INSTRUCTIONS, maxToolInputElements: 256, capabilities: { resources: {} } },
  )
  if (era === 'modern') {
    createSkillsExtension().attach(server)
    registerStdioResourceReader(server, clientConfig)
    delete server.server.getCapabilities().resources?.listChanged
  }
  registerKnowmanToolsModern(server, STDIO_TOOL_DEFINITIONS, async (definition, args) => {
    try {
      const result = await definition.run(createClient({ ...clientConfig, toolName: definition.name }), args)
      return toolResultFor(definition, result, { prettyJson: true, modernStdio: era === 'modern' })
    } catch (error) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: redactSecret(error instanceof Error ? error.message : String(error), clientConfig.apiKey) }],
      }
    }
  })
  return server
}, { legacy: 'serve' })
