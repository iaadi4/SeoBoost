import { describe, expect, it } from 'vitest'
import type { PageAnalysis, RecordedPage, SEOReport } from '@/lib/report-types'
import {
  compactReport,
  groupByCategory,
  hostKey,
  hydrateReport,
  isCurrentReport,
  pageFromRow,
  slimCheck,
  summaryColumns,
  toScanPageRow,
} from '@/lib/report-store'
import {
  aggregated,
  facts,
  htmlPage,
  link,
  pageCheck,
  seoReport,
  SITE,
} from '@/tests/helpers/crawl'

const u = (path: string) => `${SITE}${path}`

/** What Postgres JSON storage does to a value. */
function throughJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

const titleFailing = pageCheck('title', 'critical', {
  value: 'Missing',
  snippet: '<title>…</title>',
  reference: 'https://developers.google.com/search/docs/appearance/title-link',
  impact: 'high',
})
const h1Passing = pageCheck('h1', 'good', {
  category: 'content',
  value: '1 H1',
  snippet: '<h1>…</h1>',
  reference: 'https://example.com/h1',
  effort: 'low',
})

function analysedPage(
  path: string,
  overrides: Partial<PageAnalysis> = {}
): PageAnalysis {
  return {
    url: u(path),
    path,
    score: 74,
    issuesCount: 1,
    errors: 1,
    warnings: 0,
    notices: 0,
    checks: [titleFailing, h1Passing],
    facts: facts({
      title: 'Pricing',
      description: 'd'.repeat(260),
      canonical: u(path),
      simhash: 'e333b17f116a639e',
      hreflang: [{ lang: 'en', href: u(path) }],
      schema: { types: ['Product'], eligible: [], issues: [] },
      social: { title: 'Pricing', image: u('/og.png') },
      depth: 1,
      inlinks: 4,
      inSitemap: true,
    }),
    ...overrides,
  }
}

function fullReport(): SEOReport {
  const title = aggregated({
    id: 'title',
    label: 'Title tag',
    category: 'meta',
    status: 'critical',
    tier: 'error',
    issueCount: 1,
    totalScanned: 2,
    scope: 'page',
    pageBreakdown: [
      {
        path: '/pricing',
        url: u('/pricing'),
        status: 'critical',
        value: 'Missing',
        message: 'No title',
      },
    ],
  })
  const canonical = aggregated({
    id: 'canonical',
    label: 'Canonical',
    category: 'meta',
  })
  const broken = aggregated({
    id: 'broken-internal-links',
    label: 'Broken internal links',
    category: 'links',
    status: 'critical',
    tier: 'error',
    issueCount: 2,
    scope: 'site',
  })
  const report = seoReport({
    aggregatedChecks: [title, canonical, broken],
    pageAnalysis: [
      analysedPage('/pricing'),
      analysedPage('/about', { checks: [h1Passing] }),
    ],
    categoryScores: [
      {
        category: 'meta',
        score: 50,
        errors: 1,
        warnings: 0,
        notices: 0,
        passed: 1,
      },
      {
        category: 'links',
        score: 0,
        errors: 1,
        warnings: 0,
        notices: 0,
        passed: 0,
      },
    ],
    indexability: { indexable: 2 },
    coverage: { crawled: 2, discovered: 2, cap: 50, stopReason: 'complete' },
  })
  report.summary = {
    score: 62,
    grade: 'D',
    criticalIssues: 2,
    warningIssues: 0,
    noticeIssues: 0,
    passedChecks: 1,
    totalChecks: 3,
    topPriorities: [broken, title],
    scoreCap: { cap: 62, reason: 'Broken links.' },
  }
  return report
}

