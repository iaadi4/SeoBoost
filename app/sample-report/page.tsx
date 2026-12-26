import type { Metadata } from 'next'
import Link from 'next/link'
import { MethodsNote } from '@/components/report/methods-note'
import { ReportView } from '@/components/report/report-view'
import { SiteFooter, SiteHeader } from '@/components/site-chrome'
import { InkBand, inkButton } from '@/components/page-shell'
import sample from '@/data/sample-report/report.json'
import { HOBBY_MAX_PAGES } from '@/lib/crawl-limits'
import { hydrateReport } from '@/lib/report-store'
import type { SEOReport } from '@/lib/report-types'
import { formatDate, hostOf } from '@/lib/report-view'

const host = hostOf(sample.domainUrl)

export const metadata: Metadata = {
  title: 'Sample SEO audit report',
  description: `A complete SeoBoost report from a real ${sample.report.pagesScanned}-page crawl of ${host}: issues by severity, every crawled URL, the internal link graph and per-page details.`,
  alternates: { canonical: '/sample-report' },
}

export default function SampleReportPage() {
  const report = hydrateReport(sample.report as unknown as SEOReport)

  return (
    <div className="relative flex min-h-screen flex-col overflow-x-clip bg-background text-foreground">
      <InkBand className="h-[26rem] sm:h-[23rem]" />
      <SiteHeader overlay />
      <main
        id="main-content"
        className="container relative z-10 mx-auto max-w-6xl flex-1 px-4 pt-8 pb-24 sm:px-6 sm:pt-10"
        style={{ ['--report-sticky-top' as string]: '4rem' }}
      >
        <div
          data-shot-hide
          className="mb-7 flex flex-wrap items-center justify-between gap-x-8 gap-y-5"
        >
          <p className="max-w-2xl text-[15px] leading-relaxed text-white/65">
            <span className="font-semibold text-white">
              This is a real report, not a mock-up.
            </span>{' '}
            {host} is a public demo shop built for testing crawlers. It was
            scanned on {formatDate(sample.scannedAt)} with the free plan&apos;s{' '}
            {HOBBY_MAX_PAGES}-URL limit. Open any issue or page to see what you
            would get for your own site.
          </p>
          <Link href="/sign-up" className={inkButton}>
            Audit your site free
          </Link>
        </div>

        <ReportView
          report={report}
          reportId="sample"
          domainUrl={sample.domainUrl}
          scannedAt={sample.scannedAt}
          mode="sample"
          pageEndpoint="/sample-report/page-detail"
        />
        <MethodsNote />
      </main>
      <SiteFooter />
    </div>
  )
}
