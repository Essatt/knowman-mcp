export function estimate(text) {
  const bytes = Buffer.byteLength(text, 'utf8')
  return { bytes, tokens: Math.ceil(bytes / 4) }
}
export function passes(mcpTokens, cliTokens) { return mcpTokens - cliTokens <= Math.max(cliTokens * 0.1, 100) }
export function readResult(result) {
  if (result.structuredContent !== undefined) return result.structuredContent
  const text = (result.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('')
  return JSON.parse(text)
}
export async function callTool(call, name, args) {
  const result = await call(name, args)
  if (result.isError) throw new Error(`${name}: ${(result.content ?? []).filter(c => c.type === 'text').map(c => c.text).join(' ')}`)
  return result
}
