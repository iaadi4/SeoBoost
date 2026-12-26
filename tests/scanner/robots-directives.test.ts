import { describe, expect, it } from 'vitest'
import { analysePage, robotsDirectiveTokens } from '@/lib/page-analysis'

function pageWith(head: string) {
  return `<!DOCTYPE html><html lang="en"><head><title>A page title of a sensible length</title>
<meta name="description" content="A description that says what the page is about in a sentence.">
${head}</head><body><h1>Heading</h1><p>Some body copy for the page.</p></body></html>`
}

function facts(head: string, headers: Record<string, string> = {}) {
  return analysePage('https://example.com/', pageWith(head), headers).facts
}

const robots = (content: string) => `<meta name="robots" content="${content}">`

describe('robotsDirectiveTokens', () => {
  it('splits on commas and spaces and lower-cases', () => {
    expect([...robotsDirectiveTokens('NoIndex, follow  noarchive')]).toEqual([
      'noindex',
      'follow',
      'noarchive',
    ])
  })

  it('keeps a directive and its value together, with or without a space', () => {
    expect([
      ...robotsDirectiveTokens('max-image-preview: none, max-snippet:-1'),
    ]).toEqual(['max-image-preview:none', 'max-snippet:-1'])
  })

  it('is empty for an empty value', () => {
    expect(robotsDirectiveTokens('').size).toBe(0)
  })
})

describe('noindex and nofollow detection', () => {
  it.each([
    'index, follow, max-image-preview:none',
    'max-image-preview: none',
    'max-video-preview:none, max-snippet:-1',
  ])('does not read "%s" as noindex or nofollow', (content) => {
    const found = facts(robots(content))

    expect(found.noindex).toBe(false)
    expect(found.nofollow).toBe(false)
  })

  it('does not read max-image-preview:none in X-Robots-Tag as noindex', () => {
    const found = facts('', { 'x-robots-tag': 'max-image-preview:none' })

    expect(found.noindex).toBe(false)
    expect(found.nofollow).toBe(false)
  })

  it('does not read a googlebot preview limit as noindex', () => {
    const found = facts(
      '<meta name="googlebot" content="max-image-preview:none">'
    )

    expect(found.noindex).toBe(false)
  })

  it.each([
    ['noindex', true, false],
    ['NOINDEX, NOFOLLOW', true, true],
    ['noindex nofollow', true, true],
    ['none', true, true],
    ['nofollow', false, true],
    ['max-image-preview:none, noindex', true, false],
    ['index, follow', false, false],
  ])('reads "%s" correctly', (content, noindex, nofollow) => {
    const found = facts(robots(content))

    expect(found.noindex).toBe(noindex)
    expect(found.nofollow).toBe(nofollow)
  })

  it('still obeys noindex and none sent in X-Robots-Tag', () => {
    expect(facts('', { 'x-robots-tag': 'noindex' }).noindex).toBe(true)
    expect(facts('', { 'x-robots-tag': 'none' })).toMatchObject({
      noindex: true,
      nofollow: true,
    })
  })

  it('does not flag a meta-robots problem on a page that only limits previews', () => {
    const page = analysePage(
      'https://example.com/',
      pageWith(robots('index, follow, max-image-preview:none'))
    )

    expect(page.checks.find((c) => c.id === 'meta-robots')?.status).not.toBe(
      'critical'
    )
  })
})
