import { expect, test, type FrameLocator, type Locator, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { connectHost, send } from './harness'

const out = '/Users/esatbalkir/.local/share/kn-orch/screens/view-answer'
mkdirSync(out, { recursive: true })

const id = (n: number) => `0192f0ab-0000-7000-8000-${String(n).padStart(12, '0')}`
const span = (start: number, end: number) => ({ start, end })
const agentLoops = 'Small model calls add up quickly inside agent loops, so budget per task rather than per call.'
const perSeat = 'Teams now expect a per-seat plan to include agent usage instead of metering it.'
const benchmark = 'GPT-6.1 Terra scored 55 on the terminal benchmark, behind only Opus 5.5.'
const citations = [
  { n: 1, itemId: id(1), title: 'Pricing agents: per call or per task', site: 'openai.com', savedAt: '2026-10-26T09:12:00.000Z', thumbUrl: 'https://img.test/one.svg', quote: agentLoops, quoteSpan: span(120, 188), quoteSource: 'items.content' },
  { n: 2, itemId: id(2), title: 'A per-seat plan that includes agent usage', site: 'pricingnotes.dev', savedAt: '2026-10-23T18:40:00.000Z', thumbUrl: null, quote: perSeat, quoteSpan: span(40, 108), quoteSource: 'items.content' },
  { n: 3, itemId: id(3), title: 'Terminal benchmark, autumn 2026', site: 'teardown.blog', savedAt: '2026-11-02T08:05:00.000Z', thumbUrl: 'https://img.test/broken.svg', quote: benchmark, quoteSpan: span(12, 80), quoteSource: 'items.content' },
]
const show = {
  answer: [
    { type: 'text', text: 'Going by your newest save, Terra is the cheaper pick for high-volume agent work, because ' },
    { type: 'mark', kind: 'source', quoteFound: true, text: 'small calls add up fast inside agent loops', citation: 1, citations: [1, 2], quoteSpan: span(120, 188), quoteSource: 'items.content' },
    { type: 'text', text: '.\n\nYour saves disagree on ' },
    { type: 'mark', kind: 'conflict', quoteFound: true, text: 'which plan works out cheapest', sides: [
      { citation: 2, date: '2026-10-23', quote: perSeat, quoteSpan: span(40, 108), quoteSource: 'items.content' },
      { citation: 1, date: '2026-10-26', newer: true, quote: agentLoops, quoteSpan: span(120, 188), quoteSource: 'items.content' },
    ] },
    { type: 'text', text: '. Whichever you pick, ' },
    { type: 'mark', kind: 'single', quoteFound: true, text: 'it scored 55, behind only Opus 5.5', citation: 3, citations: [3], quoteSpan: span(12, 80), quoteSource: 'items.content' },
    { type: 'text', text: ' on the one benchmark you saved.\n\nIf you share your expected monthly call count, the choice gets clearer.' },
  ],
  citations,
  answerText: 'Going by your newest save, Terra is the cheaper pick for high-volume agent work, because small calls add up fast inside agent loops [1] [2].',
}
const NAMES = [
  ['source', 'small calls add up fast inside agent loops From your saves: Pricing agents: per call or per task. Show the sentence'],
  ['conflict', 'which plan works out cheapest Your saves disagree here. Show both sides'],
  ['single', 'it scored 55, behind only Opus 5.5 Only one save says this: Terminal benchmark, autumn 2026. Show the sentence'],
] as const
const longSite = 'a-very-long-subdomain-name-for-a-research-blog.example-organisation.test'
const long = {
  answer: [
    { type: 'text', text: 'One source with a long name, no title and no thumbnail: ' },
    { type: 'mark', kind: 'single', quoteFound: true, text: 'a long phrase to unfold', citation: 1, citations: [1], quoteSpan: span(0, 90), quoteSource: 'items.content' },
    { type: 'text', text: `.\n\n${'Supercalifragilisticexpialidocious'.repeat(6)} ${'word '.repeat(40)}` },
  ],
  citations: [{ n: 1, itemId: id(9), title: '', site: longSite, savedAt: 'not a date', thumbUrl: null, quote: 'Antidisestablishmentarianism'.repeat(8), quoteSpan: span(0, 90), quoteSource: 'items.notes' }],
  answerText: 'One source with a long name, no title and no thumbnail: a long phrase to unfold [1].',
}
const numbers = [1, 2, 3, 4, 5, 6]
const palette = {
  answer: [{ type: 'text', text: 'Six saves, six colours: ' }, ...numbers.map(n => ({ type: 'mark', kind: n % 2 ? 'single' : 'source', quoteFound: true, text: `source ${n}`, citation: n, citations: [n], quoteSpan: span(0, 8), quoteSource: 'items.content' }))],
  citations: numbers.map(n => ({ n, itemId: id(n + 10), title: `Save ${n}`, site: `save${n}.test`, savedAt: `2026-0${n}-01T00:00:00.000Z`, thumbUrl: null, quote: `Quote ${n}`, quoteSpan: span(0, 8), quoteSource: 'items.content' })),
  answerText: 'Six saves, six colours.',
}
const today = {
  view: 'research', v: 1, coverage: 'partial', memories: [], passages: [], paragraphs: [{ id: 'p1' }, { id: 'p2' }],
  citations: [{ n: 1, itemId: 'one', title: 'A source', site: 'example.test', savedAt: 'Today', thumbUrl: null, quote: 'A literal quote from the source' }, { n: 2, itemId: 'two', title: 'Another source', site: 'example.test', savedAt: 'Yesterday', thumbUrl: null, quote: 'Second side' }],
  answer: [
    { type: 'text', text: 'First paragraph: ', paragraphId: 'p1' },
    { type: 'mark', kind: 'source', text: 'first source', citation: 1, paragraphId: 'p1' },
    { type: 'text', text: 'Second paragraph: ', paragraphId: 'p2' },
    { type: 'mark', kind: 'conflict', text: 'two sides', sides: [{ citation: 1, date: '1 Jan 2025', quote: 'Older side' }, { citation: 2, date: '1 Jan 2026', newer: true, quote: 'Newer side' }], paragraphId: 'p2' },
  ],
}

const THUMB = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4BA3EE"/><stop offset="1" stop-color="#9A86F2"/></linearGradient></defs><rect width="120" height="120" fill="url(#g)"/><circle cx="44" cy="50" r="19" fill="#fff" fill-opacity=".93"/><circle cx="80" cy="74" r="12" fill="#fff" fill-opacity=".7"/></svg>'
type Theme = 'light' | 'dark'
type Host = { frame: FrameLocator; tag: string; errors: string[] }

/** A host that lets the view load thumbnails from one image host only, with surface colours that belong to its theme. */
async function openHost(page: Page, options: { width: number; theme: Theme; result?: unknown }): Promise<Host> {
  const { width, theme, result = show } = options
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setViewportSize({ width, height: 1400 })
  await page.route('https://img.test/one.svg', route => route.fulfill({ contentType: 'image/svg+xml', body: THUMB }))
  await page.route('https://img.test/broken.svg', route => route.abort('failed'))
  await connectHost(page, theme, false, { images: 'https://img.test', background: theme === 'dark' ? '#2f2f2c' : '#f2f0ea' })
  await page.evaluate(color => { document.body.style.background = color }, theme === 'dark' ? '#1e1e1e' : '#ffffff')
  const frame = page.frameLocator('iframe')
  await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: result })
  await expect(frame.locator('.mk').first()).toBeVisible()
  return { frame, tag: `${width}-${theme}`, errors }
}

