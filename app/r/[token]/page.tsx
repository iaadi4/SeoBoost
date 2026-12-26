import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { InkBand, inkButton } from '@/components/page-shell'
import { MethodsNote } from '@/components/report/methods-note'
import { ReportView } from '@/components/report/report-view'
import { SeoBoostWordmark } from '@/components/brand/logo'
import { findSharedReport } from '@/lib/report-access'
import { isCurrentReport } from '@/lib/report-store'
import { hostOf } from '@/lib/report-view'
import { readCompleteReport } from '@/lib/scan-job'
import { NOINDEX_ROBOTS } from '@/lib/site'

export const dynamic = 'force-dynamic'

export async function generateMetadata(props: {
  params: Promise<{ token: string }>
}): Promise<Metadata> {
  const { token } = await props.params
  const record = await findSharedReport(token)
  return {
    title: record
      ? `SEO audit of ${hostOf(record.domainUrl)}`
      : 'Shared report',
    // Shared reports are private links, never search results.
    robots: NOINDEX_ROBOTS,
  }
}

export default async function SharedReportPage(props: {
  params: Promise<{ token: string }>
}) {
  const { token } = await props.params
  const record = await findSharedReport(token)
  const report = record ? readCompleteReport(record.reportData) : null
  if (!record || !report || !isCurrentReport(report)) notFound()

  return (
    <div className="relative min-h-screen overflow-x-clip bg-background pb-20 print:pb-0">
      <InkBand className="h-80" />
      <main
        id="main-content"
        className="container relative z-10 mx-auto max-w-6xl px-4 py-6 sm:px-6 print:max-w-none"
      >
        <div className="mb-7 flex items-center justify-between gap-4 print:hidden">
          <Link
            href="/"
            aria-label="SeoBoost home"
            className="inline-flex rounded-lg"
          >
            <SeoBoostWordmark markSize={28} inverse />
          </Link>
          <Link href="/sign-up" className={inkButton}>
            Audit your own site
          </Link>
        </div>
        <ReportView
          leading="Shared read-only report"
          report={report}
          reportId={record.id}
          domainUrl={record.domainUrl}
          scannedAt={record.createdAt.toISOString()}
          mode="shared"
          shareToken={token}
        />
        <MethodsNote
          hasFieldData={Boolean(report.cwv?.some((r) => !r.error))}
        />
      </main>
    </div>
  )
}
