import { gradeFromScore as scoreToGrade } from '@/lib/scoring'
import { FREE_SCAN_LIMIT } from '@/lib/crawl-limits'

export { FREE_SCAN_LIMIT }

export type ReportStatus = 'running' | 'complete' | 'failed'
export type Grade = 'A' | 'B' | 'C' | 'D' | 'F'

export type ReportListItem = {
  id: string
  domainUrl: string
  createdAt: string
  status: ReportStatus
  score: number | null
  grade: Grade | null
  crawled: number | null
  cap: number | null
  error: string | null
  errors: number | null
  warnings: number | null
  /** Score change since the previous finished scan of the same site. */
  delta: number | null
}

/** What the list needs from a report row. `reportData` is only read when the summary columns cannot answer. */
export type ReportListRow = {
  id: string
  domainUrl: string
  score: number
  status: string
  createdAt: Date
  reportData?: string | null
  host?: string | null
  grade?: string | null
  pagesCrawled?: number | null
  errorCount?: number | null
  warningCount?: number | null
}

const GRADES: Grade[] = ['A', 'B', 'C', 'D', 'F']

type ListPayload = {
  status?: string
  error?: string
  pagesScanned?: number
  progress?: { crawled?: number; cap?: number }
  coverage?: { crawled?: number; cap?: number }
  summary?: { score?: number; grade?: unknown }
}

/** Same thresholds as the report itself (A 90, B 80, C 70, D 60). */
export function gradeFromScore(score: number): Grade {
  return scoreToGrade(score)
}

export function gradeTone(grade: Grade): string {
  if (grade === 'A' || grade === 'B') return 'var(--index)'
  if (grade === 'C' || grade === 'D') return 'var(--tier-warning)'
  return 'var(--destructive)'
}

export function hostnameFromUrl(raw: string): string {
  try {
    return new URL(raw).hostname
  } catch {
    return raw
  }
}

/** Site key for grouping scans: hostname without www. */
export function siteKey(row: { host?: string | null; domainUrl: string }): string {
  return row.host || hostnameFromUrl(row.domainUrl).toLowerCase().replace(/^www\./, '')
}

export type SiteSummary = {
  host: string
  domainUrl: string
  latestId: string
  latestAt: string
  score: number
  grade: Grade
  /** Change since the previous finished scan, or null on the first. */
  delta: number | null
  scans: number
  /** Scores oldest to newest, at most the last 12. */
  trend: number[]
}

type FinishedRow = Pick<ReportListRow, 'id' | 'domainUrl' | 'host' | 'score' | 'grade' | 'createdAt'>

/**
 * Scans from before the link-graph engine have no stored grade, and their
 * scores are on a different scale. Two scans compare only when both come
 * from the same side of that change.
 */
function sameScale(a: FinishedRow, b: FinishedRow): boolean {
  return (a.grade == null) === (b.grade == null)
}

/**
 * Score change of each finished scan against the one before it for the same
 * site. `rows` may be in any order.
 */
export function scoreDeltas(rows: FinishedRow[]): Map<string, number> {
  const bySite = new Map<string, FinishedRow[]>()
  for (const row of rows) {
    const key = siteKey(row)
    bySite.set(key, [...(bySite.get(key) ?? []), row])
  }
  const deltas = new Map<string, number>()
  for (const scans of bySite.values()) {
    scans.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    for (let i = 1; i < scans.length; i++) {
      if (!sameScale(scans[i]!, scans[i - 1]!)) continue
      deltas.set(scans[i]!.id, scans[i]!.score - scans[i - 1]!.score)
    }
  }
  return deltas
}

