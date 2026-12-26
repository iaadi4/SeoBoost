'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { ScanPhase, ScanStatusView } from '@/lib/scan-job'
import type { CrawlCoverage } from '@/lib/scanner'
import { hostnameFromUrl } from './report-display'

export function ScanProgress({
  reportId,
  domainUrl,
  initial,
  disablePoll = false,
}: {
  reportId: string
  domainUrl: string
  initial: { progress: CrawlCoverage; phase?: ScanPhase }
  disablePoll?: boolean
}) {
  const router = useRouter()
  const [progress, setProgress] = useState(initial.progress)
  const [phase, setPhase] = useState<ScanPhase>(initial.phase ?? 'crawl')
  const [error, setError] = useState<string | null>(null)
  const host = hostnameFromUrl(domainUrl)

  useEffect(() => {
    if (disablePoll) return
    let cancelled = false
    let failures = 0
    let timer: ReturnType<typeof setTimeout>

    async function poll() {
      try {
        // Reports progress, and restarts the crawl if nothing is driving it.
        const res = await fetch('/api/scan/tick', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: reportId }),
        })
        const data = (await res.json().catch(() => null)) as
          | (ScanStatusView & { error?: string })
          | null
        if (cancelled) return
        if (!res.ok || !data) {
          throw new Error(data?.error || 'Could not load scan progress')
        }
        failures = 0
        if (data.status === 'complete') {
          router.refresh()
          return
        }
        if (data.status === 'failed') {
          setError(data.error || 'Scan failed')
          router.refresh()
          return
        }
        setProgress(data.progress)
        setPhase(data.phase)
        setError(null)
      } catch (err) {
        if (cancelled) return
        failures++
        // One dropped request is not a failed scan: keep polling, and only
        // say something once it has failed a few times in a row.
        if (failures >= 3) {
          setError(
            `${err instanceof Error ? err.message : 'Scan progress failed'}. Still trying…`
          )
        }
      }
      if (!cancelled) timer = setTimeout(poll, 2500)
    }

    void poll()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [disablePoll, reportId, router])

  // The page limit is only the right denominator when the site is at least that big.
  const target = Math.max(1, Math.min(progress.cap, Math.max(progress.discovered, progress.crawled)))
  const pct =
    phase === 'extras' ? 100 : Math.min(99, Math.round((progress.crawled / target) * 100))

  const stats = [
    { label: 'Crawled', value: progress.crawled },
    { label: 'Found so far', value: progress.discovered },
    { label: 'Plan limit', value: progress.cap },
  ]

  return (
    <div className="bento">
      <div className="p-6 sm:p-10">
        <p
          className="inline-flex items-center gap-2 rounded-full bg-primary/[0.08] px-3 py-1 text-xs font-medium text-primary"
          aria-live="polite"
        >
          <span aria-hidden className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary/60 motion-reduce:animate-none" />
            <span className="relative inline-flex size-2 rounded-full bg-primary" />
          </span>
          {phase === 'extras'
            ? 'Checking links and building the report'
            : 'Crawling'}
        </p>
        <h1 className="mt-4 break-all font-display text-3xl sm:text-4xl">
          {host}
        </h1>
        <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
          {phase === 'extras'
            ? 'Every page has been fetched. Now testing outbound links, mapping internal links and scoring the site.'
            : 'Following internal links and the sitemap, and checking each page as it arrives.'}{' '}
          You can close this tab: the scan keeps running and the report will be
          on your dashboard.
        </p>

        <div className="mt-8">
          <div
            className="h-2 overflow-hidden rounded-full bg-viz-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            aria-label="Scan progress"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-700 ease-out"
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="mt-2.5 flex items-baseline justify-between gap-4 text-sm text-muted-foreground">
            <span>
              {phase === 'extras'
                ? 'Almost done'
                : `${progress.crawled} of ${target} URLs${
                    progress.discovered > progress.cap
                      ? ` (limited to ${progress.cap} on this plan)`
                      : ''
                  }`}
            </span>
            <span className="font-medium tabular-nums text-foreground">
              {pct}%
            </span>
          </p>
        </div>

        <dl className="mt-8 grid grid-cols-3 divide-x divide-border border-t border-border pt-6">
          {stats.map((stat) => (
            <div key={stat.label} className="px-4 first:pl-0 last:pr-0">
              <dt className="text-sm text-muted-foreground">{stat.label}</dt>
              <dd className="mt-1.5 font-display text-3xl tabular-nums">
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {error && (
        <p
          role="alert"
          className="field-error border-t border-border px-6 py-4 sm:px-10"
        >
          {error}
        </p>
      )}
    </div>
  )
}
