'use client'

import { FileSearch } from 'lucide-react'
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import {
  coverageLabel,
  formatReportDate,
  gradeTone,
  hostnameFromUrl,
  type ReportListItem,
} from './report-list-data'

export function RetryScanForm({ domainUrl }: { domainUrl: string }) {
  const [pending, setPending] = useState(false)

  return (
    <form
      action="/api/scan"
      method="POST"
      onSubmit={() => setPending(true)}
    >
      <input type="hidden" name="url" value={domainUrl} />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? 'Retrying…' : 'Retry'}
      </Button>
    </form>
  )
}

/** Two-step delete: the first click asks, the second removes the report. */
export function DeleteReportButton({ id, host }: { id: string; host: string }) {
  const router = useRouter()
  const [state, setState] = useState<'idle' | 'confirm' | 'deleting' | 'error'>('idle')

  if (state === 'idle' || state === 'error') {
    return (
      <button
        type="button"
        onClick={() => setState('confirm')}
        aria-label={`Delete the report for ${host}`}
        className="rounded text-xs text-muted-foreground underline-offset-4 outline-none hover:text-destructive hover:underline focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        {state === 'error' ? 'Could not delete. Try again' : 'Delete'}
      </button>
    )
  }

  return (
    <span className="inline-flex items-center gap-2 text-xs">
      <button
        type="button"
        disabled={state === 'deleting'}
        onClick={async () => {
          setState('deleting')
          try {
            const res = await fetch(`/api/report/${id}`, { method: 'DELETE' })
            if (!res.ok && res.status !== 404) throw new Error('delete failed')
            router.refresh()
          } catch {
            setState('error')
          }
        }}
        className="rounded font-medium text-destructive underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60"
      >
        {state === 'deleting' ? 'Deleting…' : 'Delete report'}
      </button>
      {state === 'confirm' && (
        <button
          type="button"
          onClick={() => setState('idle')}
          className="rounded text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          Keep
        </button>
      )}
    </span>
  )
}

function ScoreDelta({ delta }: { delta: number | null }) {
  if (delta == null || delta === 0) return null
  return (
    <span
      className={`text-xs font-medium tabular-nums ${delta > 0 ? 'text-index' : 'text-destructive'}`}
      title="Change since the previous scan of this site"
    >
      {delta > 0 ? '+' : '−'}
      {Math.abs(delta)}
    </span>
  )
}

function IssueSummary({ report }: { report: ReportListItem }) {
  if (report.status !== 'complete' || report.errors == null) return null
  const errors = report.errors
  const warnings = report.warnings ?? 0
  if (errors + warnings === 0) return <span>No errors or warnings</span>
  return (
    <span>
      {errors > 0 && (
        <span className="text-destructive">
          {errors} {errors === 1 ? 'error' : 'errors'}
        </span>
      )}
      {errors > 0 && warnings > 0 && ', '}
      {warnings > 0 && (
        <span>
          {warnings} {warnings === 1 ? 'warning' : 'warnings'}
        </span>
      )}
    </span>
  )
}

export function ReportsEmpty({
  heading,
  body,
  ctaHref,
  ctaLabel,
}: {
  heading: string
  body: string
  ctaHref: string
  ctaLabel: string
}) {
  return (
    <div className="bento px-6 py-16 text-center sm:py-20">
      <span
        aria-hidden
        className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-primary/[0.08] text-primary"
      >
        <FileSearch className="size-6" />
      </span>
      <h3 className="mt-5 font-display text-2xl">{heading}</h3>
      <p className="mx-auto mt-2 max-w-md text-[15px] leading-relaxed text-pretty text-muted-foreground">
        {body}
      </p>
      <Link href={ctaHref} className="mt-7 inline-flex">
        <Button>{ctaLabel}</Button>
      </Link>
    </div>
  )
}

