'use client'

import { ArrowDownRight, ArrowUpRight, ChevronRight } from 'lucide-react'
import Link from 'next/link'
import type { ReportHistory } from '@/lib/report-access'
import type { CheckChange } from '@/lib/report-compare'
import {
  CATEGORY_LABELS,
  INDEX_GROUP_LABEL,
  INDEXABILITY_LABEL,
  affectedLabel,
  formatDate,
  indexGroups,
  plural,
  tierOfCheck,
  type IndexGroup,
  type PageFilter,
} from '@/lib/report-view'
import { cn } from '@/lib/utils'
import { MeterRows, ScoreTrend, SegmentedBar } from './charts'
import { EmptyNote, Panel, TierIcon } from './primitives'
import { useReport } from './report-context'

const GROUP_COLOR: Record<IndexGroup, string> = {
  indexable: 'var(--viz-ok)',
  excluded: 'var(--viz-choice)',
  redirect: 'var(--viz-redirect)',
  error: 'var(--viz-error)',
  other: 'var(--viz-neutral)',
}

const GROUP_FILTER: Partial<Record<IndexGroup, PageFilter>> = {
  indexable: 'indexable',
  excluded: 'excluded',
  redirect: 'redirect',
  error: 'error',
}

function ChangeList({
  title,
  items,
  good,
}: {
  title: string
  items: CheckChange[]
  good: boolean
}) {
  const { showIssues } = useReport()
  if (items.length === 0) return null
  return (
    <div>
      <h3 className="flex items-center gap-1.5 text-sm font-medium">
        {good ? (
          <ArrowUpRight className="size-4 text-index" aria-hidden />
        ) : (
          <ArrowDownRight className="size-4 text-destructive" aria-hidden />
        )}
        {title}
        <span className="font-normal text-muted-foreground">
          {items.length}
        </span>
      </h3>
      <ul className="mt-2 space-y-1">
        {items.slice(0, 6).map((item) => (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => showIssues({ checkId: item.id, tier: 'all' })}
              className="flex w-full items-baseline justify-between gap-3 rounded-md px-2 py-1 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <span className="min-w-0 truncate">{item.label}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {item.previousAffected} → {item.affected}
              </span>
            </button>
          </li>
        ))}
        {items.length > 6 && (
          <li className="px-2 text-xs text-muted-foreground">
            and {items.length - 6} more
          </li>
        )}
      </ul>
    </div>
  )
}