/** The view alone, as tall as it is, on a host surface in the theme's own colour. The frame is sized to the view, as a host that auto-resizes would, and must then not scroll. */
async function shot(page: Page, name: string) {
  const { width } = page.viewportSize()!
  const height = await page.frameLocator('iframe').locator('#app').evaluate(el => Math.max(48, Math.ceil(el.getBoundingClientRect().height)))
  await page.evaluate(px => { (document.querySelector('iframe') as HTMLElement).style.height = `${px}px` }, height)
  expect(await page.frameLocator('iframe').locator('html').evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true)
  await page.screenshot({ path: `${out}/${name}.png`, clip: { x: 0, y: 0, width, height } })
}

/** Nothing runs past the right edge, nothing scrolls inside the view, and every mark is a 44 px target. */
async function expectSound(host: Host) {
  const problems = await host.frame.locator('#app').evaluate(app => {
    const issues: string[] = []
    for (const el of [document.documentElement, document.body, app, ...app.querySelectorAll('*')]) {
      if (el.scrollWidth > el.clientWidth + 1) issues.push(`runs past the right edge: ${el.className} ${el.scrollWidth} > ${el.clientWidth}`)
      const style = getComputedStyle(el)
      if (/(auto|scroll)/.test(style.overflowY + style.overflowX) && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)) issues.push(`scrolls inside the view: ${el.className}`)
    }
    return issues
  })
  expect(problems).toEqual([])
  const boxes = await host.frame.locator('.mk').evaluateAll(els => els.map(el => { const r = el.getBoundingClientRect(); return [r.width, r.height] }))
  expect(boxes.length).toBeGreaterThan(0)
  for (const [wide, tall] of boxes) { expect(wide).toBeGreaterThanOrEqual(44); expect(tall).toBeGreaterThanOrEqual(44) }
}

