'use client'

import { Check, ChevronDown, Copy, ExternalLink, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type {
  AggregatedCheck,
  CheckCategory,
  IssueTier,
} from '@/lib/report-types'
import {
  CATEGORY_LABELS,
  CATEGORY_NOTES,
  TIER_HELP,
  TIER_PLURAL,
  affectedLabel,
  tierOfCheck,
} from '@/lib/report-view'
import { CATEGORY_ORDER } from '@/lib/scoring'
import { cn } from '@/lib/utils'
import { EmptyNote, TierBadge, TierIcon } from './primitives'
import { useReport, type IssueFocus } from './report-context'

type TierFilter = IssueTier | 'all'

const TIER_FILTERS: TierFilter[] = ['all', 'error', 'warning', 'notice', 'pass']

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 2000)
        })
      }}
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      {copied ? (
        <Check className="size-3.5" aria-hidden />
      ) : (
        <Copy className="size-3.5" aria-hidden />
      )}
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

function LevelChip({ label, level }: { label: string; level?: string }) {
  if (!level) return null
  return (
    <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
      {label}: {level}
    </span>
  )
}

function IssueRow({
  check,
  open,
  onToggle,
}: {
  check: AggregatedCheck
  open: boolean
  onToggle: () => void
}) {
  const { openPage, hasPage, reportId, accessQuery, mode } = useReport()
  const tier = tierOfCheck(check)
  const affected = check.pageBreakdown ?? []
  const hiddenCount = Math.max(0, check.issueCount - affected.length)
  const panelId = `issue-${check.id}`

  return (
    <li id={`check-${check.id}`} className="scroll-mt-24">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 sm:px-5"
      >
        <TierIcon tier={tier} />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{check.label}</span>
          <span className="mt-0.5 block truncate text-sm text-muted-foreground">
            {tier === 'pass' ? check.issueText : check.currentValue}
          </span>
        </span>
        {tier !== 'pass' && (
          <span className="shrink-0 text-right text-sm tabular-nums sm:w-36">
            {affectedLabel(check)}
          </span>
        )}
        <span className="hidden w-32 shrink-0 text-right text-xs text-muted-foreground md:block">
          {CATEGORY_LABELS[check.category]}
        </span>
        <ChevronDown
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-180'
          )}
          aria-hidden
        />
      </button>

      {open && (
        <div
          id={panelId}
          className="border-t border-border bg-background/60 px-4 py-5 sm:px-5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <TierBadge tier={tier} />
            <LevelChip label="Impact" level={check.impact} />
            <LevelChip label="Effort" level={check.effort} />
            {check.wcag && (
              <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                WCAG {check.wcag}
              </span>
            )}
          </div>

          <div className="mt-4 grid gap-5 md:grid-cols-2">
            {check.whyItMatters && (
              <div>
                <h4 className="text-sm font-medium">Why it matters</h4>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {check.whyItMatters}
                </p>
              </div>
            )}
            {check.howToFix && (
              <div>
                <h4 className="text-sm font-medium">
                  {tier === 'pass' ? 'Keep it that way' : 'How to fix'}
                </h4>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {check.howToFix}
                </p>
                {check.reference && (
                  <a
                    href={check.reference}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1 text-sm underline underline-offset-4"
                  >
                    Documentation
                    <ExternalLink className="size-3.5" aria-hidden />
                  </a>
                )}
              </div>
            )}
          </div>

          {check.snippet && tier !== 'pass' && (
            <div className="mt-5 overflow-hidden rounded-xl border border-border bg-card">
              <div className="flex items-center justify-between border-b border-border px-3 py-1.5">
                <span className="text-xs text-muted-foreground">Example</span>
                <CopyButton text={check.snippet} />
              </div>
              <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
                <code>{check.snippet}</code>
              </pre>
            </div>
          )}

          {affected.length > 0 && (
            <div className="mt-5">
              <h4 className="text-sm font-medium">
                Affected {check.scope === 'page' ? 'pages' : 'URLs'}
                <span className="ml-1.5 font-normal text-muted-foreground">
                  {Math.max(check.issueCount, affected.length).toLocaleString(
                    'en-US'
                  )}
                </span>
              </h4>
              <div className="mt-2 max-h-80 overflow-y-auto rounded-xl border border-border bg-card">
                <table className="w-full text-left text-sm">
                  <tbody className="divide-y divide-border">
                    {affected.map((page, index) => {
                      const url = page.url
                      const clickable = Boolean(url && hasPage(url))
                      return (
                        <tr
                          key={`${page.url ?? page.path}-${index}`}
                          className="align-top"
                        >
                          <td className="w-[45%] px-3 py-2">
                            {clickable ? (
                              <button
                                type="button"
                                onClick={() => openPage(url!)}
                                className="break-all text-left font-mono text-xs underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
                              >
                                {page.path}
                              </button>
                            ) : (
                              <span className="break-all font-mono text-xs">
                                {page.path}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-xs text-muted-foreground">
                            <span className="break-words text-foreground">
                              {page.value}
                            </span>
                            {page.message && page.message !== page.value && (
                              <span className="mt-0.5 block break-words">
                                {page.message}
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {hiddenCount > 0 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Showing the first {affected.length}.{' '}
                  {mode === 'sample' ? (
                    'On your own reports, the CSV export lists every one.'
                  ) : (
                    <a
                      href={`/api/report/${reportId}/export?type=issues${accessQuery}`}
                      className="underline underline-offset-4"
                    >
                      Download the full list as CSV
                    </a>
                  )}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  )
}

/** Remounted (by key) when another tab jumps to a severity, area or check. */
export function IssuesTab({ focus }: { focus: IssueFocus }) {
  const { report } = useReport()
  const [tier, setTier] = useState<TierFilter>(focus.tier ?? 'all')
  const [category, setCategory] = useState<CheckCategory | 'all'>(
    focus.category ?? 'all'
  )
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(focus.checkId ? [focus.checkId] : [])
  )
  useEffect(() => {
    if (!focus.checkId) return
    const id = focus.checkId
    const frame = requestAnimationFrame(() => {
      document
        .getElementById(`check-${id}`)
        ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(frame)
  }, [focus.checkId])

  const counts = useMemo(() => {
    const out: Record<TierFilter, number> = {
      all: 0,
      error: 0,
      warning: 0,
      notice: 0,
      pass: 0,
    }
    for (const check of report.aggregatedChecks) {
      const t = tierOfCheck(check)
      out[t]++
      if (t !== 'pass') out.all++
    }
    return out
  }, [report.aggregatedChecks])

  const categories = useMemo(() => {
    const present = new Set(report.aggregatedChecks.map((c) => c.category))
    return CATEGORY_ORDER.filter((c) => present.has(c))
  }, [report.aggregatedChecks])

  const needle = query.trim().toLowerCase()
  const visible = report.aggregatedChecks.filter((check) => {
    const t = tierOfCheck(check)
    // "All issues" leaves passes out, except one that was jumped to directly.
    if (tier === 'all') {
      if (t === 'pass' && check.id !== focus.checkId) return false
    } else if (t !== tier) {
      return false
    }
    if (category !== 'all' && check.category !== category) return false
    if (needle) {
      const haystack =
        `${check.label} ${check.issueText} ${check.currentValue} ${check.id}`.toLowerCase()
      if (!haystack.includes(needle)) return false
    }
    return true
  })

  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <div
          className="flex flex-wrap gap-1.5"
          role="group"
          aria-label="Filter by severity"
        >
          {TIER_FILTERS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={tier === option}
              title={option === 'all' ? undefined : TIER_HELP[option]}
              onClick={() => setTier(option)}
              className={cn(
                'inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40',
                tier === option
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-card hover:bg-muted'
              )}
            >
              {option === 'all' ? 'All issues' : TIER_PLURAL[option]}
              <span
                className={cn(
                  'tabular-nums',
                  tier === option ? 'opacity-70' : 'text-muted-foreground'
                )}
              >
                {counts[option]}
              </span>
            </button>
          ))}
        </div>
        <div className="ml-auto flex w-full flex-wrap gap-2 sm:w-auto">
          <label className="sr-only" htmlFor="issue-category">
            Area
          </label>
          <select
            id="issue-category"
            value={category}
            onChange={(event) =>
              setCategory(event.target.value as CheckCategory | 'all')
            }
            className="h-9 flex-1 rounded-full border border-border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40 sm:flex-none"
          >
            <option value="all">All areas</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
          <div className="relative flex-1 sm:w-56 sm:flex-none">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <label className="sr-only" htmlFor="issue-search">
              Search issues
            </label>
            <input
              id="issue-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search issues"
              className="h-9 w-full rounded-full border border-border bg-card pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
            />
          </div>
        </div>
      </div>

      {category !== 'all' && CATEGORY_NOTES[category] && (
        <p className="mt-3 max-w-prose text-sm text-muted-foreground">
          {CATEGORY_NOTES[category]}
        </p>
      )}

      <div className="mt-4">
        {visible.length === 0 ? (
          <EmptyNote
            title={
              needle ? `Nothing matches “${query.trim()}”` : 'Nothing here'
            }
          >
            {needle
              ? 'Try a different word, or clear the filters.'
              : tier === 'all' || tier === 'pass'
                ? 'No checks match these filters.'
                : `No ${TIER_PLURAL[tier].toLowerCase()} in this area.`}
          </EmptyNote>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-3xl border border-border bg-card">
            {visible.map((check) => (
              <IssueRow
                key={check.id}
                check={check}
                open={open.has(check.id)}
                onToggle={() => toggle(check.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
