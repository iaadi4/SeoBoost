'use client'

import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Indexability, IssueTier } from '@/lib/report-types'
import {
  INDEXABILITY_HELP,
  INDEXABILITY_LABEL,
  TIER_LABEL,
  indexGroup,
} from '@/lib/report-view'
import { cn } from '@/lib/utils'

const TIER_STYLE: Record<IssueTier, string> = {
  error: 'text-destructive',
  warning: 'text-tier-warning',
  notice: 'text-tier-notice',
  pass: 'text-index',
}

const TIER_WASH: Record<IssueTier, string> = {
  error: 'bg-destructive/10 text-destructive',
  warning: 'bg-viz-redirect/15 text-tier-warning',
  notice: 'bg-viz-choice/12 text-tier-notice',
  pass: 'bg-index/10 text-index',
}

/** Shape differs per tier, so severity never rests on colour alone. */
export function TierIcon({
  tier,
  className,
}: {
  tier: IssueTier
  className?: string
}) {
  const Icon =
    tier === 'error'
      ? CircleAlert
      : tier === 'warning'
        ? TriangleAlert
        : tier === 'notice'
          ? Info
          : CircleCheck
  return (
    <Icon
      className={cn('size-4 shrink-0', TIER_STYLE[tier], className)}
      aria-hidden
    />
  )
}

export function TierBadge({
  tier,
  className,
}: {
  tier: IssueTier
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
        TIER_WASH[tier],
        className
      )}
    >
      <TierIcon tier={tier} className="size-3" />
      {TIER_LABEL[tier]}
    </span>
  )
}

const INDEX_STYLE = {
  indexable: 'bg-index/10 text-index',
  excluded: 'bg-viz-choice/12 text-tier-notice',
  redirect: 'bg-viz-redirect/15 text-tier-warning',
  error: 'bg-destructive/10 text-destructive',
  other: 'bg-muted text-muted-foreground',
} as const

export function IndexabilityPill({ kind }: { kind: Indexability }) {
  return (
    <span
      title={INDEXABILITY_HELP[kind]}
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium',
        INDEX_STYLE[indexGroup(kind)]
      )}
    >
      {INDEXABILITY_LABEL[kind]}
    </span>
  )
}

export function statusTone(status: number): string {
  if (status === 0) return 'text-destructive'
  if (status >= 400) return 'text-destructive'
  if (status >= 300) return 'text-tier-warning'
  return 'text-foreground'
}

export function Panel({
  title,
  description,
  action,
  children,
  className,
}: {
  title?: string
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={cn(
        'rounded-3xl border border-border bg-card p-5 sm:p-6',
        className
      )}
    >
      {(title || action) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title && (
              <h2 className="font-display text-xl leading-tight">{title}</h2>
            )}
            {description && (
              <p className="mt-1 max-w-prose text-sm leading-relaxed text-muted-foreground">
                {description}
              </p>
            )}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

export function EmptyNote({
  title,
  children,
}: {
  title: string
  children?: ReactNode
}) {
  return (
    <div className="rounded-2xl border border-dashed border-border px-5 py-8 text-center">
      <p className="font-medium">{title}</p>
      {children && (
        <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-muted-foreground">
          {children}
        </p>
      )}
    </div>
  )
}

export function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string
  value: ReactNode
  hint?: string
  tone?: 'bad' | 'warn' | 'good'
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'mt-0.5 text-2xl font-semibold tracking-tight',
          tone === 'bad' && 'text-destructive',
          tone === 'warn' && 'text-tier-warning',
          tone === 'good' && 'text-index'
        )}
      >
        {value}
      </dd>
      {hint && <dd className="mt-0.5 text-xs text-muted-foreground">{hint}</dd>}
    </div>
  )
}
