import prisma from '@/lib/prisma'
import {
  hasSummaryColumns,
  scoreDeltas,
  summariseSites,
  toReportListItem,
  type ReportListItem,
  type ReportListRow,
  type SiteSummary,
} from './report-list-data'

/** Columns that list a report without touching its (large) stored payload. */
const LIST_COLUMNS = {
  id: true,
  domainUrl: true,
  host: true,
  score: true,
  status: true,
  grade: true,
  pagesCrawled: true,
  errorCount: true,
  warningCount: true,
  createdAt: true,
} as const

/** The most reports any list or trend looks at. */
export const REPORT_LIST_LIMIT = 500

export async function loadReportRows(userId: string): Promise<ReportListRow[]> {
  return prisma.domainReport.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: REPORT_LIST_LIMIT,
    select: LIST_COLUMNS,
  })
}

/**
 * Turn rows into list items. Running and failed scans, and reports saved
 * before the summary columns existed, still need their payload: only those
 * are fetched.
 */
export async function toListItems(
  rows: ReportListRow[],
  all: ReportListRow[] = rows
): Promise<ReportListItem[]> {
  const needPayload = rows
    .filter((row) => !hasSummaryColumns(row))
    .map((row) => row.id)
  const payloads = needPayload.length
    ? await prisma.domainReport.findMany({
        where: { id: { in: needPayload } },
        select: { id: true, reportData: true },
      })
    : []
  const payloadById = new Map(payloads.map((row) => [row.id, row.reportData]))
  const deltas = scoreDeltas(all.filter((row) => row.status === 'complete'))
  return rows.map((row) => {
    const item = toReportListItem({
      ...row,
      reportData: payloadById.get(row.id),
    })
    return item.status === 'complete'
      ? { ...item, delta: deltas.get(row.id) ?? null }
      : item
  })
}

export function sitesFromRows(rows: ReportListRow[]): SiteSummary[] {
  return summariseSites(rows.filter((row) => row.status === 'complete'))
}
