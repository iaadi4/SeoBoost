import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CrawledPage } from '@/lib/report-types'
import {
  aggregated,
  htmlPage,
  link,
  redirectPage,
  seoReport,
  SITE,
} from '@/tests/helpers/crawl'

// An in-memory stand-in for the two tables these loaders read. It answers
// only the query shapes lib/report-access.ts uses.
type PageRow = {
  reportId: string
  seq: number
  url: string
  linkTargets: string[]
  data: CrawledPage
}
type ReportRow = {
  id: string
  userId: string
  status: string
  host: string
  createdAt: Date
  score: number
  grade: string | null
  pagesCrawled: number | null
  errorCount: number | null
  warningCount: number | null
  reportData: string
}

const db = { pages: [] as PageRow[], reports: [] as ReportRow[] }
const reportQueries: Array<Record<string, unknown>> = []

type PageWhere = {
  reportId?: string
  url?: string | { not: string }
  linkTargets?: { has?: string; hasSome?: string[] }
  data?: { path: string[]; equals: unknown }
  OR?: PageWhere[]
}

function pageMatches(row: PageRow, where: PageWhere): boolean {
  if (where.reportId != null && row.reportId !== where.reportId) return false
  if (typeof where.url === 'string' && row.url !== where.url) return false
  if (typeof where.url === 'object' && row.url === where.url.not) return false
  const targets = where.linkTargets
  if (targets?.has != null && !row.linkTargets.includes(targets.has))
    return false
  if (
    targets?.hasSome &&
    !targets.hasSome.some((t) => row.linkTargets.includes(t))
  ) {
    return false
  }
  if (where.data) {
    let value: unknown = row.data
    for (const key of where.data.path) {
      value = (value as Record<string, unknown> | undefined)?.[key]
    }
    if (value !== where.data.equals) return false
  }
  if (where.OR && !where.OR.some((clause) => pageMatches(row, clause)))
    return false
  return true
}

function findPages(args: { where: PageWhere; take?: number }) {
  const rows = db.pages
    .filter((row) => pageMatches(row, args.where))
    .sort((a, b) => a.seq - b.seq)
  return args.take == null ? rows : rows.slice(0, args.take)
}

vi.mock('@/lib/prisma', () => ({
  default: {
    scanPage: {
      findFirst: async (args: { where: PageWhere }) =>
        findPages(args)[0] ?? null,
      findMany: async (args: { where: PageWhere; take?: number }) =>
        findPages(args),
      count: async (args: { where: PageWhere }) => findPages(args).length,
    },
    domainReport: {
      findMany: async (args: {
        where: {
          userId: string
          status: string
          host: string
          createdAt?: { lte?: Date }
        }
        orderBy: { createdAt: 'asc' | 'desc' }
        take?: number
      }) => {
        reportQueries.push(args)
        const { where } = args
        const rows = db.reports
          .filter(
            (row) =>
              row.userId === where.userId &&
              row.status === where.status &&
              row.host === where.host &&
              (where.createdAt?.lte == null ||
                row.createdAt <= where.createdAt.lte)
          )
          .sort((a, b) =>
            args.orderBy.createdAt === 'asc'
              ? a.createdAt.getTime() - b.createdAt.getTime()
              : b.createdAt.getTime() - a.createdAt.getTime()
          )
        return (args.take == null ? rows : rows.slice(0, args.take)).map(
          (row) => ({
            ...row,
          })
        )
      },
      findUnique: async (args: { where: { id: string } }) =>
        db.reports.find((row) => row.id === args.where.id) ?? null,
    },
  },
}))

const { loadHistory, loadPageDetail } = await import('@/lib/report-access')
const { buildLinkGraph } = await import('@/lib/link-graph')

const REPORT = 'report-1'
const u = (path: string) => `${SITE}${path}`

function storePages(pages: CrawledPage[]) {
  db.pages = pages.map((page, seq) => ({
    reportId: REPORT,
    seq,
    url: page.url,
    linkTargets: page.links.map((l) => l.to),
    data: page,
  }))
}

/** What the pages table shows beside each URL. */
function graphInlinks(pages: CrawledPage[], url: string): number {
  return buildLinkGraph(pages, u('/')).inlinks.get(url)?.length ?? 0
}

