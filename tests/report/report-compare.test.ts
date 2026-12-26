import { describe, expect, it } from 'vitest'
import type {
  AggregatedCheck,
  CategoryScore,
  CheckCategory,
  SEOReport,
} from '@/lib/report-types'
import { compareReports } from '@/lib/report-compare'
import { aggregated, seoReport } from '@/tests/helpers/crawl'

function failing(
  id: string,
  tier: 'error' | 'warning' | 'notice',
  issueCount: number,
  overrides: Partial<AggregatedCheck> = {}
): AggregatedCheck {
  return aggregated({
    id,
    label: `Label for ${id}`,
    status: tier === 'error' ? 'critical' : 'warning',
    tier,
    issueCount,
    ...overrides,
  })
}

function passing(
  id: string,
  overrides: Partial<AggregatedCheck> = {}
): AggregatedCheck {
  return aggregated({
    id,
    label: `Label for ${id}`,
    status: 'good',
    tier: 'pass',
    issueCount: 0,
    ...overrides,
  })
}

function scan(
  checks: AggregatedCheck[],
  overrides: Partial<SEOReport> = {}
): SEOReport {
  return seoReport({ aggregatedChecks: checks, ...overrides })
}

function category(name: CheckCategory, score: number | null): CategoryScore {
  return {
    category: name,
    score,
    errors: 0,
    warnings: 0,
    notices: 0,
    passed: 0,
  }
}

const ids = (changes: Array<{ id: string }>) =>
  changes.map((change) => change.id)

