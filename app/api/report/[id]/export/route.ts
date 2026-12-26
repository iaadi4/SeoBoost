import { NextResponse } from 'next/server'
import { findReportForViewer, loadAllPages } from '@/lib/report-access'
import {
  exportFilename,
  fullIssuesCsv,
  issuesCsv,
  linksCsv,
  pagesCsv,
} from '@/lib/report-export'
import { isCurrentReport } from '@/lib/report-store'
import { viewerFromRequest } from '@/lib/report-viewer'
import { readCompleteReport } from '@/lib/scan-job'
import { uncappedSiteFindings } from '@/lib/scanner'

const KINDS = ['pages', 'issues', 'links', 'json'] as const
type Kind = (typeof KINDS)[number]

function download(body: string, filename: string, type: string) {
  return new NextResponse(body, {
    headers: {
      'Content-Type': `${type}; charset=utf-8`,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
    },
  })
}

/** Download a finished report as CSV (pages, issues, links) or JSON. */
export async function GET(
  request: Request,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await props.params
    const requested = new URL(request.url).searchParams.get('type') ?? 'issues'
    if (!KINDS.includes(requested as Kind)) {
      return NextResponse.json(
        { error: `Unknown export type. Use one of: ${KINDS.join(', ')}.` },
        { status: 400 }
      )
    }
    const kind = requested as Kind

    const viewer = await viewerFromRequest(request)
    if (!viewer) {
      return NextResponse.json(
        { error: 'Sign in to export this report.' },
        { status: 401 }
      )
    }
    const record = await findReportForViewer(id, viewer)
    const report =
      record?.status === 'complete'
        ? readCompleteReport(record.reportData)
        : null
    if (!record || !report) {
      return NextResponse.json({ error: 'Report not found.' }, { status: 404 })
    }

    if (kind === 'json') {
      const pages = isCurrentReport(report) ? await loadAllPages(id) : []
      const body = JSON.stringify(
        {
          ...report,
          checksByCategory: undefined,
          pages: pages.length > 0 ? pages : undefined,
        },
        null,
        2
      )
      return download(
        body,
        exportFilename(report.domain, 'report', 'json'),
        'application/json'
      )
    }

    if (kind === 'pages') {
      return download(
        pagesCsv(report),
        exportFilename(report.domain, 'pages', 'csv'),
        'text/csv'
      )
    }
    if (kind === 'links') {
      // The report keeps each list to a few hundred rows; the export is the
      // full list, rebuilt from the stored pages.
      const stored = isCurrentReport(report) ? await loadAllPages(id) : []
      const full =
        stored.length > 0 ? uncappedSiteFindings(report, stored).links : undefined
      return download(
        linksCsv(report, full),
        exportFilename(report.domain, 'links', 'csv'),
        'text/csv'
      )
    }

    const pages = isCurrentReport(report) ? await loadAllPages(id) : []
    const csv =
      pages.length > 0
        ? fullIssuesCsv(report, pages, uncappedSiteFindings(report, pages).affected)
        : issuesCsv(report)
    return download(
      csv,
      exportFilename(report.domain, 'issues', 'csv'),
      'text/csv'
    )
  } catch (error) {
    console.error('API export error:', error)
    return NextResponse.json(
      { error: 'Could not build the export.' },
      { status: 500 }
    )
  }
}
