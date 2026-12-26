import prisma from '@/lib/prisma'
import { compareReports, type ReportComparison } from '@/lib/report-compare'
import { hostKey, isCurrentReport, pageFromRow } from '@/lib/report-store'
import type { CrawledPage, PageLink, SEOReport } from '@/lib/report-types'
import { readCompleteReport } from '@/lib/scan-job'

/** Who is asking for a report: its owner, or someone holding its share link. */
export type ReportViewer = { userId: string } | { shareToken: string }

export type ReportRecord = NonNullable<
  Awaited<ReturnType<typeof prisma.domainReport.findUnique>>
>

/** The report row if this viewer may read it, otherwise null. */
export async function findReportForViewer(
  id: string,
  viewer: ReportViewer
): Promise<ReportRecord | null> {
  const record = await prisma.domainReport.findUnique({ where: { id } })
  if (!record) return null
  if ('userId' in viewer) return record.userId === viewer.userId ? record : null
  if (!record.shareToken || record.shareToken !== viewer.shareToken) return null
  // A share link only ever exposes a finished report.
  return record.status === 'complete' ? record : null
}

export async function findSharedReport(
  token: string
): Promise<ReportRecord | null> {
  if (!token || token.length < 16) return null
  const record = await prisma.domainReport.findUnique({
    where: { shareToken: token },
  })
  return record && record.status === 'complete' ? record : null
}

export interface InboundLink {
  from: string
  anchor: string
  nofollow: boolean
}

export interface PageDetail {
  page: CrawledPage
  inlinks: InboundLink[]
  inlinkCount: number
}

const INLINK_SAMPLE = 50
/** Same limit the link graph uses when it follows redirect records. */
const MAX_REDIRECT_FOLLOW = 5
const MAX_REDIRECT_ALIASES = 200

/**
 * Crawled URLs that redirect to `url`, directly or through other redirects.
 * The link graph credits a link to one of these to `url` itself.
 */
async function redirectAliases(reportId: string, url: string): Promise<string[]> {
  const aliases = new Set<string>()
  let frontier = [url]
  for (let hop = 0; hop < MAX_REDIRECT_FOLLOW && frontier.length > 0; hop++) {
    const rows = await prisma.scanPage.findMany({
      where: {
        reportId,
        OR: frontier.map((target) => ({
          data: { path: ['facts', 'redirectTo'], equals: target },
        })),
      },
      select: { url: true },
      take: MAX_REDIRECT_ALIASES,
    })
    frontier = []
    for (const row of rows) {
      if (row.url === url || aliases.has(row.url)) continue
      if (aliases.size >= MAX_REDIRECT_ALIASES) break
      aliases.add(row.url)
      frontier.push(row.url)
    }
  }
  return [...aliases]
}

export async function loadPageDetail(
  reportId: string,
  url: string
): Promise<PageDetail | null> {
  const row = await prisma.scanPage.findFirst({
    where: { reportId, url },
    select: { data: true },
  })
  const page = row ? pageFromRow(row.data) : null
  if (!page) return null

  // The inlink count in the pages table comes from the link graph, which
  // credits a link to a redirect to the page the redirect ends on. Match it:
  // a redirect whose destination was crawled has no inlinks of its own, and
  // any other page also counts links that reach it through a redirect.
  const redirectTo =
    page.facts?.indexability === 'redirect' ? page.facts.redirectTo : undefined
  if (redirectTo && redirectTo !== url) {
    const destination = await prisma.scanPage.findFirst({
      where: { reportId, url: redirectTo },
      select: { url: true },
    })
    if (destination) return { page, inlinks: [], inlinkCount: 0 }
  }

  const targets = [url, ...(await redirectAliases(reportId, url))]
  const where = {
    reportId,
    url: { not: url },
    linkTargets: { hasSome: targets },
  }
  const [sources, inlinkCount] = await Promise.all([
    prisma.scanPage.findMany({
      where,
      select: { url: true, data: true },
      orderBy: { seq: 'asc' },
      take: INLINK_SAMPLE,
    }),
    prisma.scanPage.count({ where }),
  ])

  const inlinks: InboundLink[] = []
  const wanted = new Set(targets)
  for (const source of sources) {
    if (source.url === url) continue
    const links = (pageFromRow(source.data)?.links ?? []) as PageLink[]
    const link =
      links.find((l) => l.to === url) ?? links.find((l) => wanted.has(l.to))
    inlinks.push({
      from: source.url,
      anchor: link?.anchor ?? '',
      nofollow: Boolean(link?.nofollow),
    })
  }
  return { page, inlinks, inlinkCount }
}

export async function loadAllPages(reportId: string): Promise<CrawledPage[]> {
  const rows = await prisma.scanPage.findMany({
    where: { reportId },
    orderBy: { seq: 'asc' },
    select: { data: true },
  })
  const pages: CrawledPage[] = []
  for (const row of rows) {
    const page = pageFromRow(row.data)
    if (page) pages.push(page)
  }
  return pages
}

export interface HistoryPoint {
  id: string
  createdAt: string
  score: number
  grade: string | null
  pagesCrawled: number | null
  errors: number | null
  warnings: number | null
}

export interface ReportHistory {
  points: HistoryPoint[]
  comparison: ReportComparison | null
}

/** How many scans the score history shows. */
const HISTORY_POINTS = 60

/**
 * This scan and the ones before it for the same site and user, oldest first:
 * the most recent `HISTORY_POINTS`, so the scan being viewed and the one
 * just before it are always included.
 */
export async function loadHistory(
  record: Pick<
    ReportRecord,
    'id' | 'userId' | 'host' | 'domainUrl' | 'createdAt'
  >,
  current: SEOReport
): Promise<ReportHistory> {
  const host = record.host ?? hostKey(record.domainUrl)
  const rows = await prisma.domainReport.findMany({
    where: {
      userId: record.userId,
      status: 'complete',
      host,
      createdAt: { lte: record.createdAt },
    },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_POINTS,
    select: {
      id: true,
      createdAt: true,
      score: true,
      grade: true,
      pagesCrawled: true,
      errorCount: true,
      warningCount: true,
    },
  })
  rows.reverse()
  const points: HistoryPoint[] = rows.map((row) => ({
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    score: row.score,
    grade: row.grade,
    pagesCrawled: row.pagesCrawled,
    errors: row.errorCount,
    warnings: row.warningCount,
  }))

  const earlier = rows.filter(
    (row) => row.createdAt < record.createdAt && row.id !== record.id
  )
  const previousRow = earlier[earlier.length - 1]
  let comparison: ReportComparison | null = null
  if (previousRow) {
    const previous = await prisma.domainReport.findUnique({
      where: { id: previousRow.id },
      select: { reportData: true },
    })
    const previousReport = previous
      ? readCompleteReport(previous.reportData)
      : null
    // Scores from the older engine are on a different scale, so no diff.
    if (previousReport && isCurrentReport(previousReport)) {
      comparison = compareReports(current, previousReport, previousRow.id)
    }
  }
  return { points, comparison }
}
