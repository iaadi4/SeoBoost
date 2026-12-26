import { describe, expect, it } from 'vitest'
import {
  hasSummaryColumns,
  scoreDeltas,
  siteKey,
  summariseSites,
  toReportListItem,
  type ReportListRow,
} from '@/app/dashboard/report-list-data'

/** A finished scan as the list query returns it once summary columns exist. */
function finished(
  id: string,
  domainUrl: string,
  score: number,
  createdAt: string,
  overrides: Partial<ReportListRow> = {}
): ReportListRow {
  return {
    id,
    domainUrl,
    score,
    status: 'complete',
    createdAt: new Date(createdAt),
    ...overrides,
  }
}

describe('siteKey', () => {
  it('uses the stored host column when there is one', () => {
    expect(
      siteKey({ host: 'example.com', domainUrl: 'https://www.example.com/' })
    ).toBe('example.com')
  })

  it('derives the key from the URL: hostname, lower-case, without www', () => {
    expect(siteKey({ domainUrl: 'https://www.Example.com/pricing' })).toBe(
      'example.com'
    )
    expect(siteKey({ host: null, domainUrl: 'http://example.com' })).toBe(
      'example.com'
    )
    expect(siteKey({ host: '', domainUrl: 'https://blog.example.com/' })).toBe(
      'blog.example.com'
    )
  })

  it('gives the www and bare versions of a site the same key', () => {
    expect(siteKey({ domainUrl: 'https://www.example.com' })).toBe(
      siteKey({ domainUrl: 'https://example.com' })
    )
  })

  it('strips www from a scheme-less domain whatever its case', () => {
    expect(siteKey({ domainUrl: 'WWW.Example.com' })).toBe('example.com')
  })
})

describe('hasSummaryColumns', () => {
  const row = finished('r1', 'https://example.com', 82, '2026-03-01T10:00:00Z')

  it('is true for a finished scan with a stored grade', () => {
    expect(hasSummaryColumns({ ...row, grade: 'B' })).toBe(true)
    expect(hasSummaryColumns({ ...row, grade: 'F', score: 0 })).toBe(true)
  })

  it('is false while the grade column is empty or not a real grade', () => {
    expect(hasSummaryColumns(row)).toBe(false)
    expect(hasSummaryColumns({ ...row, grade: null })).toBe(false)
    expect(hasSummaryColumns({ ...row, grade: '' })).toBe(false)
    expect(hasSummaryColumns({ ...row, grade: 'E' })).toBe(false)
    expect(hasSummaryColumns({ ...row, grade: 'b' })).toBe(false)
  })

  it('is false for scans that are running or failed, even with a grade', () => {
    expect(hasSummaryColumns({ ...row, grade: 'B', status: 'running' })).toBe(
      false
    )
    expect(hasSummaryColumns({ ...row, grade: 'B', status: 'failed' })).toBe(
      false
    )
  })
})

describe('toReportListItem with summary columns', () => {
  it('builds the list entry from the columns alone', () => {
    const item = toReportListItem(
      finished(
        'done-1',
        'https://www.example.com',
        86,
        '2026-03-04T09:30:00.000Z',
        {
          host: 'example.com',
          grade: 'B',
          pagesCrawled: 212,
          errorCount: 3,
          warningCount: 17,
        }
      )
    )
    expect(item).toEqual({
      id: 'done-1',
      domainUrl: 'https://www.example.com',
      createdAt: '2026-03-04T09:30:00.000Z',
      status: 'complete',
      score: 86,
      grade: 'B',
      crawled: 212,
      cap: null,
      error: null,
      errors: 3,
      warnings: 17,
      delta: null,
    })
  })

  it('does not consult reportData when the columns are present', () => {
    const base = finished(
      'done-2',
      'https://example.com',
      91,
      '2026-03-04T09:30:00.000Z',
      {
        grade: 'A',
        pagesCrawled: 40,
        errorCount: 0,
        warningCount: 2,
      }
    )
    const conflicting = JSON.stringify({
      status: 'failed',
      error: 'stale payload',
      summary: { score: 12, grade: 'F' },
      coverage: { crawled: 1, cap: 50 },
    })

    for (const reportData of [conflicting, '{not json', null, undefined]) {
      expect(toReportListItem({ ...base, reportData })).toMatchObject({
        status: 'complete',
        score: 91,
        grade: 'A',
        crawled: 40,
        cap: null,
        error: null,
        errors: 0,
        warnings: 2,
      })
    }
  })

  it('keeps a zero score and zero counts as real values', () => {
    const item = toReportListItem(
      finished('done-3', 'https://example.com', 0, '2026-03-04T09:30:00.000Z', {
        grade: 'F',
        pagesCrawled: 0,
        errorCount: 0,
        warningCount: 0,
      })
    )
    expect(item).toMatchObject({
      score: 0,
      grade: 'F',
      crawled: 0,
      errors: 0,
      warnings: 0,
    })
  })

  it('reports unknown counts as null rather than zero', () => {
    const item = toReportListItem(
      finished(
        'done-4',
        'https://example.com',
        74,
        '2026-03-04T09:30:00.000Z',
        { grade: 'C' }
      )
    )
    expect(item).toMatchObject({
      grade: 'C',
      crawled: null,
      errors: null,
      warnings: null,
    })
  })

  it('falls back to the stored payload when the grade column is missing', () => {
    const item = toReportListItem(
      finished('old-1', 'https://example.com', 78, '2026-03-04T09:30:00.000Z', {
        pagesCrawled: 999,
        errorCount: 9,
        reportData: JSON.stringify({
          summary: { score: 78, grade: 'C' },
          coverage: { crawled: 50, cap: 50 },
        }),
      })
    )
    expect(item).toMatchObject({
      grade: 'C',
      crawled: 50,
      cap: 50,
      errors: null,
      warnings: null,
    })
  })
})

