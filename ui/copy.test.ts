import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

test('interface strings avoid banned terms', () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(item => item.isDirectory() ? files(join(dir, item.name)) : item.name.endsWith('.ts') && !item.name.endsWith('.test.ts') ? [join(dir, item.name)] : [])
  const paths = [...files(join(import.meta.dir, 'app')), join(import.meta.dir, '../src/view-constants.ts')]
  // Spec section 1.4, plus "verified": a mark claims only that the quoted words are in the save.
  const banned = /\b(?:match|evidence|provenance|memory proposal|trust|knowledge base|page|verified)\b/i
  const found: string[] = []
  for (const path of paths) {
    const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
    const visit = (node: ts.Node) => { if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && banned.test(node.text)) found.push(`${path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${node.text}`); ts.forEachChild(node, visit) }
    visit(file)
  }
  expect(found).toEqual([])
})
