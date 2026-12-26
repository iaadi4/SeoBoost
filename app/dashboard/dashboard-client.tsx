'use client'

import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { AppHero, inkButton } from '@/components/page-shell'
import { Button } from '@/components/ui/button'
import { SiteHeader } from '@/components/site-chrome'
import { Sparkline } from '@/components/report/charts'
import { HOBBY_MAX_PAGES, PRO_MAX_PAGES } from '@/lib/crawl-limits'
import { AccountWidgets } from './account-widgets'
import { ReportList, ReportsEmpty } from './report-list'
import {
  FREE_SCAN_LIMIT,
  formatReportDate,
  gradeTone,
  hobbyScansRemaining,
  type ReportListItem,
  type SiteSummary,
} from './report-list-data'

interface Props {
  userName: string
  subscriptionPlan: string
  totalScans: number
  avgScore: number | null
  recentReports: ReportListItem[]
  sites: SiteSummary[]
  children: React.ReactNode
}

export function DashboardClient({
  userName,
  subscriptionPlan,
  totalScans,
  avgScore,
  recentReports,
  sites,
  children,
}: Props) {
  const isPro = subscriptionPlan === 'pro'
  const scansRemaining = isPro ? null : hobbyScansRemaining(totalScans)
  const limitReached = !isPro && totalScans >= FREE_SCAN_LIMIT
  const pageCap = isPro ? PRO_MAX_PAGES : HOBBY_MAX_PAGES
  // A single site scanned once is already the whole "Recent reports" list.
  const showSites = sites.length > 1 || sites.some((site) => site.scans > 1)

  return (
    <div className="min-h-screen overflow-x-clip bg-background pb-24">
      <SiteHeader signedIn variant="app" overlay />

      <main id="main-content">
        <AppHero
          title={`Hey, ${userName}`}
          intro={
            isPro
              ? `Pro plan: scan as often as you like, up to ${PRO_MAX_PAGES} pages each time.`
              : limitReached
                ? `You have used all ${FREE_SCAN_LIMIT} free scans.`
                : `${scansRemaining} of ${FREE_SCAN_LIMIT} free scans left, up to ${pageCap} pages each.`
          }
        >
          <div id="scan" className="scroll-mt-24">
            {limitReached ? (
              <div className="flex max-w-2xl flex-col gap-4 rounded-2xl border border-white/15 bg-white/[0.07] p-5 backdrop-blur-md sm:flex-row sm:items-center sm:p-6">
                <p className="min-w-0 flex-1 text-[15px] leading-relaxed text-white/75">
                  <span className="block font-semibold text-white">
                    Pro is $9 a month
                  </span>
                  Unlimited scans of up to {PRO_MAX_PAGES} pages, and you can
                  cancel any time.
                </p>
                <Link href="/pricing" className={inkButton}>
                  See Pro
                </Link>
              </div>
            ) : (
              children
            )}
          </div>
        </AppHero>

        <div className="relative z-10 container mx-auto -mt-20 max-w-6xl px-4 sm:-mt-24 sm:px-6">
          <AccountWidgets
            totalScans={totalScans}
            avgScore={avgScore}
            subscriptionPlan={subscriptionPlan}
          />

          {showSites && (
            <section className="mt-14" aria-labelledby="sites-heading">
              <h2 id="sites-heading" className="font-display text-2xl">
                Your sites
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Latest score for each site, and how it has moved across scans.
              </p>
              <ul className="bento mt-5 divide-y divide-border">
                {sites.slice(0, 8).map((site) => (
                  <li
                    key={site.host}
                    className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4 transition-colors hover:bg-muted/30 sm:px-7"
                  >
                    <div className="min-w-0 flex-1 basis-48">
                      <Link
                        href={`/dashboard/report/${site.latestId}`}
                        className="block truncate rounded font-medium underline-offset-4 hover:underline"
                      >
                        {site.host}
                      </Link>
                      <p className="mt-0.5 text-sm text-muted-foreground">
                        {site.scans} {site.scans === 1 ? 'scan' : 'scans'}, last
                        on {formatReportDate(site.latestAt)}
                      </p>
                    </div>
                    <Sparkline
                      values={site.trend}
                      label={`Score across the last ${site.trend.length} scans of ${site.host}: ${site.trend.join(', ')}`}
                    />
                    <div className="flex w-28 items-baseline justify-end gap-2">
                      <span
                        className="font-display text-2xl leading-none tabular-nums"
                        style={{ color: gradeTone(site.grade) }}
                      >
                        {site.score}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {site.grade}
                      </span>
                      {site.delta != null && site.delta !== 0 && (
                        <span
                          className={`text-xs font-medium tabular-nums ${
                            site.delta > 0 ? 'text-index' : 'text-destructive'
                          }`}
                        >
                          {site.delta > 0 ? '+' : '−'}
                          {Math.abs(site.delta)}
                        </span>
                      )}
                    </div>
                    {!limitReached && (
                      <form action="/api/scan" method="POST">
                        <input type="hidden" name="url" value={site.domainUrl} />
                        <Button type="submit" size="sm" variant="outline">
                          Scan again
                        </Button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="mt-14" aria-labelledby="recent-heading">
            <div className="flex items-end justify-between gap-4">
              <div>
                <h2 id="recent-heading" className="font-display text-2xl">
                  Recent reports
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Your three most recent scans.
                </p>
              </div>
              {recentReports.length > 0 && (
                <Link
                  href="/dashboard/reports"
                  className="inline-flex shrink-0 items-center gap-1 rounded text-sm font-semibold text-primary underline-offset-4 hover:underline"
                >
                  All reports
                  <ArrowRight aria-hidden className="size-4" />
                </Link>
              )}
            </div>

            <div className="mt-5">
              {recentReports.length === 0 ? (
                <ReportsEmpty
                  heading="No reports yet"
                  body={
                    limitReached
                      ? 'Upgrade to Pro to run more scans.'
                      : `Enter a website address above to run your first audit. It crawls up to ${pageCap} pages and usually takes a minute or two.`
                  }
                  ctaHref={limitReached ? '/pricing' : '#scan'}
                  ctaLabel={limitReached ? 'See Pro' : 'Scan a site'}
                />
              ) : (
                <ReportList reports={recentReports} />
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  )
}