describe('compareReports: what changed per check', () => {
  it('lists a check that passed before and fails now as introduced', () => {
    const result = compareReports(
      scan([failing('title', 'error', 4, { category: 'content' })]),
      scan([passing('title', { category: 'content' })])
    )
    expect(result.introduced).toEqual([
      {
        id: 'title',
        label: 'Label for title',
        category: 'content',
        tier: 'error',
        previousTier: 'pass',
        affected: 4,
        previousAffected: 0,
      },
    ])
    expect(result.resolved).toEqual([])
    expect(result.worsened).toEqual([])
    expect(result.improved).toEqual([])
  })

  it('does not call an issue introduced when the earlier scan never ran that check', () => {
    const result = compareReports(
      scan([failing('hreflang-reciprocity', 'warning', 2)]),
      scan([])
    )
    expect(result.introduced).toEqual([])
    expect(result.worsened).toEqual([])
  })

  it('lists a check that failed before and passes now as resolved', () => {
    const result = compareReports(
      scan([passing('broken-internal-links', { category: 'links' })]),
      scan([
        failing('broken-internal-links', 'error', 7, { category: 'links' }),
      ])
    )
    expect(result.resolved).toEqual([
      {
        id: 'broken-internal-links',
        label: 'Label for broken-internal-links',
        category: 'links',
        tier: 'pass',
        previousTier: 'error',
        affected: 0,
        previousAffected: 7,
      },
    ])
    expect(result.introduced).toEqual([])
  })

  it('does not call an issue resolved just because the new scan did not run the check', () => {
    const result = compareReports(
      scan([]),
      scan([failing('cwv-lcp', 'error', 1)])
    )
    expect(result.resolved).toEqual([])
  })

  it('lists a still-failing check as worsened when it affects more pages', () => {
    const result = compareReports(
      scan([failing('img-alt', 'warning', 12)]),
      scan([failing('img-alt', 'warning', 5)])
    )
    expect(result.worsened).toMatchObject([
      {
        id: 'img-alt',
        tier: 'warning',
        previousTier: 'warning',
        affected: 12,
        previousAffected: 5,
      },
    ])
    expect(result.improved).toEqual([])
  })

  it('lists a still-failing check as worsened when its severity rose', () => {
    const result = compareReports(
      scan([failing('canonical', 'error', 3)]),
      scan([failing('canonical', 'warning', 3)])
    )
    expect(result.worsened).toMatchObject([
      { id: 'canonical', tier: 'error', previousTier: 'warning' },
    ])
  })

  it('lists a still-failing check as improved when it affects fewer pages', () => {
    const result = compareReports(
      scan([failing('img-alt', 'warning', 2)]),
      scan([failing('img-alt', 'warning', 9)])
    )
    expect(result.improved).toMatchObject([
      {
        id: 'img-alt',
        tier: 'warning',
        previousTier: 'warning',
        affected: 2,
        previousAffected: 9,
      },
    ])
    expect(result.worsened).toEqual([])
    expect(result.resolved).toEqual([])
  })

  it('lists a still-failing check as improved when its severity dropped', () => {
    const result = compareReports(
      scan([failing('description', 'notice', 6)]),
      scan([failing('description', 'warning', 6)])
    )
    expect(result.improved).toMatchObject([
      { id: 'description', tier: 'notice', previousTier: 'warning' },
    ])
  })

  it('counts higher severity as worse even when fewer pages are affected', () => {
    const result = compareReports(
      scan([failing('canonical', 'error', 1)]),
      scan([failing('canonical', 'warning', 8)])
    )
    expect(ids(result.worsened)).toEqual(['canonical'])
    expect(result.improved).toEqual([])
  })

  it('counts more affected pages as worse even at a lower severity', () => {
    const result = compareReports(
      scan([failing('canonical', 'notice', 20)]),
      scan([failing('canonical', 'warning', 8)])
    )
    expect(ids(result.worsened)).toEqual(['canonical'])
    expect(result.improved).toEqual([])
  })

  it('leaves an unchanged issue, and checks passing both times, out of every list', () => {
    const result = compareReports(
      scan([failing('img-alt', 'warning', 5), passing('title')]),
      scan([failing('img-alt', 'warning', 5), passing('title')])
    )
    expect(result.introduced).toEqual([])
    expect(result.resolved).toEqual([])
    expect(result.worsened).toEqual([])
    expect(result.improved).toEqual([])
  })

  it('reads severity from status on older reports that have no tier', () => {
    const legacy = (
      id: string,
      status: AggregatedCheck['status'],
      issueCount: number
    ) => aggregated({ id, status, issueCount })
    const result = compareReports(
      scan([
        legacy('title', 'critical', 2),
        legacy('description', 'good', 0),
        legacy('h1', 'warning', 1),
      ]),
      scan([
        legacy('title', 'warning', 2),
        legacy('description', 'warning', 3),
        legacy('h1', 'good', 0),
      ])
    )
    expect(result.worsened).toMatchObject([
      { id: 'title', tier: 'error', previousTier: 'warning' },
    ])
    expect(result.resolved).toMatchObject([
      {
        id: 'description',
        tier: 'pass',
        previousTier: 'warning',
        previousAffected: 3,
      },
    ])
    expect(result.introduced).toMatchObject([
      { id: 'h1', tier: 'warning', previousTier: 'pass' },
    ])
  })

  it('sorts each list with the most severe change first', () => {
    const result = compareReports(
      scan([
        failing('favicon', 'notice', 1),
        failing('title', 'error', 1),
        failing('description', 'warning', 1),
        passing('caching'),
        passing('ssl'),
      ]),
      scan([
        passing('favicon'),
        passing('title'),
        passing('description'),
        failing('caching', 'notice', 1),
        failing('ssl', 'error', 1),
      ])
    )
    expect(ids(result.introduced)).toEqual(['title', 'description', 'favicon'])
    expect(ids(result.resolved)).toEqual(['ssl', 'caching'])
  })
})

describe('compareReports: headline deltas', () => {
  function summarised(
    score: number,
    errors: number,
    warnings: number,
    pages: number
  ): SEOReport {
    const report = scan([], { pagesScanned: pages })
    report.summary = {
      ...report.summary,
      score,
      criticalIssues: errors,
      warningIssues: warnings,
    }
    return report
  }

  it('reports score, page and issue-count changes against the earlier scan', () => {
    const previous = summarised(64, 9, 14, 40)
    previous.scannedAt = '2026-02-01T08:00:00.000Z'
    const result = compareReports(
      summarised(78, 4, 17, 52),
      previous,
      'report-prev'
    )

    expect(result).toMatchObject({
      previousId: 'report-prev',
      previousScannedAt: '2026-02-01T08:00:00.000Z',
      previousScore: 64,
      scoreDelta: 14,
      pagesDelta: 12,
      errorsDelta: -5,
      warningsDelta: 3,
    })
  })

  it('reports negative deltas when the site got worse', () => {
    const result = compareReports(
      summarised(55, 12, 3, 30),
      summarised(70, 5, 3, 45)
    )
    expect(result.scoreDelta).toBe(-15)
    expect(result.pagesDelta).toBe(-15)
    expect(result.errorsDelta).toBe(7)
    expect(result.warningsDelta).toBe(0)
    expect(result.previousId).toBeUndefined()
  })
})

