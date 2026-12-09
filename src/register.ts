// One registration path for the stdio server (index.ts) and the hosted route
// (packages/api/src/routes/mcp-remote.ts), so both expose the same title,
// description, annotations, input schema, output schema and result shape.
import type { z } from 'zod'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import type { McpServer as LegacyMcpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { McpServer as ModernMcpServer, ServerContext } from '@modelcontextprotocol/server'
import { structuredContentFor } from './structured-content'
import type { TOOL_DEFINITIONS } from './tools'

export type KnowmanToolDefinition = (typeof TOOL_DEFINITIONS)[number]

export interface KnowmanToolResult {
  [key: string]: unknown
  content: [{ type: 'text'; text: string }, ...Array<{ type: 'resource_link'; uri: string; name: string; mimeType: string }>]
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

/**
 * Text + structuredContent for one tool result. Tools with `formatText` get a
 * compact text fallback; the older tools keep their JSON text unchanged.
 */
export function toolResultFor(
  def: KnowmanToolDefinition,
  data: unknown,
  options: { prettyJson?: boolean; modernStdio?: boolean } = {},
): KnowmanToolResult {
  const text = def.formatText
    ? def.formatText(data)
    : options.prettyJson
      ? JSON.stringify(data, null, 2)
      : JSON.stringify(data)
  const item = data as { id?: unknown; truncated?: unknown } | null
  const uri = options.modernStdio && def.name === 'kb_get_item' && item?.truncated === true && typeof item.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(item.id)
    ? `knowman://items/${item.id}/content` : undefined
  const structuredContent = uri ? { ...(data as Record<string, unknown>), resourceUri: uri } : structuredContentFor(def.name, data)
  return {
    content: [{ type: 'text', text }, ...(uri ? [{ type: 'resource_link' as const, uri, name: 'item-content', mimeType: 'text/plain' }] : [])],
    ...(structuredContent ? { structuredContent } : {}),
  }
}

export function registerKnowmanTools(
  server: LegacyMcpServer,
  defs: readonly KnowmanToolDefinition[],
  call: (def: KnowmanToolDefinition, args: Record<string, unknown>, signal: AbortSignal) => Promise<KnowmanToolResult>,
  metadata?: (def: KnowmanToolDefinition) => Record<string, unknown>,
  options?: { onToolError: (error: unknown) => KnowmanToolResult },
): void {
  for (const def of defs) {
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: (def.inputSchema as z.AnyZodObject).shape,
        // The whole schema, not its shape: `.passthrough()` lives on the object,
        // and the SDK lists and validates a ZodObject the same way.
        ...(def.outputSchema ? { outputSchema: def.outputSchema } : {}),
        annotations: def.annotations,
        ...(metadata ? { _meta: metadata(def) } : {}),
      },
      async (args: Record<string, unknown>, extra: { signal: AbortSignal }) => {
        if (!options) return call(def, args, extra.signal)
        try {
          return await call(def, args, extra.signal)
        } catch (error) {
          return options.onToolError(error)
        }
      },
    )
  }
}

export function schemaBridge(schema: z.AnyZodObject) {
  return { '~standard': {
    version: 1 as const,
    vendor: 'knowman-zod3',
    validate(value: unknown) {
      const result = schema.safeParse(value)
      return result.success ? { value: result.data } : { issues: result.error.issues }
    },
    jsonSchema: {
      input: () => toJsonSchemaCompat(schema, { pipeStrategy: 'input' }),
      output: () => toJsonSchemaCompat(schema, { pipeStrategy: 'output' }),
    },
  } }
}

export function registerKnowmanToolsModern(
  server: ModernMcpServer,
  defs: readonly KnowmanToolDefinition[],
  call: (def: KnowmanToolDefinition, args: Record<string, unknown>, signal: AbortSignal) => Promise<KnowmanToolResult>,
): void {
  for (const def of defs) {
    server.registerTool(def.name, {
      title: def.title,
      description: def.description,
      inputSchema: schemaBridge(def.inputSchema),
      ...(def.outputSchema ? { outputSchema: schemaBridge(def.outputSchema) } : {}),
      annotations: def.annotations,
    }, (args: unknown, ctx: ServerContext) => call(def, args as Record<string, unknown>, ctx.mcpReq.signal))
  }
}
