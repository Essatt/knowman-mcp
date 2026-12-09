/// <reference path="./markdown.d.ts" />
import { skillEntry, SkillsExtension } from '@modelcontextprotocol/server/ext/skills'
import { McpServer, ProtocolError, ProtocolErrorCode, type ReadResourceRequest, type ServerContext } from '@modelcontextprotocol/server'
import researchIngestion from '../skills/knowman-research-ingestion/SKILL.md' with { type: 'text' }
import librarySynthesis from '../skills/knowman-library-synthesis/SKILL.md' with { type: 'text' }
import citationVerification from '../skills/knowman-citation-verification/SKILL.md' with { type: 'text' }

const sources = [
  ['knowman-research-ingestion', researchIngestion],
  ['knowman-library-synthesis', librarySynthesis],
  ['knowman-citation-verification', citationVerification],
] as const

export const SKILL_NOT_FOUND = 'Skill not found'

export interface BundledSkill {
  name: string
  uri: string
  description: string
  content: string
  frontmatter: { name: string; description: string }
  resources: Array<{ uri: string; digest: string; size: number }>
}

async function entry(name: string, content: string): Promise<BundledSkill> {
  const entry = await skillEntry(name, { 'SKILL.md': content })
  const description = entry.frontmatter.description
  if (entry.frontmatter.name !== name || !description) throw new Error(`Invalid bundled skill frontmatter: ${name}`)
  if (entry.resources === 'dynamic') throw new Error(`Bundled skill has dynamic resources: ${name}`)
  return {
    name,
    uri: entry.uri,
    description,
    content,
    frontmatter: entry.frontmatter,
    resources: entry.resources,
  }
}

export const SKILLS = await Promise.all(sources.map(([name, content]) => entry(name, content)))

const byUri = new Map(SKILLS.map((skill) => [skill.uri, skill]))

export function getSkill(uri: string): BundledSkill | undefined {
  return byUri.get(uri)
}

export function readSkill(uri: string): string {
  const skill = getSkill(uri)
  if (!skill) throw new Error(SKILL_NOT_FOUND)
  return skill.content
}

export function readBundledSkillResource(uri: string) {
  const skill = getSkill(uri)
  if (!skill || skill.uri !== uri) return undefined
  return { contents: [{ uri: skill.uri, mimeType: 'text/markdown', text: skill.content }], ttlMs: 300000, cacheScope: 'public' as const }
}

export function listSkillResources(): Array<{ uri: string; name: string; description: string; mimeType: string }> {
  return SKILLS.map(({ uri, name, description }) => ({ uri, name, description, mimeType: 'text/markdown' }))
}

export function createSkillsExtension(): SkillsExtension {
  return new SkillsExtension({
    cacheHint: { ttlMs: 300000, cacheScope: 'public' },
    source: {
      async list() { return { skills: SKILLS.map(({ uri, frontmatter, resources }) => ({ uri, frontmatter, resources })) } },
      async get(uri) {
        const skill = getSkill(uri)
        if (!skill || skill.uri !== uri) throw new ProtocolError(ProtocolErrorCode.InvalidParams, SKILL_NOT_FOUND)
        return { uri: skill.uri, frontmatter: skill.frontmatter, resources: skill.resources }
      },
      async read(uri) {
        const skill = getSkill(uri)
        return skill ? { text: skill.content, mimeType: 'text/markdown' } : undefined
      },
      async listResources() { return listSkillResources() },
    },
  })
}

export function registerSkillReadHandler(server: McpServer): void {
  server.server.setRequestHandler('resources/read', async ({ params }: ReadResourceRequest, _ctx: ServerContext) => {
    const result = readBundledSkillResource(params.uri)
    if (!result) throw new ProtocolError(ProtocolErrorCode.InvalidParams, SKILL_NOT_FOUND)
    return result
  })
}
