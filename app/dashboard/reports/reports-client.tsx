'use client'

import { useState, useMemo } from 'react'
import { Plus, Search } from 'lucide-react'
import Link from 'next/link'
import { AppHero, inkButton } from '@/components/page-shell'
import { Button } from '@/components/ui/button'
import { SiteHeader } from '@/components/site-chrome'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { HOBBY_MAX_PAGES, PRO_MAX_PAGES } from '@/lib/crawl-limits'
import { AccountWidgets } from '../account-widgets'
import { ReportList, ReportsEmpty } from '../report-list'
import { type ReportListItem } from '../report-list-data'

type TimeFilter = 'all' | 'today' | 'week' | 'month'

export function ReportsClient({
  reports,
  totalScans,
  avgScore,
  subscriptionPlan,
}: {
  reports: ReportListItem[]
  totalScans: number
  avgScore: number | null
  subscriptionPlan: string
}) {
  const [searchQuery, setSearchQuery] = useState('')
  const [timeFilter, setTimeFilter] = useState<TimeFilter>('all')

  const filtered = useMemo(() => {
    let result = reports

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim()
      result = result.filter((r) => r.domainUrl.toLowerCase().includes(q))
    }

    const now = new Date()
    if (timeFilter === 'today') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
      result = result.filter((r) => new Date(r.createdAt) >= start)
    } else if (timeFilter === 'week') {
      const start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
      result = result.filter((r) => new Date(r.createdAt) >= start)
    } else if (timeFilter === 'month') {
      const start = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
      result = result.filter((r) => new Date(r.createdAt) >= start)
    }

    return result
  }, [reports, searchQuery, timeFilter])

  const timeOptions: { value: TimeFilter; label: string }[] = [
    { value: 'all', label: 'All time' },
    { value: 'today', label: 'Today' },
    { value: 'week', label: 'Last 7 days' },
    { value: 'month', label: 'Last 30 days' },
  ]

  const filtersOn = Boolean(searchQuery) || timeFilter !== 'all'

  return (
    <div className="min-h-screen overflow-x-clip bg-background pb-24">
      <SiteHeader signedIn variant="app" overlay />

      <main id="main-content">
        <AppHero
          title="All reports"
          intro={
            reports.length === 0
              ? 'Every scan you run is kept here.'
              : `${reports.length} ${reports.length === 1 ? 'scan' : 'scans'} on this account.`
          }
          actions={
            <Link href="/dashboard#scan" className={inkButton}>
              <Plus aria-hidden className="size-4" />
              New scan
            </Link>
          }
        />

        <div className="relative z-10 container mx-auto -mt-20 max-w-6xl px-4 sm:-mt-24 sm:px-6">
          <AccountWidgets
            totalScans={totalScans}
            avgScore={avgScore}
            subscriptionPlan={subscriptionPlan}
          />

          {reports.length > 0 && (
            <div className="mt-10 flex flex-col gap-3 lg:flex-row lg:items-center">
              <div className="relative flex-1">
                <Label htmlFor="report-search" className="sr-only">
                  Search by domain
                </Label>
                <Search
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  id="report-search"
                  type="search"
                  placeholder="Search by domain"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="bg-card pl-10"
                />
              </div>
              <div
                role="group"
                aria-label="Filter by date"
                className="flex items-center gap-1 overflow-x-auto rounded-xl border border-border bg-card p-1"
              >
                {timeOptions.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={timeFilter === opt.value}
                    onClick={() => setTimeFilter(opt.value)}
                    className={`rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                      timeFilter === opt.value
                        ? 'bg-primary text-primary-foreground shadow-sm'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <p
            role="status"
            className={
              filtersOn ? 'mt-4 text-sm text-muted-foreground' : 'sr-only'
            }
          >
            {filtersOn && (
              <>
                Showing {filtered.length} of {reports.length} reports
                {searchQuery ? <> matching “{searchQuery}”</> : null}
              </>
            )}
          </p>

          <div className={reports.length > 0 ? 'mt-5' : 'mt-10'}>
            {filtered.length === 0 ? (
              filtersOn ? (
                <div className="bento px-6 py-16 text-center sm:py-20">
                  <h2 className="font-display text-2xl">No matching reports</h2>
                  <p className="mt-2 text-[15px] text-muted-foreground">
                    Nothing fits that search and date range.
                  </p>
                  <Button
                    variant="outline"
                    className="mt-6"
                    onClick={() => {
                      setSearchQuery('')
                      setTimeFilter('all')
                    }}
                  >
                    Clear filters
                  </Button>
                </div>
              ) : (
                <ReportsEmpty
                  heading="No reports yet"
                  body={`Scan a site from the dashboard. Hobby covers ${HOBBY_MAX_PAGES} pages a scan and Pro covers ${PRO_MAX_PAGES}.`}
                  ctaHref="/dashboard#scan"
                  ctaLabel="Scan a site"
                />
              )
            ) : (
              <ReportList reports={filtered} />
            )}
          </div>
        </div>
      </main>
    </div>
  )
}
