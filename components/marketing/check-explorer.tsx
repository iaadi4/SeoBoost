'use client'

import { useEffect, useRef, useState } from 'react'
import { TierIcon } from '@/components/report/primitives'
import type { DigestArea } from '@/lib/sample-digest'
import { cn } from '@/lib/utils'

function issueCount(area: DigestArea): number {
  return area.checks.length - area.passed
}

/**
 * Every area the audit covers, with the sample site's real result for each
 * check. Areas are tabs; a failing check opens to show why it matters and how
 * to fix it, exactly as it reads in a report.
 */
export function CheckExplorer({ areas }: { areas: DigestArea[] }) {
  // Open on the area with the most to show.
  const busiest = areas.reduce(
    (best, area) => (issueCount(area) > issueCount(best) ? area : best),
    areas[0]
  )
  const [activeKey, setActiveKey] = useState(busiest?.key)
  const active = areas.find((area) => area.key === activeKey) ?? areas[0]

  // On narrow screens the tabs scroll sideways; keep the selected one in view
  // without moving the page itself.
  const stripRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const strip = stripRef.current
    const tab = strip?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!strip || !tab || strip.scrollWidth <= strip.clientWidth) return
    strip.scrollLeft = tab.offsetLeft - strip.offsetLeft - 8
  }, [activeKey])

  if (!active) return null
  const failing = active.checks.filter((check) => check.tier !== 'pass')
  const passing = active.checks.filter((check) => check.tier === 'pass')

  return (
    <div className="grid grid-cols-1 overflow-hidden rounded-[14px] bg-card text-left text-foreground *:min-w-0 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <div
        ref={stripRef}
        role="tablist"
        aria-label="Audit areas"
        aria-orientation="vertical"
        className="flex gap-1 overflow-x-auto border-b border-border bg-muted/40 p-2 lg:flex-col lg:overflow-visible lg:border-r lg:border-b-0 lg:p-3"
        onKeyDown={(event) => {
          const step =
            event.key === 'ArrowDown' || event.key === 'ArrowRight'
              ? 1
              : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
                ? -1
                : 0
          if (step === 0) return
          event.preventDefault()
          const index = areas.findIndex((area) => area.key === active.key)
          const next = areas[(index + step + areas.length) % areas.length]
          setActiveKey(next.key)
          document.getElementById(`area-tab-${next.key}`)?.focus()
        }}
      >
        {areas.map((area) => {
          const selected = area.key === active.key
          const issues = issueCount(area)
          return (
            <button
              key={area.key}
              id={`area-tab-${area.key}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="area-panel"
              tabIndex={selected ? 0 : -1}
              onClick={() => setActiveKey(area.key)}
              className={cn(
                'flex shrink-0 items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40',
                selected
                  ? 'bg-card font-medium text-foreground shadow-[0_0_0_1px_var(--border)]'
                  : 'text-muted-foreground hover:bg-card/70 hover:text-foreground'
              )}
            >
              <span>{area.label}</span>
              <span
                className={cn(
                  'text-xs tabular-nums',
                  issues > 0 ? 'text-tier-warning' : 'text-index'
                )}
              >
                {issues > 0 ? `${issues} to fix` : `${area.passed} passed`}
              </span>
            </button>
          )
        })}
      </div>

      <div
        id="area-panel"
        role="tabpanel"
        aria-labelledby={`area-tab-${active.key}`}
        className="min-w-0 p-4 sm:p-6"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h3 className="font-display text-xl">{active.label}</h3>
          <p className="text-sm text-muted-foreground">
            {active.passed} of {active.checks.length} checks passed on the
            sample site
          </p>
        </div>
        <ul className="mt-4 divide-y divide-border border-y border-border">
          {failing.map((check) => {
            const detail = check.why || check.fix
            const row = (
              <span className="flex min-w-0 flex-1 items-start gap-3">
                <TierIcon tier={check.tier} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">
                    {check.label}
                  </span>
                  <span className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">
                    {check.finding}
                  </span>
                </span>
              </span>
            )
            if (!detail) {
              return (
                <li key={check.id} className="flex py-3">
                  {row}
                </li>
              )
            }
            return (
              <li key={check.id}>
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-start gap-3 py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring/40 [&::-webkit-details-marker]:hidden">
                    {row}
                    <span className="mt-0.5 shrink-0 text-xs font-medium text-primary group-open:hidden">
                      How to fix
                    </span>
                    <span className="mt-0.5 hidden shrink-0 text-xs font-medium text-primary group-open:inline">
                      Close
                    </span>
                  </summary>
                  <div className="mb-4 ml-7 grid gap-4 rounded-xl bg-muted/50 p-4 text-sm leading-relaxed sm:grid-cols-2">
                    {check.why && (
                      <div>
                        <p className="font-medium">Why it matters</p>
                        <p className="mt-1 text-muted-foreground">
                          {check.why}
                        </p>
                      </div>
                    )}
                    {check.fix && (
                      <div>
                        <p className="font-medium">How to fix</p>
                        <p className="mt-1 text-muted-foreground">
                          {check.fix}
                        </p>
                      </div>
                    )}
                  </div>
                </details>
              </li>
            )
          })}
          {failing.length === 0 && (
            <li className="py-4 text-sm text-muted-foreground">
              Nothing to fix in this area on the sample site.
            </li>
          )}
        </ul>
        {passing.length > 0 && (
          <div className="mt-5">
            <p className="text-xs font-medium text-muted-foreground">Passed</p>
            <ul className="mt-2 flex flex-wrap gap-2">
              {passing.map((check) => (
                <li
                  key={check.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-[13px]"
                >
                  <TierIcon tier="pass" className="size-3.5" />
                  {check.label}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}
