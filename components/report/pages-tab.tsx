'use client'

import { ArrowDown, ArrowUp, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { PageAnalysis } from '@/lib/report-types'
import {
  PAGE_FILTER_LABEL,
  matchesPageFilter,
  plural,
  sortPages,
  type PageFilter,
  type PageSortKey,
} from '@/lib/report-view'
import { cn } from '@/lib/utils'
import { EmptyNote, IndexabilityPill, TierIcon, statusTone } from './primitives'
import { useReport } from './report-context'

const PAGE_SIZE = 50

const FILTERS: PageFilter[] = [
  'all',
  'issues',
  'indexable',
  'excluded',
  'redirect',
  'error',
  'orphan',
  'deep',
  'not-in-sitemap',
]

const COLUMNS: Array<{
  key: PageSortKey
  label: string
  numeric?: boolean
  /** Direction used the first time the column is clicked. */
  first: 'asc' | 'desc'
  className?: string
}> = [
  { key: 'url', label: 'URL', first: 'asc' },
  {
    key: 'status',
    label: 'Status',
    first: 'desc',
    className: 'hidden sm:table-cell',
  },
  { key: 'issues', label: 'Issues', first: 'desc' },
  { key: 'score', label: 'Score', numeric: true, first: 'asc' },
  {
    key: 'depth',
    label: 'Depth',
    numeric: true,
    first: 'desc',
    className: 'hidden md:table-cell',
  },
  {
    key: 'inlinks',
    label: 'Inlinks',
    numeric: true,
    first: 'asc',
    className: 'hidden md:table-cell',
  },
  {
    key: 'words',
    label: 'Words',
    numeric: true,
    first: 'asc',
    className: 'hidden lg:table-cell',
  },
]

function IssueCounts({ page }: { page: PageAnalysis }) {
  const errors = page.errors ?? 0
  const warnings = page.warnings ?? 0
  const notices = page.notices ?? 0
  if (errors + warnings + notices === 0) {
    return <span className="text-muted-foreground">None</span>
  }
  return (
    <span className="flex gap-2.5 whitespace-nowrap tabular-nums">
      {(
        [
          ['error', errors],
          ['warning', warnings],
          ['notice', notices],
        ] as const
      ).map(
        ([tier, count]) =>
          count > 0 && (
            <span
              key={tier}
              className="inline-flex items-center gap-1"
              title={plural(count, tier)}
            >
              <TierIcon tier={tier} className="size-3.5" />
              {count}
              <span className="sr-only">
                {' '}
                {count === 1 ? tier : `${tier}s`}
              </span>
            </span>
          )
      )}
    </span>
  )
}

/** Remounted (by key) when another tab asks for a specific filter. */
export function PagesTab({ initialFilter }: { initialFilter: PageFilter }) {
  const { report, openPage } = useReport()
  const [filter, setFilter] = useState<PageFilter>(initialFilter)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<{
    key: PageSortKey
    direction: 'asc' | 'desc'
  }>({
    key: 'issues',
    direction: 'desc',
  })
  const [limit, setLimit] = useState(PAGE_SIZE)
  const context = useMemo(
    () => ({
      hasSitemap: Boolean(report.sitemap?.found && report.sitemap.urlCount > 0),
      homeUrl: report.pageAnalysis.find((page) => page.path === '/')?.url,
    }),
    [report]
  )

  const counts = useMemo(() => {
    const out = {} as Record<PageFilter, number>
    for (const option of FILTERS) {
      out[option] = report.pageAnalysis.filter((page) =>
        matchesPageFilter(page, option, context)
      ).length
    }
    return out
  }, [report.pageAnalysis, context])

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const filtered = report.pageAnalysis.filter((page) => {
      if (!matchesPageFilter(page, filter, context)) return false
      if (!needle) return true
      return `${page.url} ${page.facts?.title ?? ''}`
        .toLowerCase()
        .includes(needle)
    })
    return sortPages(filtered, sort.key, sort.direction)
  }, [report.pageAnalysis, filter, query, sort, context])

  const shown = rows.slice(0, limit)

  const onSort = (column: (typeof COLUMNS)[number]) =>
    setSort((current) =>
      current.key === column.key
        ? {
            key: column.key,
            direction: current.direction === 'asc' ? 'desc' : 'asc',
          }
        : { key: column.key, direction: column.first }
    )

  if (report.pageAnalysis.length === 0) {
    return (
      <EmptyNote title="No pages were crawled">
        The crawler did not get an HTML page back from this site. Site-level
        checks such as robots.txt and the sitemap are on the Issues tab.
      </EmptyNote>
    )
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="page-filter">
          Show
        </label>
        <select
          id="page-filter"
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value as PageFilter)
            setLimit(PAGE_SIZE)
          }}
          className="h-9 rounded-full border border-border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {FILTERS.filter(
            (option) =>
              option === 'all' || counts[option] > 0 || option === filter
          ).map((option) => (
            <option key={option} value={option}>
              {PAGE_FILTER_LABEL[option]} ({counts[option]})
            </option>
          ))}
        </select>
        <div className="relative min-w-40 flex-1 sm:max-w-xs">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <label className="sr-only" htmlFor="page-search">
            Search URLs and titles
          </label>
          <input
            id="page-search"
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setLimit(PAGE_SIZE)
            }}
            placeholder="Search URLs and titles"
            className="h-9 w-full rounded-full border border-border bg-card pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
          />
        </div>
        <p className="ml-auto text-sm text-muted-foreground" aria-live="polite">
          {rows.length.toLocaleString('en-US')} of{' '}
          {report.pageAnalysis.length.toLocaleString('en-US')} URLs
        </p>
      </div>

      {rows.length === 0 ? (
        <div className="mt-4">
          <EmptyNote title="No URLs match">
            Clear the search or pick a different filter.
          </EmptyNote>
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-3xl border border-border bg-card">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                {COLUMNS.map((column) => {
                  const active = sort.key === column.key
                  return (
                    <th
                      key={column.key}
                      scope="col"
                      aria-sort={
                        active
                          ? sort.direction === 'asc'
                            ? 'ascending'
                            : 'descending'
                          : 'none'
                      }
                      className={cn(
                        'px-3 py-2.5 font-medium first:pl-5 last:pr-5',
                        column.numeric && 'text-right',
                        column.className
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onSort(column)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40',
                          active && 'text-foreground'
                        )}
                      >
                        {column.label}
                        {active &&
                          (sort.direction === 'asc' ? (
                            <ArrowUp className="size-3" aria-hidden />
                          ) : (
                            <ArrowDown className="size-3" aria-hidden />
                          ))}
                      </button>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {shown.map((page) => {
                const facts = page.facts
                const scored = facts ? facts.isHtml : true
                return (
                  <tr
                    key={page.url}
                    onClick={() => openPage(page.url)}
                    className="cursor-pointer align-top hover:bg-muted/40"
                  >
                    <td className="max-w-0 py-2.5 pl-5 pr-3 sm:w-[46%]">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation()
                          openPage(page.url)
                        }}
                        className="block max-w-full truncate rounded text-left font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                        title={page.url}
                      >
                        {page.path}
                      </button>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                        {facts?.redirectTo
                          ? `→ ${facts.redirectTo}`
                          : facts?.title || (scored ? 'No title' : '')}
                      </span>
                      {facts && (
                        <span className="mt-1 block sm:hidden">
                          <IndexabilityPill kind={facts.indexability} />
                        </span>
                      )}
                    </td>
                    <td className="hidden px-3 py-2.5 sm:table-cell">
                      {facts ? (
                        <span className="flex flex-col items-start gap-1">
                          <IndexabilityPill kind={facts.indexability} />
                          <span
                            className={cn(
                              'text-xs tabular-nums',
                              statusTone(facts.status)
                            )}
                          >
                            {facts.status === 0
                              ? 'No response'
                              : `HTTP ${facts.status}`}
                          </span>
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-xs">
                      <IssueCounts page={page} />
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {scored ? (
                        page.score
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="hidden px-3 py-2.5 text-right tabular-nums md:table-cell">
                      {facts?.depth ?? (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="hidden px-3 py-2.5 text-right tabular-nums md:table-cell">
                      {facts ? facts.inlinks : '—'}
                    </td>
                    <td className="hidden py-2.5 pl-3 pr-5 text-right tabular-nums lg:table-cell">
                      {facts?.isHtml ? (
                        facts.wordCount.toLocaleString('en-US')
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {rows.length > shown.length && (
        <div className="mt-4 text-center">
          <button
            type="button"
            onClick={() => setLimit((current) => current + PAGE_SIZE * 2)}
            className="h-9 rounded-full border border-border bg-card px-4 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            Show {Math.min(PAGE_SIZE * 2, rows.length - shown.length)} more
          </button>
        </div>
      )}
    </div>
  )
}