function StatusMark({ report }: { report: ReportListItem }) {
  if (report.status === 'running') {
    return (
      <span className="inline-flex rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium text-muted-foreground">
        Scanning
      </span>
    )
  }

  if (report.status === 'failed') {
    return (
      <span className="inline-flex rounded-full border border-destructive/20 bg-destructive/10 px-2.5 py-1 text-xs font-medium text-destructive">
        Failed
      </span>
    )
  }

  if (!report.grade) {
    return <span className="text-sm text-muted-foreground">—</span>
  }

  return (
    <span className="inline-flex items-baseline gap-2">
      <span
        className="font-display text-2xl leading-none"
        style={{ color: gradeTone(report.grade) }}
      >
        {report.grade}
      </span>
      {report.score != null && (
        <span className="text-sm tabular-nums text-muted-foreground">{report.score}</span>
      )}
      <ScoreDelta delta={report.delta} />
    </span>
  )
}

function CoverageCell({ report }: { report: ReportListItem }) {
  if (report.status === 'running') {
    const pct =
      report.crawled != null && report.cap && report.cap > 0
        ? Math.min(100, Math.round((report.crawled / report.cap) * 100))
        : 0
    const label =
      report.crawled != null && report.cap != null
        ? `${report.crawled}/${report.cap}`
        : 'Starting…'

    return (
      <div className="min-w-[7.5rem]">
        <p className="text-sm tabular-nums text-foreground">{label}</p>
        <div
          className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label="Scan progress toward page cap"
        >
          <div
            className="h-full bg-index transition-[width] duration-500"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    )
  }

  if (report.status === 'failed') {
    return (
      <p className="max-w-[16rem] text-sm text-muted-foreground">
        {report.error || 'The scan failed.'}
      </p>
    )
  }

  return (
    <div>
      <p className="text-sm tabular-nums text-foreground">
        {coverageLabel(report.crawled, report.cap)}
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        <IssueSummary report={report} />
      </p>
    </div>
  )
}

function ReportCard({ report }: { report: ReportListItem }) {
  const host = hostnameFromUrl(report.domainUrl)

  return (
    <article className="bento">
      <Link
        href={`/dashboard/report/${report.id}`}
        className="flex items-start gap-4 p-5 transition-colors hover:bg-muted/40"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{host}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {formatReportDate(report.createdAt)}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <StatusMark report={report} />
          <div className="mt-2">
            <CoverageCell report={report} />
          </div>
        </div>
      </Link>
      {report.status !== 'running' && (
        <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-3">
          <DeleteReportButton id={report.id} host={host} />
          {report.status === 'failed' && <RetryScanForm domainUrl={report.domainUrl} />}
        </div>
      )}
    </article>
  )
}

export function ReportList({ reports }: { reports: ReportListItem[] }) {
  return (
    <>
      <div className="space-y-3 md:hidden">
        {reports.map((report) => (
          <ReportCard key={report.id} report={report} />
        ))}
      </div>

      <div className="bento hidden md:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-muted/40 text-sm text-muted-foreground">
            <tr>
              <th className="px-6 py-3.5 font-medium">Domain</th>
              <th className="px-6 py-3.5 font-medium">Date</th>
              <th className="px-6 py-3.5 font-medium">Grade</th>
              <th className="px-6 py-3.5 font-medium">Crawled</th>
              <th className="px-6 py-3.5 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {reports.map((report) => {
              const host = hostnameFromUrl(report.domainUrl)
              return (
                <tr
                  key={report.id}
                  className="align-middle transition-colors hover:bg-muted/30"
                >
                  <td className="px-6 py-4">
                    <Link
                      href={`/dashboard/report/${report.id}`}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {host}
                    </Link>
                  </td>
                  <td className="px-6 py-4 text-muted-foreground">
                    {formatReportDate(report.createdAt)}
                  </td>
                  <td className="px-6 py-4">
                    <StatusMark report={report} />
                  </td>
                  <td className="px-6 py-4">
                    <CoverageCell report={report} />
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center justify-end gap-4">
                      {report.status !== 'running' && (
                        <DeleteReportButton id={report.id} host={host} />
                      )}
                      {report.status === 'failed' ? (
                        <RetryScanForm domainUrl={report.domainUrl} />
                      ) : (
                        <Link
                          href={`/dashboard/report/${report.id}`}
                          aria-label={`Open the report for ${host}`}
                          className="rounded text-sm font-semibold text-primary underline-offset-4 hover:underline"
                        >
                          Open
                        </Link>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
