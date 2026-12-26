import type {
  AggregatedCheck,
  CheckCategory,
  CheckResult,
  CrawledPage,
  PageAnalysis,
  PageFacts,
  RecordedPage,
  SEOReport,
} from '@/lib/report-types'
import { CATEGORY_ORDER, gradeFromScore } from '@/lib/scoring'

/**
 * How a finished scan is laid out in storage:
 *
 *  - `DomainReport.reportData` holds the report without per-page checks: the
 *    summary, every aggregated finding, and one compact row per crawled URL.
 *  - `ScanPage` holds each URL's own checks, facts and outgoing links, read
 *    one page at a time when someone opens it.
 *
 * A 500-page report stays well under a megabyte instead of tens of megabytes.
 */

/** Passing checks keep what a table needs; the explanation is the same on every page. */
export function slimCheck(check: CheckResult): CheckResult {
  if (check.status !== 'good') return check
  return {
    id: check.id,
    label: check.label,
    category: check.category,
    status: check.status,
    value: check.value,
    message: check.message,
    whyItMatters: '',
    howToFix: '',
  }
}

export function slimPage(page: RecordedPage): RecordedPage {
  return { ...page, checks: page.checks.map(slimCheck) }
}

/** Longest URL the link-target index will hold (GIN keys are size-limited). */
const MAX_INDEXED_URL = 1500

export interface ScanPageRow {
  reportId: string
  seq: number
  url: string
  linkTargets: string[]
  data: RecordedPage
}

export function toScanPageRow(
  reportId: string,
  seq: number,
  page: RecordedPage
): ScanPageRow {
  const targets = new Set<string>()
  for (const link of page.links ?? []) {
    if (link.to.length <= MAX_INDEXED_URL) targets.add(link.to)
  }
  return {
    reportId,
    seq,
    url: page.url.slice(0, 2000),
    linkTargets: [...targets],
    data: slimPage(page),
  }
}

/** Facts shown in the pages table; the rest stays in the page row. */
function tableFacts(facts: PageFacts | undefined): PageFacts | undefined {
  if (!facts) return undefined
  return {
    ...facts,
    description: facts.description.slice(0, 200),
    hreflang: [],
    schema: undefined,
    social: undefined,
    simhash: '',
  }
}

export function compactReport(report: SEOReport): SEOReport {
  const pageAnalysis: PageAnalysis[] = report.pageAnalysis.map((page) => ({
    ...page,
    facts: tableFacts(page.facts),
    checks: [],
  }))
  return {
    ...report,
    pageAnalysis,
    checksByCategory: {} as Record<CheckCategory, AggregatedCheck[]>,
  }
}

export function groupByCategory(
  checks: AggregatedCheck[]
): Record<CheckCategory, AggregatedCheck[]> {
  const grouped = Object.fromEntries(
    CATEGORY_ORDER.map((category) => [category, [] as AggregatedCheck[]])
  ) as Record<CheckCategory, AggregatedCheck[]>
  for (const check of checks) {
    ;(grouped[check.category] ??= []).push(check)
  }
  return grouped
}

/** Rebuild the derived parts that `compactReport` leaves out. */
export function hydrateReport(stored: SEOReport): SEOReport {
  const hasGroups =
    stored.checksByCategory && Object.keys(stored.checksByCategory).length > 0
  return hasGroups
    ? stored
    : {
        ...stored,
        checksByCategory: groupByCategory(stored.aggregatedChecks ?? []),
      }
}

/** True for reports produced by the link-graph engine. */
export function isCurrentReport(
  report: { version?: number } | null | undefined
): boolean {
  return (report?.version ?? 0) >= 3
}

export function hostKey(raw: string): string {
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
    return url.hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return raw.toLowerCase()
  }
}

export interface ReportSummaryColumns {
  score: number
  grade: string
  pagesCrawled: number
  errorCount: number
  warningCount: number
  noticeCount: number
}

export function summaryColumns(report: SEOReport): ReportSummaryColumns {
  return {
    score: report.summary.score,
    grade: report.summary.grade ?? gradeFromScore(report.summary.score),
    pagesCrawled: report.pagesScanned,
    errorCount: report.summary.criticalIssues,
    warningCount: report.summary.warningIssues,
    noticeCount: report.summary.noticeIssues ?? 0,
  }
}

/** A stored page row back into the shape the crawler produced. */
export function pageFromRow(data: unknown): CrawledPage | null {
  if (!data || typeof data !== 'object') return null
  const page = data as CrawledPage
  if (typeof page.url !== 'string' || !Array.isArray(page.checks)) return null
  return page
}
