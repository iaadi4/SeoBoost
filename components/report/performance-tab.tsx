'use client'

import { CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react'
import type {
  CwvMetric,
  CwvMetricId,
  CwvRating,
  PageSpeedResult,
} from '@/lib/cwv'
import { formatDate } from '@/lib/report-view'
import { cn } from '@/lib/utils'
import { ThresholdScale } from './charts'
import { EmptyNote, Panel } from './primitives'
import { useReport } from './report-context'

/** Google's published good / poor thresholds (ms, except CLS). */
const THRESHOLDS: Record<CwvMetricId, { good: number; poor: number }> = {
  lcp: { good: 2500, poor: 4000 },
  inp: { good: 200, poor: 500 },
  cls: { good: 0.1, poor: 0.25 },
  fcp: { good: 1800, poor: 3000 },
  ttfb: { good: 800, poor: 1800 },
  tbt: { good: 200, poor: 600 },
  si: { good: 3400, poor: 5800 },
}

const METRIC_HELP: Record<CwvMetricId, string> = {
  lcp: 'How long the largest image or text block takes to appear.',
  inp: 'How quickly the page responds to taps, clicks and key presses.',
  cls: 'How much the layout jumps around while loading.',
  fcp: 'When the first content appears.',
  ttfb: 'How long the server takes to start responding.',
  tbt: 'How long the main thread is blocked while loading.',
  si: 'How quickly content is visibly filled in.',
}

const RATING_LABEL: Record<CwvRating, string> = {
  good: 'Good',
  'needs-improvement': 'Needs improvement',
  poor: 'Poor',
}

function Rating({ rating }: { rating: CwvRating }) {
  const Icon =
    rating === 'good'
      ? CircleCheck
      : rating === 'poor'
        ? CircleAlert
        : TriangleAlert
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 text-xs font-medium',
        rating === 'good' && 'text-index',
        rating === 'needs-improvement' && 'text-tier-warning',
        rating === 'poor' && 'text-destructive'
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {RATING_LABEL[rating]}
    </span>
  )
}

function MetricTile({ metric, source }: { metric: CwvMetric; source: string }) {
  const threshold = THRESHOLDS[metric.id]
  return (
    <div className="rounded-2xl border border-border bg-background p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-medium">{metric.label}</h3>
        <Rating rating={metric.rating} />
      </div>
      <p className="mt-2 text-3xl font-semibold tracking-tight">
        {metric.display}
      </p>
      <ThresholdScale
        value={metric.value}
        good={threshold.good}
        poor={threshold.poor}
        label={`${metric.label} ${metric.display}, ${RATING_LABEL[metric.rating]}. ${source}`}
      />
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        {METRIC_HELP[metric.id]}
      </p>
    </div>
  )
}

const ERROR_TEXT: Record<NonNullable<PageSpeedResult['error']>, string> = {
  'rate-limited':
    'Google PageSpeed Insights turned the request away for exceeding its quota.',
  timeout: 'Google PageSpeed Insights did not answer in time.',
  'invalid-key': 'The PageSpeed API key on this deployment was rejected.',
  unreachable: 'Google PageSpeed Insights could not be reached.',
  'api-error': 'Google PageSpeed Insights returned an error for this URL.',
}

