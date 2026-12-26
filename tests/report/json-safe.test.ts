import { describe, expect, it } from 'vitest'
import { clipText, jsonSafe, toStoredJson } from '@/lib/json-safe'
import { analysePage } from '@/lib/page-analysis'

const HIGH = '\ud83d' // first half of an emoji
const LOW = '\ude00' // second half

describe('toStoredJson', () => {
  it('leaves ordinary text, emoji and escapes alone', () => {
    const value = {
      text: 'Caf\u00e9 \ud83d\ude00 "quoted" \\ back\nline',
      n: 3,
      list: [true, null, 'x'],
    }

    expect(JSON.parse(toStoredJson(value))).toEqual(value)
  })

  it('drops NUL characters', () => {
    expect(JSON.parse(toStoredJson({ a: 'be\u0000fore' }))).toEqual({
      a: 'before',
    })
  })

  it('replaces half a surrogate pair with the replacement character', () => {
    const stored = JSON.parse(
      toStoredJson({
        head: `cut ${HIGH}`,
        tail: `${LOW} cut`,
        both: LOW + HIGH,
      })
    )

    expect(stored).toEqual({
      head: 'cut \ufffd',
      tail: '\ufffd cut',
      both: '\ufffd\ufffd',
    })
    expect(JSON.stringify(stored).isWellFormed()).toBe(true)
  })

  it('cleans object keys as well as values', () => {
    const stored = JSON.parse(toStoredJson({ [`k${HIGH}`]: 1, 'n\u0000ul': 2 }))

    expect(Object.keys(stored)).toEqual(['k\ufffd', 'nul'])
  })

  it('does not mistake a literal backslash-u sequence for an escape', () => {
    const value = { a: 'path\\u0000name', b: 'C:\\ud83d' }

    expect(JSON.parse(toStoredJson(value))).toEqual(value)
  })
})

describe('jsonSafe', () => {
  it('returns a cleaned deep copy', () => {
    const page = { title: `Hi ${HIGH}`, checks: [{ value: 'a\u0000b' }] }

    const safe = jsonSafe(page)

    expect(safe).toEqual({ title: 'Hi \ufffd', checks: [{ value: 'ab' }] })
    expect(page.checks[0]?.value).toBe('a\u0000b')
  })
})

describe('clipText', () => {
  it('returns short text unchanged', () => {
    expect(clipText('short', 10)).toBe('short')
  })

  it('cuts plain text at the limit', () => {
    expect(clipText('abcdefghij', 4)).toBe('abcd')
  })

  it('never ends on the first half of an emoji', () => {
    const text = 'abc\ud83d\ude00def'

    // The emoji occupies units 3 and 4; a cut at 4 would split it.
    expect(clipText(text, 4)).toBe('abc')
    expect(clipText(text, 5)).toBe('abc\ud83d\ude00')
    expect(clipText(text, 4).isWellFormed()).toBe(true)
  })
})

describe('page text cut in the middle of an emoji', () => {
  function pageWithDescription(description: string) {
    return `<!DOCTYPE html><html lang="en"><head><title>A page title of a sensible length</title>
<meta name="description" content="${description}"></head><body><h1>Heading</h1>
<a href="/next">${'x'.repeat(119)}\ud83d\ude00 tail</a></body></html>`
  }

  it('leaves every stored string well formed', () => {
    // 41 plain characters, then an emoji straddling the 42-unit cut used
    // for the description preview, then more text.
    const description = `${'d'.repeat(41)}\ud83d\ude00 and the rest of a description that is long enough`
    const page = analysePage(
      'https://example.com/',
      pageWithDescription(description)
    )

    const stored = JSON.stringify(page)
    expect(stored.isWellFormed()).toBe(true)
    expect(stored).not.toMatch(/\\ud[89a-f][0-9a-f]{2}/i)
    // The anchor is cut at 120 units, which lands inside its emoji.
    expect(page.links[0]?.anchor).toBe('x'.repeat(119))
  })
})