const mark = (host: Host, kind: string) => host.frame.locator(`.mk.${kind}`)
/** Tap the first line of a mark, where its own words are the nearest target. */
const tap = (target: Locator) => target.click({ position: { x: 14, y: 22 } })
async function opened(host: Host, kind: string) {
  const button = mark(host, kind)
  await tap(button)
  await expect(button).toHaveAttribute('aria-expanded', 'true')
  return { button, fold: host.frame.locator(`#${await button.getAttribute('aria-controls')}`) }
}

for (const width of [840, 320]) for (const theme of ['light', 'dark'] as const) {
  const title = `${width}px in ${theme}`
  const open = (page: Page, result: unknown = show) => openHost(page, { width, theme, result })

  test(`closed marks, the rail and the keyboard at ${title}`, async ({ page }) => {
    const host = await open(page)
    await expect(host.frame.getByText('Going by your newest save, Terra is the cheaper pick')).toBeVisible()
    await expect(host.frame.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(host.frame.locator('#app')).toHaveCSS('color', theme === 'dark' ? 'rgb(238, 238, 238)' : 'rgb(17, 17, 17)')
    await expect(host.frame.locator('.mk')).toHaveCount(3)
    await expect(host.frame.locator('.rail .tick')).toHaveCount(3)
    await expect(host.frame.locator('.row > .rail').first()).toHaveAttribute('aria-hidden', 'true')
    await expect(host.frame.locator('.fold')).toHaveCount(3)
    await expect(host.frame.locator('.fold:visible')).toHaveCount(0)
    await expect(host.frame.locator('img:visible')).toHaveCount(0)
    for (const [kind, name] of NAMES) await expect(mark(host, kind)).toHaveAccessibleName(name)
    await expect(host.frame.locator('.row > .tx')).toHaveText([
      'Going by your newest save, Terra is the cheaper pick for high-volume agent work, because small calls add up fast inside agent loops.',
      'Your saves disagree on which plan works out cheapest. Whichever you pick, it scored 55, behind only Opus 5.5 on the one benchmark you saved.',
      'If you share your expected monthly call count, the choice gets clearer.',
    ])
    // The rail beside each paragraph carries the colour of each mark in that paragraph, in order.
    const rail = await host.frame.locator('.row:has(> .tx)').evaluateAll(rows => rows.map(row => ({
      ticks: [...row.querySelectorAll('.rail .tick')].map(tick => (tick as HTMLElement).style.backgroundColor),
      marks: [...row.querySelectorAll('.mk')].map(button => (button as HTMLElement).style.getPropertyValue('--source')),
    })))
    const rgb = (hex: string) => `rgb(${hex.match(/[\da-f]{2}/gi)!.map(v => parseInt(v, 16)).join(', ')})`
    expect(rail.map(row => row.ticks)).toEqual([rail[0]!.marks.map(rgb), rail[1]!.marks.map(rgb), rail[2]!.marks.map(rgb)])
    expect(rail.map(row => row.ticks.length)).toEqual([1, 2, 0])
    await expectSound(host)
    await shot(page, `closed-${host.tag}`)

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Tab')
    await expect(mark(host, 'source')).toBeFocused()
    await expect(mark(host, 'source')).toHaveCSS('outline-style', 'solid')
    await shot(page, `focus-${host.tag}`)
    await page.keyboard.press('Enter')
    await expect(mark(host, 'source')).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Enter')
    await expect(mark(host, 'source')).toHaveAttribute('aria-expanded', 'false')
    await expect(mark(host, 'source')).toBeFocused()
    expect(host.errors).toEqual([])
  })

  test(`the source fold shows the thumbnail, title, site, date and quote at ${title}`, async ({ page }) => {
    const host = await open(page)
    const { button, fold } = await opened(host, 'source')
    await expect(fold).toBeVisible()
    await expect(fold.locator('.source-title')).toHaveText('Pricing agents: per call or per task')
    await expect(fold.locator('.meta')).toHaveText('openai.com · 2026-10-26')
    await expect(fold.locator('.quote')).toHaveText(agentLoops)
    await expect.poll(() => fold.locator('.tile img').evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    await expect(fold.locator('.tile img')).toHaveAttribute('alt', '')
    await expect(fold.locator('.tile')).toHaveAttribute('aria-hidden', 'true')
    await expect(host.frame.locator('.fold:visible')).toHaveCount(1)
    await expectSound(host)
    await shot(page, `source-open-${host.tag}`)
    await tap(button)
    await expect(button).toHaveAttribute('aria-expanded', 'false')
    await expect(host.frame.locator('.fold:visible')).toHaveCount(0)
    expect(host.errors).toEqual([])
  })

  test(`the single-source fold shows its note, the site initial and the quote at ${title}`, async ({ page }) => {
    const host = await open(page)
    const { fold } = await opened(host, 'single')
    await expect(fold.locator('p.meta')).toHaveText('Only this save says it.')
    await expect(fold.locator('.source-title')).toHaveText('Terminal benchmark, autumn 2026')
    // The thumbnail cannot load, so the tile shows the site's first letter and no broken image.
    await expect(fold.locator('.tile')).toHaveText('T')
    await expect(fold.locator('img')).toHaveCount(0)
    await expect(fold.locator('.src .meta')).toHaveText('teardown.blog · 2026-11-02')
    await expect(fold.locator('.quote')).toHaveText(benchmark)
    await expectSound(host)
    await shot(page, `single-open-${host.tag}`)
    expect(host.errors).toEqual([])
  })

  test(`the conflict fold shows both sides and marks the newer one at ${title}`, async ({ page }) => {
    const host = await open(page)
    const { fold } = await opened(host, 'conflict')
    await expect(fold.locator('.side')).toHaveCount(2)
    await expect(fold.locator('.side .quote')).toHaveText([perSeat, agentLoops])
    await expect(fold.locator('.side .source-title')).toHaveText(['A per-seat plan that includes agent usage', 'Pricing agents: per call or per task'])
    await expect(fold.locator('.side .meta')).toHaveText(['pricingnotes.dev · 2026-10-23', 'Newer · openai.com · 2026-10-26'])
    await expect(fold.locator('.newer')).toHaveText('Newer')
    await expect(fold).not.toContainText('Older')
    const [first, second] = await fold.locator('.side').evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()))
    if (width <= 390) expect(second!.y).toBeGreaterThan(first!.y + first!.height - 1)
    else expect(second!.x).toBeGreaterThan(first!.x + first!.width - 1)
    const contrast = await fold.locator('.inset').evaluate(el => {
      const luminance = (color: string) => { const c = color.match(/[\d.]+/g)!.slice(0, 3).map(v => Number(v) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return c[0]! * .2126 + c[1]! * .7152 + c[2]! * .0722 }
      const a = luminance(getComputedStyle(el.querySelector('.quote')!).color), b = luminance(getComputedStyle(el).backgroundColor)
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
    })
    expect(contrast).toBeGreaterThanOrEqual(4.5)
    await expectSound(host)
    await shot(page, `conflict-open-${host.tag}`)
    expect(host.errors).toEqual([])
  })

  test(`every fold opens under its own line at ${title}`, async ({ page }) => {
    const host = await open(page)
    for (const kind of ['source', 'conflict', 'single']) await opened(host, kind)
    await expect(host.frame.locator('.fold:visible')).toHaveCount(3)
    await expect(host.frame.locator('.row:has(> .tx)')).toHaveCount(3)
    for (const [index, kind] of ['source', 'conflict', 'single'].entries()) {
      await expect(host.frame.locator('.fold').nth(index)).toBeVisible()
      await expect(host.frame.locator('.mk').nth(index)).toHaveClass(new RegExp(`\\b${kind}\\b`))
    }
    await expectSound(host)
    await shot(page, `all-open-${host.tag}`)
    expect(host.errors).toEqual([])
  })

  test(`a long site name, no title, no thumbnail and a value that is not a date fit at ${title}`, async ({ page }) => {
    const host = await open(page, long)
    const { fold } = await opened(host, 'single')
    await expect(fold.locator('.tile')).toHaveText('A')
    await expect(fold.locator('.source-title')).toHaveCount(0)
    await expect(fold.locator('.src .meta')).toHaveText(`${longSite} · not a date`)
    await expectSound(host)
    await shot(page, `long-${host.tag}`)
    expect(host.errors).toEqual([])
  })

  test(`six sources take six colours at ${title}`, async ({ page }) => {
    const host = await open(page, palette)
    await expect(host.frame.locator('.mk')).toHaveCount(6)
    await expect(host.frame.locator('.rail .tick')).toHaveCount(6)
    const colours = await host.frame.locator('.mk').evaluateAll(els => els.map(el => (el as HTMLElement).style.getPropertyValue('--source')))
    expect(new Set(colours).size).toBe(6)
    const ratio = await host.frame.locator('.mk').evaluateAll((els, dark) => {
      const luminance = (color: string) => { const c = color.match(/[\da-f]{2}/gi)!.map(v => parseInt(v, 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return c[0]! * .2126 + c[1]! * .7152 + c[2]! * .0722 }
      const bg = luminance(dark ? '#1e1e1e' : '#ffffff')
      return els.map(el => { const fg = luminance((el as HTMLElement).style.getPropertyValue('--source')); return (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05) })
    }, theme === 'dark')
    for (const value of ratio) expect(value).toBeGreaterThanOrEqual(3)
    await expectSound(host)
    await shot(page, `palette-${host.tag}`)
    expect(host.errors).toEqual([])
  })

  test(`today's view is unchanged and a bad result shows nothing at ${title}`, async ({ page }) => {
    const host = await open(page, today)
    await expect(host.frame.getByText('First paragraph:')).toBeVisible()
    await tap(mark(host, 'source'))
    await tap(mark(host, 'conflict'))
    await expect(host.frame.locator('.tile')).toHaveCount(0)
    await expect(host.frame.locator('.row > .tx.pre')).toHaveCount(0)
    await expect(host.frame.locator('.fold:visible .meta').nth(1)).toHaveText('Older, 1 Jan 2025')
    await expectSound(host)
    await shot(page, `today-${host.tag}`)
    // A mark wider than the line used to run 2 px past a 320 px frame.
    await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: { ...today, paragraphs: undefined, answer: [{ type: 'text', text: 'Answer: ' }, { type: 'mark', kind: 'source', text: 'a marked phrase long enough to fill a whole line on a phone and wrap inside itself', citation: 1 }, { type: 'text', text: ' ends.' }] } })
    await expect(host.frame.locator('.mk')).toHaveCount(1)
    await expectSound(host)
    await shot(page, `today-long-mark-${host.tag}`)
    for (const structuredContent of [{ ...show, extra: 1 }, { ...show, answer: [...show.answer, { type: 'text', text: 'x', paragraphId: 'p' }] }, { ...show, citations: [] }, { answer: 'words', citations: [], answerText: '' }, { answer: [{ type: 'text', text: 'shown before a hole' }, , { type: 'text', text: 'after' }], citations: [], answerText: '' }]) {
      await send(page, 'ui/notifications/tool-result', { content: [], structuredContent })
      await expect(host.frame.locator('#app')).toBeEmpty()
    }
    await shot(page, `empty-${host.tag}`)
    expect(host.errors).toEqual([])
  })
}

test('a thumbnail comes only from the host the view is allowed to load from', async ({ page }) => {
  const answered: string[] = []
  page.on('response', response => { if (response.url().startsWith('https://')) answered.push(response.url()) })
  const first = await openHost(page, { width: 840, theme: 'light', result: { ...show, citations: [{ ...citations[0], thumbUrl: 'https://other.test/one.svg' }, citations[1], citations[2]] } })
  await tap(mark(first, 'source'))
  await expect(first.frame.locator('.fold:visible .tile')).toHaveText('O')
  await expect(first.frame.locator('.fold:visible img')).toHaveCount(0)
  // A thumbnail URL that is not https is a tile from the start.
  await send(page, 'ui/notifications/tool-result', { content: [], structuredContent: { ...show, citations: [{ ...citations[0], thumbUrl: 'javascript:alert(1)' }, citations[1], citations[2]] } })
  await tap(mark(first, 'source'))
  await expect(first.frame.locator('.fold:visible .tile')).toHaveText('O')
  await expect(first.frame.locator('.fold:visible img')).toHaveCount(0)
  expect(answered.filter(url => !url.startsWith('https://img.test/'))).toEqual([])
  expect(first.errors).toEqual([])
})