export function OverviewTab({ history }: { history?: ReportHistory | null }) {
  const { report, reportId, mode, showIssues, showPages, showTab } = useReport()
  const priorities = report.aggregatedChecks
    .filter((check) => {
      const tier = tierOfCheck(check)
      return tier === 'error' || tier === 'warning'
    })
    .slice(0, 6)

  const groups = indexGroups(report.indexability)
  const coverage = report.coverage
  const comparison = history?.comparison ?? null
  const trend = (history?.points ?? []).map((point) => ({
    id: point.id,
    date: point.createdAt,
    label: formatDate(point.createdAt),
    score: point.score,
  }))
  const categories = (report.categoryScores ?? []).filter(
    (c) => c.score != null
  )

  const crawlNotes: string[] = []
  if (coverage?.stopReason === 'cap') {
    crawlNotes.push(
      `Stopped at the ${coverage.cap}-URL limit with ${plural(
        Math.max(0, coverage.discovered - coverage.crawled),
        'more URL'
      )} found. Orphan and sitemap checks only cover what was crawled.`
    )
  }
  if (coverage?.blockedByRobots) {
    crawlNotes.push(
      `${plural(coverage.blockedByRobots, 'URL')} skipped because robots.txt disallows ${
        coverage.blockedByRobots === 1 ? 'it' : 'them'
      }.`
    )
  }
  if (report.requestedOrigin) {
    crawlNotes.push(
      `${report.requestedOrigin} redirects here, so this is the site that was crawled.`
    )
  }
  if (report.sitemap && !report.sitemap.found) {
    crawlNotes.push(
      'No XML sitemap was found, so URLs were discovered by following links only.'
    )
  } else if (report.sitemap?.found) {
    crawlNotes.push(
      `${plural(report.sitemap.urlCount, 'URL')}${report.sitemap.truncated ? '+' : ''} listed in ${plural(
        report.sitemap.files.length,
        'sitemap file'
      )}.`
    )
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0 space-y-5">
        <Panel
          title="Fix first"
          description="Ranked by how much each one is costing the score: severity, then how many pages it touches."
        >
          {priorities.length === 0 ? (
            <EmptyNote title="No errors or warnings">
              Every weighted check passed on the pages crawled. Notices, if any,
              are on the Issues tab.
            </EmptyNote>
          ) : (
            <ol className="-mx-2 divide-y divide-border">
              {priorities.map((check) => (
                <li key={check.id}>
                  <button
                    type="button"
                    onClick={() =>
                      showIssues({ checkId: check.id, tier: 'all' })
                    }
                    className="group flex w-full items-start gap-3 rounded-xl px-2 py-3 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/40"
                  >
                    <TierIcon tier={tierOfCheck(check)} className="mt-0.5" />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-medium">{check.label}</span>
                        <span className="text-xs text-muted-foreground">
                          {affectedLabel(check)}
                        </span>
                      </span>
                      <span className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">
                        {check.scope === 'page'
                          ? check.issueText.replace(/^\d+ \/ \d+ pages: /, '')
                          : check.issueText}
                      </span>
                    </span>
                    <ChevronRight
                      className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                      aria-hidden
                    />
                  </button>
                </li>
              ))}
            </ol>
          )}
          {priorities.length > 0 && (
            <button
              type="button"
              onClick={() => showIssues({ tier: 'all' })}
              className="mt-3 text-sm underline underline-offset-4"
            >
              See all {report.summary.totalChecks - report.summary.passedChecks}{' '}
              issues
            </button>
          )}
        </Panel>

        {comparison && (
          <Panel
            title="Since the last scan"
            description={
              <>
                Compared with the scan from{' '}
                {formatDate(comparison.previousScannedAt)}, which scored{' '}
                {comparison.previousScore}.
              </>
            }
            action={
              comparison.previousId && mode === 'owner' ? (
                <Link
                  href={`/dashboard/report/${comparison.previousId}`}
                  className="text-sm underline underline-offset-4"
                >
                  Open that scan
                </Link>
              ) : undefined
            }
          >
            {comparison.introduced.length +
              comparison.resolved.length +
              comparison.worsened.length +
              comparison.improved.length ===
            0 ? (
              <p className="text-sm text-muted-foreground">
                The same checks pass and fail as last time.
              </p>
            ) : (
              <div className="grid gap-5 sm:grid-cols-2">
                <ChangeList title="Fixed" items={comparison.resolved} good />
                <ChangeList
                  title="New issues"
                  items={comparison.introduced}
                  good={false}
                />
                <ChangeList title="Improved" items={comparison.improved} good />
                <ChangeList
                  title="Got worse"
                  items={comparison.worsened}
                  good={false}
                />
              </div>
            )}
          </Panel>
        )}

        <Panel
          title="What was crawled"
          description="Every URL fetched, by whether a search engine could index it."
          action={
            <button
              type="button"
              onClick={() => showTab('pages')}
              className="text-sm underline underline-offset-4"
            >
              All {report.pagesScanned} URLs
            </button>
          }
        >
          {groups.length === 0 ? (
            <EmptyNote title="No URLs were fetched" />
          ) : (
            <SegmentedBar
              label="Crawled URLs by indexability"
              segments={groups.map((entry) => ({
                key: entry.group,
                label: INDEX_GROUP_LABEL[entry.group],
                value: entry.count,
                color: GROUP_COLOR[entry.group],
                detail: entry.parts
                  .map(
                    (part) => `${INDEXABILITY_LABEL[part.kind]}: ${part.count}`
                  )
                  .join(' · '),
              }))}
              onSelect={(key) => {
                const filter = GROUP_FILTER[key as IndexGroup]
                if (filter) showPages(filter)
                else showTab('pages')
              }}
            />
          )}
          {crawlNotes.length > 0 && (
            <ul className="mt-4 space-y-1.5 border-t border-border pt-4 text-sm text-muted-foreground">
              {crawlNotes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div className="min-w-0 space-y-5">
        <Panel title="Score by area">
          {categories.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No scored checks in this report.
            </p>
          ) : (
            <div className="-mx-2">
              <MeterRows
                rows={categories.map((category) => {
                  const issues = category.errors + category.warnings
                  return {
                    key: category.category,
                    label: CATEGORY_LABELS[category.category],
                    value: category.score,
                    note:
                      issues > 0
                        ? [
                            category.errors > 0 &&
                              plural(category.errors, 'error'),
                            category.warnings > 0 &&
                              plural(category.warnings, 'warning'),
                          ]
                            .filter(Boolean)
                            .join(', ')
                        : undefined,
                  }
                })}
                onSelect={(key) =>
                  showIssues({
                    category: key as keyof typeof CATEGORY_LABELS,
                    tier: 'all',
                  })
                }
              />
            </div>
          )}
        </Panel>

        {trend.length >= 2 && (
          <Panel
            title="Score history"
            description={`${trend.length} scans of this site.`}
          >
            <ScoreTrend points={trend} currentId={reportId} />
            <ul className="mt-3 max-h-48 divide-y divide-border overflow-y-auto border-t border-border text-sm">
              {[...(history?.points ?? [])].reverse().map((point) => {
                const current = point.id === reportId
                const row = (
                  <>
                    <span className={cn('flex-1', current && 'font-medium')}>
                      {formatDate(point.createdAt)}
                      {current && (
                        <span className="ml-1.5 text-xs text-muted-foreground">
                          this scan
                        </span>
                      )}
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {point.pagesCrawled != null
                        ? plural(point.pagesCrawled, 'URL')
                        : ''}
                    </span>
                    <span className="w-8 text-right font-medium tabular-nums">
                      {point.score}
                    </span>
                  </>
                )
                return (
                  <li key={point.id}>
                    {current || mode !== 'owner' ? (
                      <div className="flex items-center gap-3 py-2">{row}</div>
                    ) : (
                      <Link
                        href={`/dashboard/report/${point.id}`}
                        className="flex items-center gap-3 py-2 underline-offset-4 hover:underline"
                      >
                        {row}
                      </Link>
                    )}
                  </li>
                )
              })}
            </ul>
          </Panel>
        )}
      </div>
    </div>
  )
}