beforeEach(() => {
  db.pages = []
  db.reports = []
  reportQueries.length = 0
})

describe('loadPageDetail: pages linking here', () => {
  it('counts links that arrive through a redirect, like the inlink count does', async () => {
    const sources = Array.from({ length: 30 }, (_, i) =>
      htmlPage(u(`/post-${i}`), { links: [link(u('/old'), `Post ${i} link`)] })
    )
    const pages = [
      htmlPage(u('/'), { links: sources.map((p) => link(p.url)) }),
      redirectPage(u('/old'), u('/new')),
      htmlPage(u('/new')),
      ...sources,
    ]
    storePages(pages)

    const detail = await loadPageDetail(REPORT, u('/new'))

    expect(graphInlinks(pages, u('/new'))).toBe(30)
    expect(detail?.inlinkCount).toBe(30)
    expect(detail?.inlinks).toHaveLength(30)
    expect(detail?.inlinks[0]).toEqual({
      from: u('/post-0'),
      anchor: 'Post 0 link',
      nofollow: false,
    })
  })

  it('shows none for the redirecting URL itself, whose links are credited to its destination', async () => {
    const pages = [
      htmlPage(u('/'), { links: [link(u('/old'))] }),
      redirectPage(u('/old'), u('/new')),
      htmlPage(u('/new')),
    ]
    storePages(pages)

    const detail = await loadPageDetail(REPORT, u('/old'))

    expect(graphInlinks(pages, u('/old'))).toBe(0)
    expect(detail?.inlinkCount).toBe(0)
    expect(detail?.inlinks).toEqual([])
  })

  it('keeps the links to a redirect whose destination was never crawled', async () => {
    const pages = [
      htmlPage(u('/'), { links: [link(u('/out'), 'Leaving')] }),
      redirectPage(u('/out'), 'https://elsewhere.example/'),
    ]
    storePages(pages)

    const detail = await loadPageDetail(REPORT, u('/out'))

    expect(graphInlinks(pages, u('/out'))).toBe(1)
    expect(detail?.inlinkCount).toBe(1)
    expect(detail?.inlinks).toEqual([
      { from: u('/'), anchor: 'Leaving', nofollow: false },
    ])
  })

  it('counts a page once when it links both directly and through a redirect', async () => {
    const pages = [
      htmlPage(u('/'), {
        links: [link(u('/new'), 'Direct'), link(u('/old'), 'Via the old URL')],
      }),
      redirectPage(u('/old'), u('/new')),
      htmlPage(u('/new')),
    ]
    storePages(pages)

    const detail = await loadPageDetail(REPORT, u('/new'))

    expect(graphInlinks(pages, u('/new'))).toBe(1)
    expect(detail?.inlinkCount).toBe(1)
    expect(detail?.inlinks).toEqual([
      { from: u('/'), anchor: 'Direct', nofollow: false },
    ])
  })

  it('follows a chain of redirects to the page', async () => {
    const pages = [
      htmlPage(u('/'), { links: [link(u('/first'), 'Old old link')] }),
      redirectPage(u('/first'), u('/second')),
      redirectPage(u('/second'), u('/final')),
      htmlPage(u('/final')),
    ]
    storePages(pages)

    const detail = await loadPageDetail(REPORT, u('/final'))

    expect(graphInlinks(pages, u('/final'))).toBe(1)
    expect(detail?.inlinkCount).toBe(1)
    expect(detail?.inlinks[0]?.anchor).toBe('Old old link')
  })

  it('does not count a page linking to itself', async () => {
    const pages = [
      htmlPage(u('/'), { links: [link(u('/about'))] }),
      htmlPage(u('/about'), { links: [link(u('/about'), 'Back to top')] }),
    ]
    storePages(pages)

    const detail = await loadPageDetail(REPORT, u('/about'))

    expect(graphInlinks(pages, u('/about'))).toBe(1)
    expect(detail?.inlinkCount).toBe(1)
    expect(detail?.inlinks.map((l) => l.from)).toEqual([u('/')])
  })

  it('does not mix in pages from another report', async () => {
    const pages = [
      htmlPage(u('/'), { links: [link(u('/about'))] }),
      htmlPage(u('/about')),
    ]
    storePages(pages)
    db.pages.push({
      reportId: 'someone-elses-report',
      seq: 0,
      url: u('/other'),
      linkTargets: [u('/about')],
      data: htmlPage(u('/other'), { links: [link(u('/about'))] }),
    })

    expect((await loadPageDetail(REPORT, u('/about')))?.inlinkCount).toBe(1)
  })

  it('returns null for a URL the scan did not record', async () => {
    storePages([htmlPage(u('/'))])

    expect(await loadPageDetail(REPORT, u('/missing'))).toBeNull()
  })
})

