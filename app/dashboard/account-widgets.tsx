import { HOBBY_MAX_PAGES, PRO_MAX_PAGES } from '@/lib/crawl-limits'
import {
  FREE_SCAN_LIMIT,
  gradeFromScore,
  gradeTone,
  hobbyScansRemaining,
} from './report-list-data'

export function AccountWidgets({
  totalScans,
  avgScore,
  subscriptionPlan,
}: {
  totalScans: number
  avgScore: number | null
  subscriptionPlan: string
}) {
  const isPro = subscriptionPlan === 'pro'
  const pageCap = isPro ? PRO_MAX_PAGES : HOBBY_MAX_PAGES
  const remaining = isPro ? null : hobbyScansRemaining(totalScans)
  const grade = avgScore == null ? null : gradeFromScore(avgScore)
  const usedShare = isPro
    ? null
    : Math.min(100, Math.round((totalScans / FREE_SCAN_LIMIT) * 100))

  const stats = [
    {
      label: 'Scans used',
      value: String(totalScans),
      suffix: isPro ? '' : `of ${FREE_SCAN_LIMIT}`,
      description: isPro
        ? 'Unlimited on Pro'
        : remaining === 0
          ? 'Hobby limit reached'
          : `${remaining} left on Hobby`,
      meter: usedShare,
    },
    {
      label: 'Average grade',
      value: grade ?? '—',
      suffix: avgScore == null ? '' : `${avgScore} out of 100`,
      description:
        avgScore == null ? 'No finished scans yet' : 'Across finished reports',
      tone: grade ? gradeTone(grade) : undefined,
    },
    {
      label: 'Plan',
      value: isPro ? 'Pro' : 'Hobby',
      suffix: '',
      description: `Up to ${pageCap} pages per scan`,
    },
  ]

  return (
    <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3 sm:gap-5">
      {stats.map((stat) => (
        <div key={stat.label} className="bento p-5 sm:p-6">
          <dt className="text-sm font-medium text-muted-foreground">
            {stat.label}
          </dt>
          <dd className="mt-3">
            <span className="flex items-baseline gap-2">
              <span
                className="font-display text-4xl leading-none tabular-nums"
                style={stat.tone ? { color: stat.tone } : undefined}
              >
                {stat.value}
              </span>
              {stat.suffix ? (
                <span className="text-sm text-muted-foreground">
                  {stat.suffix}
                </span>
              ) : null}
            </span>
            {stat.meter != null && (
              <span
                aria-hidden
                className="mt-4 block h-1.5 overflow-hidden rounded-full bg-viz-track"
              >
                <span
                  className="block h-full rounded-full bg-primary"
                  style={{ width: `${stat.meter}%` }}
                />
              </span>
            )}
            <span className="mt-3 block text-sm text-muted-foreground">
              {stat.description}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  )
}
