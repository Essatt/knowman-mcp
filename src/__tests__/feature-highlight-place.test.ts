// kb_reader_open places a highlight at the position that was stored with it (the reader and kb_highlight_create
// save offsets, or the words on each side), and only then at the first copy of its words.
import { describe, expect, it } from 'bun:test'
import { findHighlight, findQuote } from '../features/shared'

const TEXT = 'Prices rise. Small calls add up. Later on. Small calls add up. End.'
const WORDS = 'Small calls add up.'
const first = TEXT.indexOf(WORDS)
const second = TEXT.lastIndexOf(WORDS)
const range = (start: number) => ({ start, end: start + WORDS.length })

describe('where a stored highlight sits in the saved text', () => {
  it('is at the saved offsets when they still hold its words', () => {
    expect(
      findHighlight(TEXT, { text: WORDS, startOffset: second, endOffset: second + WORDS.length }),
    ).toEqual(range(second))
    expect(
      findHighlight(TEXT, { text: WORDS, startOffset: first, endOffset: first + WORDS.length }),
    ).toEqual(range(first))
  })

  it('is where the words saved on each side put it, when no offsets hold its words', () => {
    // As kb_highlight_create saves it: 50 characters on each side, no offsets.
    const sides = { text: WORDS, textPrefix: TEXT.slice(0, second), textSuffix: ' End.' }
    expect(findHighlight(TEXT, sides)).toEqual(range(second))
    // The reader saves offsets too; ones that no longer hold the words are not trusted.
    expect(findHighlight(TEXT, { ...sides, startOffset: 0, endOffset: WORDS.length })).toEqual(
      range(second),
    )
    // One side alone is enough when it fits only one copy.
    expect(findHighlight(TEXT, { text: WORDS, textSuffix: ' End.' })).toEqual(range(second))
    expect(findHighlight(TEXT, { text: WORDS, textPrefix: ' Later on. ' })).toEqual(range(second))
    // Both sides fit only the last copy, though the one before it already fits one side.
    const third = `${WORDS} Later. Prices rise. ${WORDS} Soon. Prices rise. ${WORDS} End.`
    expect(
      findHighlight(third, { text: WORDS, textPrefix: ' Prices rise. ', textSuffix: ' End.' }),
    ).toEqual(range(third.lastIndexOf(WORDS)))
    // Copies that fit alike: the first of them, as when nothing places the highlight.
    const alike = `${WORDS} End. x ${WORDS} End.`
    expect(findHighlight(alike, { text: WORDS, textSuffix: ' End.' })).toEqual(range(0))
  })

  it('reads the words on each side across case and whitespace differences', () => {
    const loose = 'Prices rise.\n\nSmall calls add up.\nLater on.\nSmall calls add up.\tEnd.'
    const at = loose.lastIndexOf('Small calls add up.')
    expect(
      findHighlight(loose, { text: WORDS, textPrefix: ' later ON. ', textSuffix: ' end.' }),
    ).toEqual({ start: at, end: at + WORDS.length })
  })

  it('is the first copy of its words when nothing stored places it, as for a quote', () => {
    expect(findHighlight(TEXT, { text: WORDS })).toEqual(
      findHighlight(TEXT, { text: WORDS, textPrefix: 'Never written. ', textSuffix: ' Nowhere.' }),
    )
    expect(findHighlight(TEXT, { text: WORDS })).toEqual(findQuote(TEXT, WORDS))
    expect(findHighlight(TEXT, { text: WORDS })).toEqual(range(first))
  })

  it('never places words that are not in the text, and never trusts a negative offset', () => {
    expect(
      findHighlight(TEXT, { text: 'Nothing like this.', startOffset: 0, endOffset: 17 }),
    ).toBeNull()
    const ending = `${'x'.repeat(30)}${WORDS} tail`
    // Without the guard, text.slice(-24, -5) reads as the words and gives a negative range.
    expect(
      findHighlight(ending, { text: WORDS, startOffset: -(WORDS.length + 5), endOffset: -5 }),
    ).toEqual(range(30))
  })
})
