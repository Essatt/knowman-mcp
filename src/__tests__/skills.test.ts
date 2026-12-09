import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SKILLS, getSkill, listSkillResources, readSkill } from '../skills'

const root = join(import.meta.dir, '../../skills')
const names = [
  'knowman-research-ingestion',
  'knowman-library-synthesis',
  'knowman-citation-verification',
]

describe('bundled KnowMan skills', () => {
  it('has exactly three skills in stable URI order', () => {
    expect(SKILLS.map(({ uri }) => uri)).toEqual(names.map((name) => `skill://${name}/SKILL.md`))
    expect(listSkillResources().map(({ uri }) => uri)).toEqual(SKILLS.map(({ uri }) => uri))
  })

  it('publishes frontmatter and file manifests that match the bundled bytes', () => {
    for (const entry of SKILLS) {
      const bytes = readFileSync(join(root, entry.name, 'SKILL.md'))
      expect(entry.content).toBe(bytes.toString('utf8'))
      expect(entry.resources).toEqual([{
        uri: entry.uri,
        digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
        size: bytes.byteLength,
      }])
      const frontmatter = entry.content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1]
      expect(frontmatter).toContain(`name: ${entry.name}`)
      expect(frontmatter).toMatch(/^description: .+$/m)
      expect(entry.description.trim().length).toBeGreaterThan(0)
    }
  })

  it('parses and validates every SKILL.md frontmatter against its folder', () => {
    for (const name of names) {
      const content = readFileSync(join(root, name, 'SKILL.md'), 'utf8')
      const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1]
      expect(frontmatter).toBeDefined()
      expect(frontmatter).toContain(`name: ${name}`)
      expect(frontmatter).toMatch(/^description: .+$/m)
    }
  })

  it('resolves only exact canonical skill URIs and returns identical not-found results otherwise', () => {
    const valid = getSkill('skill://knowman-research-ingestion/SKILL.md')
    expect(valid?.name).toBe('knowman-research-ingestion')
    const invalid = [
      'skill://unknown/SKILL.md',
      'skill://knowman-research-ingestion/../SKILL.md',
      'skill://knowman-research-ingestion/%2e%2e/SKILL.md',
      'skill:///etc/passwd',
      'skill://Knowman-research-ingestion/SKILL.md',
      'skill://knowman-research-ingestion/SKILL.md/extra',
    ]
    const errors = invalid.map((uri) => {
      try {
        readSkill(uri)
        return 'resolved'
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    })
    expect(new Set(errors).size).toBe(1)
    expect(errors[0]).toBe('Skill not found')
  })
})