describe('slimCheck', () => {
  it('strips the explanation from a passing check but keeps what a table shows', () => {
    expect(slimCheck(h1Passing)).toEqual({
      id: 'h1',
      label: 'h1',
      category: 'content',
      status: 'good',
      value: '1 H1',
      message: 'h1 is good',
      whyItMatters: '',
      howToFix: '',
    })
  })

  it('keeps a failing check exactly as it is', () => {
    expect(slimCheck(titleFailing)).toBe(titleFailing)
    expect(slimCheck(pageCheck('description', 'warning'))).toMatchObject({
      whyItMatters: 'Why description matters',
      howToFix: 'How to fix description',
    })
  })
})

describe('toScanPageRow / pageFromRow', () => {
  const page = htmlPage(u('/pricing'), {
    checks: [titleFailing, h1Passing],
    links: [
      link(u('/about'), 'About'),
      link(u('/about'), 'About (footer)'),
      link(u('/blog'), 'Blog', true),
    ],
    externalLinks: ['https://partner.example/'],
    facts: { title: 'Pricing', wordCount: 512, depth: 1, inlinks: 3 },
  })

  it('builds a row keyed by report and sequence with de-duplicated link targets', () => {
    const row = toScanPageRow('report-1', 7, page)
    expect(row.reportId).toBe('report-1')
    expect(row.seq).toBe(7)
    expect(row.url).toBe(u('/pricing'))
    expect(row.linkTargets).toEqual([u('/about'), u('/blog')])
  })

  it('slims the passing checks inside the stored page and leaves the original alone', () => {
    const row = toScanPageRow('report-1', 0, page)
    expect(row.data.checks[0]).toEqual(titleFailing)
    expect(row.data.checks[1]).toMatchObject({
      id: 'h1',
      status: 'good',
      whyItMatters: '',
      howToFix: '',
    })
    expect(row.data.checks[1].snippet).toBeUndefined()
    expect(page.checks[1].whyItMatters).toBe('Why h1 matters')
  })

  it('comes back from storage as the page the crawler recorded', () => {
    const row = toScanPageRow('report-1', 0, page)
    const restored = pageFromRow(throughJson(row.data))

    expect(restored).not.toBeNull()
    expect(restored?.url).toBe(page.url)
    expect(restored?.path).toBe('/pricing')
    expect(restored?.facts).toEqual(page.facts)
    expect(restored?.links).toEqual(page.links)
    expect(restored?.externalLinks).toEqual(['https://partner.example/'])
    expect(restored?.meta).toEqual(page.meta)
    expect(restored?.checks.map((c) => [c.id, c.status, c.value])).toEqual([
      ['title', 'critical', 'Missing'],
      ['h1', 'good', '1 H1'],
    ])
    expect(restored?.checks[0].howToFix).toBe('How to fix title')
  })

  it('keeps over-long URLs out of the link index and truncates the row URL', () => {
    const longTarget = `${u('/search')}?q=${'x'.repeat(1500)}`
    const edgeTarget = u('/').padEnd(1500, 'a')
    const longUrl = `${u('/')}${'p'.repeat(2500)}`
    const row = toScanPageRow(
      'report-1',
      0,
      htmlPage(longUrl, {
        links: [link(longTarget), link(edgeTarget), link(u('/ok'))],
      })
    )
    expect(row.linkTargets).toEqual([edgeTarget, u('/ok')])
    expect(row.url).toHaveLength(2000)
    expect(row.data.url).toBe(longUrl)
    expect(row.data.links).toHaveLength(3)
  })

  it('accepts an older page record that has no links', () => {
    const legacy: RecordedPage = {
      url: u('/legacy'),
      path: '/legacy',
      checks: [h1Passing],
      meta: {
        url: u('/legacy'),
        path: '/legacy',
        title: '',
        description: '',
        canonical: '',
        h1: '',
      },
    }
    expect(toScanPageRow('report-1', 0, legacy).linkTargets).toEqual([])
  })

  it('rejects stored values that are not page records', () => {
    expect(pageFromRow(null)).toBeNull()
    expect(pageFromRow(undefined)).toBeNull()
    expect(pageFromRow('https://example.com/')).toBeNull()
    expect(pageFromRow(42)).toBeNull()
    expect(pageFromRow({ checks: [] })).toBeNull()
    expect(pageFromRow({ url: u('/a') })).toBeNull()
    expect(pageFromRow({ url: u('/a'), checks: 'none' })).toBeNull()
    expect(pageFromRow({ url: 5, checks: [] })).toBeNull()
  })
})