describe('scoreDeltas', () => {
  it('compares each scan with the one before it for the same site', () => {
    const deltas = scoreDeltas([
      finished('s1', 'https://example.com', 60, '2026-01-01T00:00:00Z'),
      finished('s2', 'https://example.com', 72, '2026-02-01T00:00:00Z'),
      finished('s3', 'https://example.com', 65, '2026-03-01T00:00:00Z'),
    ])
    expect(Object.fromEntries(deltas)).toEqual({ s2: 12, s3: -7 })
  })

  it('has no entry for the first scan of a site', () => {
    const deltas = scoreDeltas([
      finished('only', 'https://example.com', 60, '2026-01-01T00:00:00Z'),
    ])
    expect(deltas.has('only')).toBe(false)
    expect(deltas.size).toBe(0)
  })

  it('works out the order itself, whatever order the rows arrive in', () => {
    const deltas = scoreDeltas([
      finished('newest', 'https://example.com', 90, '2026-03-01T00:00:00Z'),
      finished('oldest', 'https://example.com', 50, '2026-01-01T00:00:00Z'),
      finished('middle', 'https://example.com', 70, '2026-02-01T00:00:00Z'),
    ])
    expect(Object.fromEntries(deltas)).toEqual({ middle: 20, newest: 20 })
  })

  it('keeps different sites apart', () => {
    const deltas = scoreDeltas([
      finished('a1', 'https://alpha.example', 40, '2026-01-01T00:00:00Z'),
      finished('b1', 'https://beta.example', 95, '2026-01-02T00:00:00Z'),
      finished('a2', 'https://alpha.example', 45, '2026-01-03T00:00:00Z'),
      finished('b2', 'https://beta.example', 95, '2026-01-04T00:00:00Z'),
    ])
    expect(Object.fromEntries(deltas)).toEqual({ a2: 5, b2: 0 })
  })

  it('treats www, non-www and the host column as the same site', () => {
    const deltas = scoreDeltas([
      finished('w1', 'https://www.example.com', 50, '2026-01-01T00:00:00Z'),
      finished('w2', 'http://example.com/', 58, '2026-01-02T00:00:00Z'),
      finished('w3', 'https://EXAMPLE.com', 61, '2026-01-03T00:00:00Z', {
        host: 'example.com',
      }),
    ])
    expect(Object.fromEntries(deltas)).toEqual({ w2: 8, w3: 3 })
  })

  it('does not reorder the rows it was given', () => {
    const rows = [
      finished('late', 'https://example.com', 90, '2026-03-01T00:00:00Z'),
      finished('early', 'https://example.com', 50, '2026-01-01T00:00:00Z'),
    ]
    scoreDeltas(rows)
    expect(rows.map((row) => row.id)).toEqual(['late', 'early'])
  })
})

