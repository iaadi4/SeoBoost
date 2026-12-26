'use client'

import {
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { PageDetail, ReportHistory } from '@/lib/report-access'
import type { IssueTier, SEOReport } from '@/lib/report-types'
import {
  TIER_PLURAL,
  formatDate,
  formatDuration,
  hostOf,
  plural,
  reportVerdict,
  type PageFilter,
} from '@/lib/report-view'
import { cn } from '@/lib/utils'
import { GradeRuler, gradeColor } from './charts'
import { IssuesTab } from './issues-tab'
import { LinksTab } from './links-tab'
import { OverviewTab } from './overview-tab'
import { PageDrawer } from './page-drawer'
import { PagesTab } from './pages-tab'
import { PerformanceTab } from './performance-tab'
import { TierIcon } from './primitives'
import {
  ReportContext,
  type IssueFocus,
  type ReportContextValue,
  type ReportMode,
  type ReportTab,
} from './report-context'
import { ReportToolbar } from './report-toolbar'

const TABS: ReportTab[] = [
  'overview',
  'issues',
  'pages',
  'links',
  'performance',
]

const TAB_LABEL: Record<ReportTab, string> = {
  overview: 'Overview',
  issues: 'Issues',
  pages: 'Pages',
  links: 'Links',
  performance: 'Performance',
}

/** The open tab lives in the URL hash, so a link to …#issues opens on Issues. */
const TAB_EVENT = 'report-tab-change'

function subscribeToHash(notify: () => void) {
  window.addEventListener('hashchange', notify)
  window.addEventListener(TAB_EVENT, notify)
  return () => {
    window.removeEventListener('hashchange', notify)
    window.removeEventListener(TAB_EVENT, notify)
  }
}

function readHash(): string {
  return window.location.hash.replace('#', '')
}

export interface ReportViewProps {
  report: SEOReport
  reportId: string
  domainUrl: string
  scannedAt: string
  mode: ReportMode
  /** Owner: the active share token, if sharing is on. Shared: the token in use. */
  shareToken?: string | null
  history?: ReportHistory | null
  /** Shown at the start of the toolbar row, e.g. a link back to the dashboard. */
  leading?: ReactNode
  /** Where page details are fetched from. Defaults to this report's API route. */
  pageEndpoint?: string
}

export function ReportView({
  report,
  reportId,
  domainUrl,
  scannedAt,
  mode,
  shareToken = null,
  history = null,
  leading,
  pageEndpoint,
}: ReportViewProps) {
  const hash = useSyncExternalStore(subscribeToHash, readHash, () => '')
  const [issueFocus, setIssueFocus] = useState<IssueFocus & { nonce: number }>({
    nonce: 0,
  })
  const [pageFocus, setPageFocus] = useState<{
    filter: PageFilter
    nonce: number
  }>({
    filter: 'all',
    nonce: 0,
  })
  const [openUrl, setOpenUrl] = useState<string | null>(null)

  const hasPerformance = Boolean(report.cwv && report.cwv.length > 0)
  const tabs = TABS.filter((entry) => entry !== 'performance' || hasPerformance)

  const tab: ReportTab = (tabs as string[]).includes(hash)
    ? (hash as ReportTab)
    : 'overview'

  const selectTab = useCallback((next: ReportTab) => {
    const { pathname, search } = window.location
    window.history.replaceState(
      null,
      '',
      `${pathname}${search}${next === 'overview' ? '' : `#${next}`}`
    )
    window.dispatchEvent(new Event(TAB_EVENT))
  }, [])

  const pageUrls = useMemo(
    () => new Set(report.pageAnalysis.map((page) => page.url)),
    [report.pageAnalysis]
  )

  const accessQuery =
    mode === 'shared' && shareToken
      ? `&share=${encodeURIComponent(shareToken)}`
      : ''

  const loadPage = useCallback(
    async (url: string): Promise<PageDetail> => {
      const endpoint = pageEndpoint ?? `/api/report/${reportId}/page`
      const res = await fetch(
        `${endpoint}?url=${encodeURIComponent(url)}${accessQuery}`
      )
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error || 'Could not load this page.')
      }
      return (await res.json()) as PageDetail
    },
    [pageEndpoint, reportId, accessQuery]
  )

  const context = useMemo<ReportContextValue>(
    () => ({
      report,
      reportId,
      mode,
      openPage: (url) => setOpenUrl(url),
      hasPage: (url) => pageUrls.has(url),
      showIssues: (focus = {}) => {
        setIssueFocus((current) => ({ ...focus, nonce: current.nonce + 1 }))
        setOpenUrl(null)
        selectTab('issues')
        if (!focus.checkId && typeof window !== 'undefined') {
          document
            .getElementById('report-tabs')
            ?.scrollIntoView({ block: 'start' })
        }
      },
      showPages: (filter = 'all') => {
        setPageFocus((current) => ({ filter, nonce: current.nonce + 1 }))
        selectTab('pages')
        document
          .getElementById('report-tabs')
          ?.scrollIntoView({ block: 'start' })
      },
      showTab: (next) => {
        selectTab(next)
        document
          .getElementById('report-tabs')
          ?.scrollIntoView({ block: 'start' })
      },
      loadPage,
      accessQuery,
    }),
    [report, reportId, mode, pageUrls, selectTab, loadPage, accessQuery]
  )

  const { summary } = report
  const verdict = reportVerdict(report)
  const host = hostOf(report.domain || domainUrl)
  const comparison = history?.comparison ?? null
  const issueTotal = summary.totalChecks - summary.passedChecks

  const tiers: Array<{ tier: IssueTier; count: number }> = [
    { tier: 'error', count: summary.criticalIssues },
    { tier: 'warning', count: summary.warningIssues },
    { tier: 'notice', count: summary.noticeIssues ?? 0 },
    { tier: 'pass', count: summary.passedChecks },
  ]

  const tabCount: Partial<Record<ReportTab, number>> = {
    issues: issueTotal,
    pages: report.pagesScanned,
  }

  const meta = [
    `Scanned ${formatDate(scannedAt)}`,
    plural(report.pagesScanned, 'URL'),
    formatDuration(report.durationMs),
  ].filter(Boolean)

  return (
    <ReportContext.Provider value={context}>
      {mode !== 'sample' && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="on-ink text-sm">{leading}</div>
          <ReportToolbar
            domainUrl={domainUrl}
            shareToken={mode === 'owner' ? shareToken : null}
          />
        </div>
      )}

      <header className="bento">
        <div className="grid gap-6 p-6 sm:p-8 md:grid-cols-[minmax(0,1fr)_15rem] md:gap-10">
          <div className="min-w-0">
            <h1 className="font-display text-[1.7rem] leading-[1.05] tracking-tight [overflow-wrap:anywhere] min-[420px]:text-4xl sm:text-5xl">
              {host}
            </h1>
            <p className="mt-3 text-sm text-muted-foreground">
              {meta.join(', ')}
            </p>
            <p className="mt-6 font-display text-2xl leading-snug sm:text-[1.7rem]">
              {verdict.headline}
            </p>
            <p className="mt-2 max-w-prose text-[15px] leading-relaxed text-muted-foreground">
              {verdict.detail}
            </p>
          </div>

          <div className="md:pt-1">
            <div className="flex items-end justify-between gap-3">
              <p
                className="font-display text-7xl leading-[0.8]"
                style={{ color: gradeColor(summary.grade) }}
              >
                {summary.score}
              </p>
              <p className="pb-1 text-right text-sm leading-tight text-muted-foreground">
                out of 100
                <span className="block font-medium text-foreground">
                  Grade {summary.grade}
                </span>
              </p>
            </div>
            <div className="mt-5">
              <GradeRuler score={summary.score} grade={summary.grade} />
            </div>
            {comparison && (
              <p className="mt-3 text-sm text-muted-foreground">
                {comparison.scoreDelta === 0 ? (
                  'Same score as the last scan'
                ) : (
                  <>
                    <span
                      className={cn(
                        'font-medium',
                        comparison.scoreDelta > 0
                          ? 'text-index'
                          : 'text-destructive'
                      )}
                    >
                      {comparison.scoreDelta > 0 ? '+' : '−'}
                      {Math.abs(comparison.scoreDelta)}
                    </span>{' '}
                    since {formatDate(comparison.previousScannedAt)}
                  </>
                )}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 border-t border-border sm:grid-cols-4">
          {tiers.map(({ tier, count }, index) => (
            <button
              key={tier}
              type="button"
              onClick={() => context.showIssues({ tier })}
              className={cn(
                'flex items-center gap-3 px-6 py-4 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 sm:px-8',
                index % 2 === 1 && 'border-l border-border',
                index >= 2 && 'border-t border-border sm:border-t-0',
                index === 2 && 'sm:border-l'
              )}
            >
              <TierIcon tier={tier} className="size-5" />
              <span>
                <span className="block text-2xl font-semibold leading-none tracking-tight">
                  {count}
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {TIER_PLURAL[tier]}
                </span>
              </span>
            </button>
          ))}
        </div>
      </header>

      <div
        id="report-tabs"
        className="sticky top-[var(--report-sticky-top,0px)] z-20 -mx-4 mt-6 scroll-mt-4 border-b border-border bg-background/95 px-4 backdrop-blur sm:-mx-8 sm:px-8 print:hidden"
      >
        <div
          className="-mb-px flex gap-1 overflow-x-auto"
          role="tablist"
          aria-label="Report sections"
          onKeyDown={(event) => {
            // Arrow keys move between tabs, as the tab pattern expects.
            const step =
              event.key === 'ArrowRight'
                ? 1
                : event.key === 'ArrowLeft'
                  ? -1
                  : 0
            if (step === 0) return
            event.preventDefault()
            const next =
              tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length]!
            selectTab(next)
            document.getElementById(`tab-${next}`)?.focus()
          }}
        >
          {tabs.map((entry) => (
            <button
              key={entry}
              type="button"
              role="tab"
              id={`tab-${entry}`}
              aria-selected={tab === entry}
              aria-controls={`panel-${entry}`}
              tabIndex={tab === entry ? 0 : -1}
              onClick={() => selectTab(entry)}
              className={cn(
                'whitespace-nowrap border-b-2 px-3 py-3 text-sm outline-none transition-colors focus-visible:bg-muted',
                tab === entry
                  ? 'border-foreground font-medium text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              {TAB_LABEL[entry]}
              {tabCount[entry] != null && (
                <span className="ml-1.5 tabular-nums text-muted-foreground">
                  {tabCount[entry]}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
        className="mt-6"
      >
        {tab === 'overview' && <OverviewTab history={history} />}
        {tab === 'issues' && (
          <IssuesTab key={issueFocus.nonce} focus={issueFocus} />
        )}
        {tab === 'pages' && (
          <PagesTab key={pageFocus.nonce} initialFilter={pageFocus.filter} />
        )}
        {tab === 'links' && <LinksTab />}
        {tab === 'performance' && <PerformanceTab />}
      </div>

      <PageDrawer url={openUrl} onClose={() => setOpenUrl(null)} />
    </ReportContext.Provider>
  )
}