describe('compactReport', () => {
  it('drops per-page checks and the grouped copy of the findings', () => {
    const compact = compactReport(fullReport())
    expect(compact.pageAnalysis.map((p) => p.checks)).toEqual([[], []])
    expect(compact.checksByCategory).toEqual({})
    expect(compact.aggregatedChecks).toHaveLength(3)
  })

  it('keeps the page table columns and trims the bulky facts', () => {
    const [pricing] = compactReport(fullReport()).pageAnalysis
    expect(pricing).toMatchObject({
      url: u('/pricing'),
      path: '/pricing',
      score: 74,
      issuesCount: 1,
      errors: 1,
    })
    expect(pricing.facts).toMatchObject({
      status: 200,
      indexability: 'indexable',
      title: 'Pricing',
      canonical: u('/pricing'),
      depth: 1,
      inlinks: 4,
      inSitemap: true,
    })
    expect(pricing.facts?.description).toBe('d'.repeat(200))
    expect(pricing.facts?.hreflang).toEqual([])
    expect(pricing.facts?.simhash).toBe('')
    expect(pricing.facts?.schema).toBeUndefined()
    expect(pricing.facts?.social).toBeUndefined()
  })

  it('does not modify the report it was given', () => {
    const report = fullReport()
    compactReport(report)
    expect(report.pageAnalysis[0].checks).toHaveLength(2)
    expect(report.pageAnalysis[0].facts?.simhash).toBe('e333b17f116a639e')
    expect(report.checksByCategory.meta).toHaveLength(2)
  })

  it('copes with pages that carry no facts', () => {
    const report = seoReport({
      pageAnalysis: [analysedPage('/old', { facts: undefined })],
    })
    expect(compactReport(report).pageAnalysis[0].facts).toBeUndefined()
  })

  it('makes the stored report smaller', () => {
    const report = fullReport()
    expect(JSON.stringify(compactReport(report)).length).toBeLessThan(
      JSON.stringify(report).length
    )
  })
})

describe('compactReport → storage → hydrateReport', () => {
  const original = fullReport()
  const restored = hydrateReport(throughJson(compactReport(original)))

  it('keeps the summary, scores and coverage', () => {
    expect(restored.summary).toEqual(original.summary)
    expect(restored.version).toBe(3)
    expect(restored.domain).toBe(SITE)
    expect(restored.pagesScanned).toBe(2)
    expect(restored.scannedAt).toBe(original.scannedAt)
    expect(restored.durationMs).toBe(original.durationMs)
    expect(restored.categoryScores).toEqual(original.categoryScores)
    expect(restored.indexability).toEqual({ indexable: 2 })
    expect(restored.coverage).toEqual(original.coverage)
  })

  it('keeps every aggregated finding with its evidence', () => {
    expect(restored.aggregatedChecks).toEqual(original.aggregatedChecks)
    expect(restored.aggregatedChecks[0].pageBreakdown?.[0].url).toBe(
      u('/pricing')
    )
  })

  it('rebuilds the findings grouped by category', () => {
    expect(restored.checksByCategory).toEqual(original.checksByCategory)
    expect(restored.checksByCategory.meta.map((c) => c.id)).toEqual([
      'title',
      'canonical',
    ])
    expect(restored.checksByCategory.links.map((c) => c.id)).toEqual([
      'broken-internal-links',
    ])
    expect(restored.checksByCategory.content).toEqual([])
    expect(Object.keys(restored.checksByCategory)).toHaveLength(12)
  })
})