describe('summariseSites', () => {
  it('returns nothing for no scans', () => {
    expect(summariseSites([])).toEqual([])
  })

  it('summarises each site from its latest scan', () => {
    const sites = summariseSites([
      finished(
        'a1',
        'https://www.alpha.example',
        62,
        '2026-01-10T08:00:00.000Z',
        { grade: 'D' }
      ),
      finished('a2', 'https://alpha.example/', 81, '2026-02-10T08:00:00.000Z', {
        grade: 'B',
      }),
    ])
    expect(sites).toEqual([
      {
        host: 'alpha.example',
        domainUrl: 'https://alpha.example/',
        latestId: 'a2',
        latestAt: '2026-02-10T08:00:00.000Z',
        score: 81,
        grade: 'B',
        delta: 19,
        scans: 2,
        trend: [62, 81],
      },
    ])
  })

  it('has no delta for a site scanned once', () => {
    const [site] = summariseSites([
      finished('only', 'https://example.com', 88, '2026-01-10T08:00:00.000Z', {
        grade: 'B',
      }),
    ])
    expect(site.delta).toBeNull()
    expect(site.scans).toBe(1)
    expect(site.trend).toEqual([88])
  })

  it('lists the most recently scanned site first', () => {
    const sites = summariseSites([
      finished('old-site', 'https://old.example', 70, '2026-01-01T00:00:00Z'),
      finished('new-site-1', 'https://new.example', 40, '2025-12-01T00:00:00Z'),
      finished('new-site-2', 'https://new.example', 55, '2026-03-01T00:00:00Z'),
      finished('mid-site', 'https://mid.example', 90, '2026-02-01T00:00:00Z'),
    ])
    expect(sites.map((site) => [site.host, site.latestId])).toEqual([
      ['new.example', 'new-site-2'],
      ['mid.example', 'mid-site'],
      ['old.example', 'old-site'],
    ])
  })

  it('derives the grade from the score when the column is empty or invalid', () => {
    const sites = summariseSites([
      finished('a', 'https://a.example', 91, '2026-01-03T00:00:00Z'),
      finished('b', 'https://b.example', 79, '2026-01-02T00:00:00Z', {
        grade: null,
      }),
      finished('c', 'https://c.example', 59, '2026-01-01T00:00:00Z', {
        grade: 'Z',
      }),
    ])
    expect(sites.map((site) => site.grade)).toEqual(['A', 'C', 'F'])
  })

  it('keeps the trend oldest to newest and only the last twelve scans', () => {
    const rows = Array.from({ length: 15 }, (_, i) =>
      finished(
        `scan-${i + 1}`,
        'https://example.com',
        50 + i,
        `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00Z`
      )
    ).reverse()
    const [site] = summariseSites(rows)

    expect(site.scans).toBe(15)
    expect(site.trend).toEqual([53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64])
    expect(site.latestId).toBe('scan-15')
    expect(site.score).toBe(64)
    expect(site.delta).toBe(1)
  })

  it('reports a falling score as a negative delta', () => {
    const [site] = summariseSites([
      finished('before', 'https://example.com', 84, '2026-01-01T00:00:00Z'),
      finished('after', 'https://example.com', 71, '2026-02-01T00:00:00Z'),
    ])
    expect(site.delta).toBe(-13)
    expect(site.grade).toBe('C')
  })
})

describe('scans from before the engine change', () => {
  // The old engine stored no grade and scored on a different scale.
  const old1 = finished('old-1', 'https://example.com', 80, '2025-11-01T00:00:00Z')
  const old2 = finished('old-2', 'https://example.com', 82, '2025-12-01T00:00:00Z')
  const new1 = finished('new-1', 'https://example.com', 61, '2026-02-01T00:00:00Z', {
    grade: 'D',
  })
  const new2 = finished('new-2', 'https://example.com', 66, '2026-03-01T00:00:00Z', {
    grade: 'D',
  })

  it('does not report a score change across the two engines', () => {
    const deltas = scoreDeltas([new2, old1, new1, old2])

    expect(deltas.get('old-2')).toBe(2)
    expect(deltas.has('new-1')).toBe(false)
    expect(deltas.get('new-2')).toBe(5)
  })

  it('shows no change for the first scan on the new engine', () => {
    const [site] = summariseSites([old1, old2, new1])

    expect(site.score).toBe(61)
    expect(site.delta).toBeNull()
    expect(site.trend).toEqual([61])
    expect(site.scans).toBe(3)
  })

  it('compares and trends new-engine scans among themselves', () => {
    const [site] = summariseSites([old1, old2, new1, new2])

    expect(site.delta).toBe(5)
    expect(site.trend).toEqual([61, 66])
    expect(site.scans).toBe(4)
  })

  it('still compares old scans with each other when that is all there is', () => {
    const [site] = summariseSites([old1, old2])

    expect(site.delta).toBe(2)
    expect(site.trend).toEqual([80, 82])
  })
})