/** One entry per site from its finished scans, most recently scanned first. */
export function summariseSites(rows: FinishedRow[]): SiteSummary[] {
  const bySite = new Map<string, FinishedRow[]>()
  for (const row of rows) {
    const key = siteKey(row)
    bySite.set(key, [...(bySite.get(key) ?? []), row])
  }
  const sites: SiteSummary[] = []
  for (const [host, scans] of bySite) {
    scans.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    const latest = scans[scans.length - 1]!
    const comparable = scans.filter((scan) => sameScale(scan, latest))
    const previous = comparable[comparable.length - 2]
    sites.push({
      host,
      domainUrl: latest.domainUrl,
      latestId: latest.id,
      latestAt: latest.createdAt.toISOString(),
      score: latest.score,
      grade: readGrade(latest.grade) ?? gradeFromScore(latest.score),
      delta: previous ? latest.score - previous.score : null,
      scans: scans.length,
      trend: comparable.slice(-12).map((scan) => scan.score),
    })
  }
  return sites.sort((a, b) => b.latestAt.localeCompare(a.latestAt))
}

export function hobbyScansRemaining(totalScans: number): number {
  return Math.max(0, FREE_SCAN_LIMIT - totalScans)
}

export function coverageLabel(
  crawled: number | null,
  cap: number | null
): string {
  if (crawled != null && cap != null) return `${crawled}/${cap}`
  if (crawled != null) return `${crawled} ${crawled === 1 ? 'URL' : 'URLs'}`
  return '—'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readGrade(value: unknown): Grade | null {
  return typeof value === 'string' && GRADES.includes(value as Grade)
    ? (value as Grade)
    : null
}

function parseListPayload(raw: string | null | undefined): ListPayload | null {
  if (!raw) return null
  try {
    const data = JSON.parse(raw) as unknown
    return isRecord(data) ? (data as ListPayload) : null
  } catch {
    return null
  }
}

/** True when the row's own columns are enough to list it. */
export function hasSummaryColumns(r: ReportListRow): boolean {
  return r.status === 'complete' && readGrade(r.grade) != null
}

const NO_COUNTS = { errors: null, warnings: null, delta: null }

export function toReportListItem(r: ReportListRow): ReportListItem {
  if (hasSummaryColumns(r)) {
    return {
      id: r.id,
      domainUrl: r.domainUrl,
      createdAt: r.createdAt.toISOString(),
      status: 'complete',
      score: r.score,
      grade: readGrade(r.grade),
      crawled: r.pagesCrawled ?? null,
      cap: null,
      error: null,
      errors: r.errorCount ?? null,
      warnings: r.warningCount ?? null,
      delta: null,
    }
  }

  const stored = parseListPayload(r.reportData)
  const failed = r.status === 'failed' || stored?.status === 'failed'
  const running = r.status === 'running' && !failed

  if (running) {
    return {
      id: r.id,
      domainUrl: r.domainUrl,
      createdAt: r.createdAt.toISOString(),
      status: 'running',
      score: null,
      grade: null,
      crawled:
        typeof stored?.progress?.crawled === 'number'
          ? stored.progress.crawled
          : null,
      cap: typeof stored?.progress?.cap === 'number' ? stored.progress.cap : null,
      error: null,
      ...NO_COUNTS,
    }
  }

  if (failed) {
    return {
      id: r.id,
      domainUrl: r.domainUrl,
      createdAt: r.createdAt.toISOString(),
      status: 'failed',
      score: null,
      grade: null,
      crawled: null,
      cap: null,
      error:
        typeof stored?.error === 'string' ? stored.error : 'The scan failed.',
      ...NO_COUNTS,
    }
  }

  let crawled: number | null = null
  let cap: number | null = null
  let grade: Grade | null = null
  let score: number | null = typeof r.score === 'number' ? r.score : null

  if (typeof stored?.coverage?.crawled === 'number') {
    crawled = stored.coverage.crawled
  } else if (typeof stored?.pagesScanned === 'number') {
    crawled = stored.pagesScanned
  }
  if (typeof stored?.coverage?.cap === 'number') cap = stored.coverage.cap
  if (typeof stored?.summary?.score === 'number') score = stored.summary.score
  grade = readGrade(stored?.summary?.grade)
  if (!grade && score != null) grade = gradeFromScore(score)

  return {
    id: r.id,
    domainUrl: r.domainUrl,
    createdAt: r.createdAt.toISOString(),
    status: 'complete',
    score,
    grade,
    crawled,
    cap,
    error: null,
    ...NO_COUNTS,
  }
}

export function formatReportDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}
