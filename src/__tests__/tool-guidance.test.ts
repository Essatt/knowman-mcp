import { expect, test } from 'bun:test'
import { TOOL_DEFINITIONS } from '../tools'

test('tool descriptions explain how to use KnowMan knowledge tools', () => {
  const descriptions = new Map(TOOL_DEFINITIONS.map((tool) => [tool.name, tool.description]))

  expect(descriptions.get('kb_search')).toStartWith(
    'Find, list and filter saved items. Archive items are left out unless location is archive;',
  )
  expect(descriptions.get('kb_search')).not.toContain('Deprecated')

  expect(descriptions.get('kb_ask')).toStartWith(
    'Deprecated: use kb_research. Ask a question over the whole KnowMan library by default (Inbox and Knowledge Base; pass scope to narrow to kb or inbox), or a single item when itemId is given; returns an answer plus citations whose itemId resolves via kb_get_item.',
  )
  expect(descriptions.get('kb_ask')).toContain(
    ' Answers specific questions with citations; may abstain on broad questions: then use kb_memories, kb_search and kb_get_item.',
  )

  expect(descriptions.get('kb_memories')).toStartWith(
    "Deprecated: use kb_research. List saved memories (claims, decisions, playbooks) from the Knowledge Base; use kind 'playbook' to find step-by-step processes the user has taught KnowMan. Read-only.",
  )
  expect(descriptions.get('kb_memories')).toContain(
    " Best first stop for process, strategy and how-to questions (kind 'playbook').",
  )

  expect(descriptions.get('kb_research')).toStartWith(
    'Retrieve selected passages from eligible Inbox',
  )
})
