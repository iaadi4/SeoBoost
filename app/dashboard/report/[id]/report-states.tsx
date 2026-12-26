import { CircleAlert } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { hostnameFromUrl } from './report-display'
import { ReportFrame } from './report-frame'

export function ReportFailed({
  domainUrl,
  message,
}: {
  domainUrl: string
  message: string
}) {
  const host = hostnameFromUrl(domainUrl)
  return (
    <ReportFrame>
      <div className="bento p-6 sm:p-10">
        <p className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-destructive/10 px-3 py-1 text-xs font-medium text-destructive">
          <CircleAlert aria-hidden className="size-3.5" />
          Scan failed
        </p>
        <h1 className="font-display text-3xl break-all sm:text-4xl">{host}</h1>
        <p className="mt-4 text-[15px] leading-relaxed text-foreground">{message}</p>
        <p className="mt-3 max-w-prose text-[15px] leading-relaxed text-muted-foreground">
          A failed crawl has no grade, and it does not count as a score of 0.
          The scanner reads the first HTML response, so a timeout, a block on
          automated requests or a page that is empty until JavaScript runs can
          stop it.
        </p>
        <Link href="/dashboard#scan" className="mt-7 inline-flex">
          <Button>Run a new scan</Button>
        </Link>
      </div>
    </ReportFrame>
  )
}

export function ReportUnreadable() {
  return (
    <ReportFrame>
      <div className="bento p-6 sm:p-10">
        <h1 className="font-display text-3xl sm:text-4xl">Could not read this report</h1>
        <p className="mt-3 max-w-prose text-[15px] leading-relaxed text-muted-foreground">
          The saved data for this scan is damaged and cannot be shown. Running
          the scan again will replace it.
        </p>
        <Link href="/dashboard#scan" className="mt-7 inline-flex">
          <Button>Run a new scan</Button>
        </Link>
      </div>
    </ReportFrame>
  )
}

export function ReportLegacy() {
  return (
    <ReportFrame>
      <div className="bento p-6 sm:p-10">
        <h1 className="font-display text-3xl sm:text-4xl">This report uses an older format</h1>
        <p className="mt-3 max-w-prose text-[15px] leading-relaxed text-muted-foreground">
          It was made with an earlier version of the scanner. Scan the site
          again to get the multi-page checks, the evidence for each issue and
          the A–F grade.
        </p>
        <Link href="/dashboard#scan" className="mt-7 inline-flex">
          <Button>Run a new scan</Button>
        </Link>
      </div>
    </ReportFrame>
  )
}