describe('loadHistory', () => {
  function completeReport(score: number) {
    return JSON.stringify({
      ...seoReport({
        aggregatedChecks: [aggregated({ id: 'title' })],
        summary: {
          score,
          grade: 'B',
          criticalIssues: 0,
          warningIssues: 0,
          noticeIssues: 0,
          passedChecks: 1,
          totalChecks: 1,
          topPriorities: [],
        },
      }),
      status: 'complete',
    })
  }

  /** `count` finished scans of one site, a day apart, scores 1…count. */
  function seedScans(count: number) {
    db.reports = Array.from({ length: count }, (_, i) => ({
      id: `scan-${i + 1}`,
      userId: 'user-1',
      status: 'complete',
      host: 'example.com',
      createdAt: new Date(Date.UTC(2026, 0, 1 + i)),
      score: i + 1,
      grade: 'B',
      pagesCrawled: 10,
      errorCount: 0,
      warningCount: 0,
      reportData: completeReport(i + 1),
    }))
    // Noise that must never show up: another user, another site, a failure.
    db.reports.push(
      { ...db.reports[0]!, id: 'other-user', userId: 'user-2' },
      { ...db.reports[0]!, id: 'other-site', host: 'other.example' },
      { ...db.reports[0]!, id: 'failed', status: 'failed' }
    )
  }

  function recordFor(id: string) {
    const row = db.reports.find((r) => r.id === id)!
    return {
      id: row.id,
      userId: row.userId,
      host: row.host,
      domainUrl: 'https://example.com',
      createdAt: row.createdAt,
    }
  }

  const current = (score: number) =>
    seoReport({
      aggregatedChecks: [aggregated({ id: 'title' })],
      summary: {
        score,
        grade: 'B',
        criticalIssues: 0,
        warningIssues: 0,
        noticeIssues: 0,
        passedChecks: 1,
        totalChecks: 1,
        topPriorities: [],
      },
    })

  it('ends on the scan being viewed and compares it with the one just before, past 60 scans', async () => {
    seedScans(70)

    const history = await loadHistory(recordFor('scan-70'), current(70))

    expect(history.points).toHaveLength(60)
    expect(history.points[0]?.id).toBe('scan-11')
    expect(history.points[59]?.id).toBe('scan-70')
    expect(history.comparison?.previousId).toBe('scan-69')
    expect(history.comparison?.scoreDelta).toBe(1)
  })

  it('lists points oldest first', async () => {
    seedScans(5)

    const history = await loadHistory(recordFor('scan-5'), current(5))

    expect(history.points.map((p) => p.id)).toEqual([
      'scan-1',
      'scan-2',
      'scan-3',
      'scan-4',
      'scan-5',
    ])
    expect(history.points.map((p) => p.score)).toEqual([1, 2, 3, 4, 5])
  })

  it('stops at the scan being viewed when newer ones exist', async () => {
    seedScans(70)

    const history = await loadHistory(recordFor('scan-30'), current(30))

    expect(history.points).toHaveLength(30)
    expect(history.points.at(-1)?.id).toBe('scan-30')
    expect(history.comparison?.previousId).toBe('scan-29')
  })

  it('has no comparison for a first scan', async () => {
    seedScans(1)

    const history = await loadHistory(recordFor('scan-1'), current(1))

    expect(history.points.map((p) => p.id)).toEqual(['scan-1'])
    expect(history.comparison).toBeNull()
  })

  it('asks for the newest rows first, so the limit drops the oldest', async () => {
    seedScans(3)

    await loadHistory(recordFor('scan-3'), current(3))

    expect(reportQueries[0]).toMatchObject({
      orderBy: { createdAt: 'desc' },
      take: 60,
    })
  })
})