describe('compareReports: category deltas', () => {
  it('lists only categories whose score changed, with the new score and the change', () => {
    const result = compareReports(
      scan([], {
        categoryScores: [
          category('meta', 82),
          category('links', 40),
          category('content', 90),
        ],
      }),
      scan([], {
        categoryScores: [
          category('meta', 70),
          category('links', 55),
          category('content', 90),
        ],
      })
    )
    expect(result.categoryDeltas).toEqual([
      { category: 'meta', score: 82, delta: 12 },
      { category: 'links', score: 40, delta: -15 },
    ])
  })

  it('skips a category that has no score in either scan', () => {
    const result = compareReports(
      scan([], {
        categoryScores: [
          category('performance', null),
          category('images', 75),
          category('social', 60),
          category('security', 88),
        ],
      }),
      scan([], {
        categoryScores: [
          category('performance', 50),
          category('images', null),
          // social missing from the earlier scan
          category('security', 80),
        ],
      })
    )
    expect(result.categoryDeltas).toEqual([
      { category: 'security', score: 88, delta: 8 },
    ])
  })

  it('reports a category that dropped to zero', () => {
    const result = compareReports(
      scan([], { categoryScores: [category('links', 0)] }),
      scan([], { categoryScores: [category('links', 35)] })
    )
    expect(result.categoryDeltas).toEqual([
      { category: 'links', score: 0, delta: -35 },
    ])
  })

  it('has no category deltas when either report lacks category scores', () => {
    const withScores = scan([], { categoryScores: [category('meta', 80)] })
    expect(compareReports(withScores, scan([])).categoryDeltas).toEqual([])
    expect(compareReports(scan([]), withScores).categoryDeltas).toEqual([])
  })
})

describe('checks that are only recorded when they fail', () => {
  // fetch-error, soft-404, placeholder-links and meta-refresh have no entry
  // in a report whose pages all passed them.
  it('lists one as new when the earlier scan had no entry for it', () => {
    const result = compareReports(
      scan([failing('fetch-error', 'error', 10)]),
      scan([passing('title')])
    )

    expect(ids(result.introduced)).toEqual(['fetch-error'])
    expect(result.introduced[0]).toMatchObject({
      tier: 'error',
      previousTier: 'pass',
      affected: 10,
      previousAffected: 0,
    })
  })

  it('lists one as fixed when the current scan has no entry for it', () => {
    const result = compareReports(
      scan([passing('title')]),
      scan([failing('soft-404', 'warning', 4)])
    )

    expect(ids(result.resolved)).toEqual(['soft-404'])
    expect(result.resolved[0]).toMatchObject({
      label: 'Label for soft-404',
      tier: 'pass',
      previousTier: 'warning',
      affected: 0,
      previousAffected: 4,
    })
  })

  it('covers all four such checks', () => {
    const implicit = ['fetch-error', 'soft-404', 'placeholder-links', 'meta-refresh']
    const failingNow = scan(implicit.map((id) => failing(id, 'warning', 1)))

    expect(ids(compareReports(failingNow, scan([])).introduced).sort()).toEqual(
      [...implicit].sort()
    )
    expect(ids(compareReports(scan([]), failingNow).resolved).sort()).toEqual(
      [...implicit].sort()
    )
  })

  it('still says nothing about an ordinary check the other scan did not run', () => {
    const result = compareReports(
      scan([failing('brand-new-check', 'error', 3)]),
      scan([failing('retired-check', 'error', 3)])
    )

    expect(result.introduced).toEqual([])
    expect(result.resolved).toEqual([])
  })
})