describe('hydrateReport', () => {
  it('returns a report that already has its groups untouched', () => {
    const report = fullReport()
    expect(hydrateReport(report)).toBe(report)
  })

  it('gives empty groups to a stored report with no findings list', () => {
    const stored = {
      ...compactReport(seoReport()),
      aggregatedChecks: undefined,
    } as unknown as SEOReport
    const hydrated = hydrateReport(stored)
    expect(Object.keys(hydrated.checksByCategory)).toHaveLength(12)
    expect(
      Object.values(hydrated.checksByCategory).every(
        (list) => list.length === 0
      )
    ).toBe(true)
  })
})

describe('groupByCategory', () => {
  it('lists every category, in order, even when empty', () => {
    const grouped = groupByCategory([
      aggregated({ id: 'img-alt', category: 'images' }),
      aggregated({ id: 'title', category: 'meta' }),
      aggregated({ id: 'description', category: 'meta' }),
    ])
    expect(Object.keys(grouped)).toEqual([
      'technical',
      'domain',
      'meta',
      'content',
      'links',
      'performance',
      'structured-data',
      'images',
      'social',
      'ai-search',
      'accessibility',
      'security',
    ])
    expect(grouped.meta.map((c) => c.id)).toEqual(['title', 'description'])
    expect(grouped.images.map((c) => c.id)).toEqual(['img-alt'])
    expect(grouped.security).toEqual([])
  })
})

describe('isCurrentReport', () => {
  it('is true from version 3 onwards', () => {
    expect(isCurrentReport({ version: 3 })).toBe(true)
    expect(isCurrentReport({ version: 4 })).toBe(true)
  })

  it('is false for older, unversioned or missing reports', () => {
    expect(isCurrentReport({ version: 2 })).toBe(false)
    expect(isCurrentReport({})).toBe(false)
    expect(isCurrentReport(null)).toBe(false)
    expect(isCurrentReport(undefined)).toBe(false)
  })
})

describe('hostKey', () => {
  it('reduces a URL to its lower-case hostname without www', () => {
    expect(hostKey('https://www.Example.com/pricing?plan=pro')).toBe(
      'example.com'
    )
    expect(hostKey('http://EXAMPLE.COM')).toBe('example.com')
    expect(hostKey('https://example.com:8443/')).toBe('example.com')
  })

  it('accepts a bare domain', () => {
    expect(hostKey('example.com')).toBe('example.com')
    expect(hostKey('WWW.Example.com/about')).toBe('example.com')
  })

  it('gives www and non-www the same key but keeps other subdomains apart', () => {
    expect(hostKey('https://www.example.com')).toBe(
      hostKey('https://example.com')
    )
    expect(hostKey('https://blog.example.com')).toBe('blog.example.com')
    expect(hostKey('https://www2.example.com')).toBe('www2.example.com')
    expect(hostKey('https://www.blog.example.com')).toBe('blog.example.com')
  })

  it('falls back to the lower-cased input when it is not a hostname', () => {
    expect(hostKey('Not A Host')).toBe('not a host')
    expect(hostKey('')).toBe('')
  })
})

describe('summaryColumns', () => {
  it('lifts the list columns out of the report', () => {
    expect(summaryColumns(fullReport())).toEqual({
      score: 62,
      grade: 'D',
      pagesCrawled: 2,
      errorCount: 2,
      warningCount: 0,
      noticeCount: 0,
    })
  })

  it('reads notices as 0 and derives the grade for a report that lacks them', () => {
    const report = seoReport()
    report.summary = {
      score: 91,
      criticalIssues: 0,
      warningIssues: 3,
      passedChecks: 40,
      totalChecks: 43,
      topPriorities: [],
    } as unknown as SEOReport['summary']
    expect(summaryColumns(report)).toEqual({
      score: 91,
      grade: 'A',
      pagesCrawled: 0,
      errorCount: 0,
      warningCount: 3,
      noticeCount: 0,
    })
  })
})
