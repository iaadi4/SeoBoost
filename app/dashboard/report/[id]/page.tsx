import { createClient } from '@/utils/supabase/server'
import prisma from '@/lib/prisma'
import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { MethodsNote } from '@/components/report/methods-note'
import { ReportView } from '@/components/report/report-view'
import { loadHistory } from '@/lib/report-access'
import { isCurrentReport } from '@/lib/report-store'
import {
  isRunningPayload,
  parseStoredScan,
  readCompleteReport,
  scanStatusView,
} from '@/lib/scan-job'
import { CompletedReport } from './completed-report'
import { ReportFrame } from './report-frame'
import { ReportFailed, ReportLegacy, ReportUnreadable } from './report-states'
import { ScanProgress } from './scan-progress'

export default async function ReportPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/seo-audit-login')
  }

  const reportRecord = await prisma.domainReport.findUnique({
    where: { id: id },
  })

  if (!reportRecord || reportRecord.userId !== user.id) {
    redirect('/dashboard')
  }

  const stored = parseStoredScan(reportRecord.reportData)

  if (reportRecord.status === 'running' && isRunningPayload(stored)) {
    const view = scanStatusView(stored)
    return (
      <ReportFrame>
        <ScanProgress
          reportId={reportRecord.id}
          domainUrl={reportRecord.domainUrl}
          initial={
            view.status === 'running'
              ? { progress: view.progress, phase: view.phase }
              : { progress: stored.progress, phase: 'crawl' }
          }
        />
      </ReportFrame>
    )
  }

  if (reportRecord.status === 'failed' || stored?.status === 'failed') {
    const message =
      stored && stored.status === 'failed' ? stored.error : 'The scan failed.'
    return <ReportFailed domainUrl={reportRecord.domainUrl} message={message} />
  }

  if (!stored) {
    return <ReportUnreadable />
  }

  const report = readCompleteReport(reportRecord.reportData)
  if (!report) {
    return <ReportLegacy />
  }

  // Reports from before the link-graph engine keep their original layout.
  if (!isCurrentReport(report)) {
    return (
      <CompletedReport
        report={report}
        domainUrl={reportRecord.domainUrl}
        scannedAt={reportRecord.createdAt.toISOString()}
        banner={
          <div className="mb-6 rounded-2xl border border-border bg-card px-5 py-4 text-sm leading-relaxed">
            <p className="font-medium">This report was made with the earlier scanner.</p>
            <p className="mt-1 text-muted-foreground">
              Scan the site again for the link graph, broken-link and orphan-page checks, per-page
              details, and the weighted score. Scores from the two versions are not comparable.
            </p>
          </div>
        }
      />
    )
  }

  const history = await loadHistory(reportRecord, report)

  return (
    <ReportFrame wide hideBack>
      <ReportView
        leading={
          <Link href="/dashboard/reports" className="on-ink-link">
            <ArrowLeft aria-hidden className="size-4" />
            All reports
          </Link>
        }
        report={report}
        reportId={reportRecord.id}
        domainUrl={reportRecord.domainUrl}
        scannedAt={reportRecord.createdAt.toISOString()}
        mode="owner"
        shareToken={reportRecord.shareToken}
        history={history}
      />
      <MethodsNote hasFieldData={Boolean(report.cwv?.some((r) => !r.error))} />
    </ReportFrame>
  )
}