export function PerformanceTab() {
  const { report } = useReport()
  const result = report.cwv?.[0]

  if (!result) {
    return (
      <EmptyNote title="No Core Web Vitals in this report">
        Speed measurements come from Google PageSpeed Insights and were not
        collected for this scan. The Issues tab still covers what the HTML
        shows: page weight, compression, caching and render-blocking resources.
      </EmptyNote>
    )
  }

  if (result.error) {
    return (
      <EmptyNote title="Speed data could not be collected">
        {ERROR_TEXT[result.error]}{' '}
        {result.errorMessage ? `(${result.errorMessage}) ` : ''}
        Rescan later to try again.
      </EmptyNote>
    )
  }

  const core: CwvMetricId[] = ['lcp', 'inp', 'cls']
  const field = result.field
  const fieldCore = field
    ? core.flatMap((id) => field.metrics.filter((m) => m.id === id))
    : []
  const fieldOther = field
    ? field.metrics.filter((m) => !core.includes(m.id))
    : []
  const lab = result.lab

  return (
    <div className="space-y-5">
      <Panel
        title="Core Web Vitals"
        description={
          field ? (
            <>
              What real Chrome users experienced over the last 28 days on{' '}
              {result.strategy},{' '}
              {field.scope === 'url'
                ? 'for the homepage'
                : 'across the whole site (the homepage alone has too little traffic for its own figures)'}
              . Each figure is the 75th percentile: three in four visits were at
              least this good.
            </>
          ) : (
            'Google has no real-user data for this site yet. That happens on newer or low-traffic sites and is not a fault.'
          )
        }
        action={
          field && field.passesCoreWebVitals != null ? (
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium',
                field.passesCoreWebVitals
                  ? 'bg-index/10 text-index'
                  : 'bg-destructive/10 text-destructive'
              )}
            >
              {field.passesCoreWebVitals ? (
                <CircleCheck className="size-4" aria-hidden />
              ) : (
                <CircleAlert className="size-4" aria-hidden />
              )}
              {field.passesCoreWebVitals
                ? 'Passes the assessment'
                : 'Fails the assessment'}
            </span>
          ) : undefined
        }
      >
        {fieldCore.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-3">
            {fieldCore.map((metric) => (
              <MetricTile
                key={metric.id}
                metric={metric}
                source="Real-user data, 75th percentile."
              />
            ))}
          </div>
        ) : (
          <EmptyNote title="No field data available">
            The lab test below is a single simulated load and is the best signal
            until real-user data builds up.
          </EmptyNote>
        )}
        {fieldOther.length > 0 && (
          <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2 border-t border-border pt-4 text-sm">
            {fieldOther.map((metric) => (
              <div key={metric.id} className="flex items-baseline gap-2">
                <dt className="text-muted-foreground">{metric.label}</dt>
                <dd className="font-medium tabular-nums">{metric.display}</dd>
                <Rating rating={metric.rating} />
              </div>
            ))}
          </dl>
        )}
      </Panel>

      {lab && (
        <Panel
          title="Lab test"
          description={`One simulated ${result.strategy} load of the homepage in Lighthouse on a throttled connection. Useful for finding causes; it varies between runs and is not what Google ranks on.`}
          action={
            lab.performanceScore != null ? (
              <div className="text-right">
                <p className="text-3xl font-semibold tracking-tight">
                  {lab.performanceScore}
                </p>
                <p className="text-xs text-muted-foreground">
                  Lighthouse performance
                </p>
              </div>
            ) : undefined
          }
        >
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-5">
            {lab.metrics.map((metric) => (
              <div key={metric.id}>
                <dt className="text-xs text-muted-foreground">
                  {metric.label}
                </dt>
                <dd className="mt-0.5 text-lg font-semibold tabular-nums">
                  {metric.display}
                </dd>
                <dd>
                  <Rating rating={metric.rating} />
                </dd>
              </div>
            ))}
          </dl>

          {lab.opportunities.length > 0 && (
            <div className="mt-6 border-t border-border pt-4">
              <h3 className="text-sm font-medium">
                Biggest savings Lighthouse found
              </h3>
              <ul className="mt-2 divide-y divide-border text-sm">
                {lab.opportunities.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-baseline justify-between gap-4 py-2"
                  >
                    <span>{item.title}</span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {item.displayValue}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      )}

      <p className="text-xs text-muted-foreground">
        Measured {formatDate(result.fetchedAt, true)} UTC by Google PageSpeed
        Insights for <span className="font-mono">{result.url}</span>.
      </p>
    </div>
  )
}
