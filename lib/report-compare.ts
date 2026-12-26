import {
  IMPLICIT_PASS_CHECKS,
  type AggregatedCheck,
  type IssueTier,
  type SEOReport,
} from '@/lib/report-types'

/** What changed between two scans of the same site. */

export interface CheckChange {
  id: string
  label: string
  category: string
  /** Tier now; 'pass' when fixed. */
  tier: IssueTier
  /** Tier in the earlier scan; 'pass' when it was not an issue then. */
  previousTier: IssueTier
  /** Pages affected now and before. */
  affected: number
  previousAffected: number
}

export interface ReportComparison {
  previousId?: string
  previousScannedAt: string
  scoreDelta: number
  previousScore: number
  pagesDelta: number
  errorsDelta: number
  warningsDelta: number
  /** Issues that did not exist in the earlier scan. */
  introduced: CheckChange[]
  /** Issues from the earlier scan that now pass. */
  resolved: CheckChange[]
  /** Still failing, on more pages or at a higher severity. */
  worsened: CheckChange[]
  /** Still failing, on fewer pages or at a lower severity. */
  improved: CheckChange[]
  categoryDeltas: Array<{ category: string; score: number; delta: number }>
}

const RANK: Record<IssueTier, number> = {
  error: 3,
  warning: 2,
  notice: 1,
  pass: 0,
}

function tierOf(check: AggregatedCheck | undefined): IssueTier {
  if (!check) return 'pass'
  if (check.tier) return check.tier
  return check.status === 'critical'
    ? 'error'
    : check.status === 'warning'
      ? 'warning'
      : 'pass'
}

function change(
  now: AggregatedCheck | undefined,
  before: AggregatedCheck | undefined
): CheckChange {
  const source = (now ?? before)!
  return {
    id: source.id,
    label: source.label,
    category: source.category,
    tier: tierOf(now),
    previousTier: tierOf(before),
    affected: now && now.status !== 'good' ? now.issueCount : 0,
    previousAffected:
      before && before.status !== 'good' ? before.issueCount : 0,
  }
}

export function compareReports(
  current: SEOReport,
  previous: SEOReport,
  previousId?: string
): ReportComparison {
  const before = new Map(previous.aggregatedChecks.map((c) => [c.id, c]))
  const now = new Map(current.aggregatedChecks.map((c) => [c.id, c]))

  const introduced: CheckChange[] = []
  const resolved: CheckChange[] = []
  const worsened: CheckChange[] = []
  const improved: CheckChange[] = []

  for (const [id, check] of now) {
    const old = before.get(id)
    const tier = tierOf(check)
    const oldTier = tierOf(old)
    if (tier === 'pass') continue
    // A check the earlier scan did not run says nothing about what changed.
    // The exception is a check that is only recorded when it fails: its
    // absence means every page passed it.
    if (!old && !IMPLICIT_PASS_CHECKS.has(id)) continue
    const item = change(check, old)
    if (oldTier === 'pass') introduced.push(item)
    else if (
      RANK[tier] > RANK[oldTier] ||
      item.affected > item.previousAffected
    )
      worsened.push(item)
    else if (
      RANK[tier] < RANK[oldTier] ||
      item.affected < item.previousAffected
    )
      improved.push(item)
  }
  for (const [id, old] of before) {
    if (tierOf(old) === 'pass') continue
    const check = now.get(id)
    const passesNow = check
      ? tierOf(check) === 'pass'
      : IMPLICIT_PASS_CHECKS.has(id)
    if (passesNow) resolved.push(change(check, old))
  }

  const bySeverity = (a: CheckChange, b: CheckChange) =>
    Math.max(RANK[b.tier], RANK[b.previousTier]) -
    Math.max(RANK[a.tier], RANK[a.previousTier])
  introduced.sort(bySeverity)
  resolved.sort(bySeverity)
  worsened.sort(bySeverity)
  improved.sort(bySeverity)

  const previousCategories = new Map(
    (previous.categoryScores ?? []).map((c) => [c.category, c.score])
  )
  const categoryDeltas: ReportComparison['categoryDeltas'] = []
  for (const category of current.categoryScores ?? []) {
    const earlier = previousCategories.get(category.category)
    if (category.score == null || earlier == null) continue
    if (category.score !== earlier) {
      categoryDeltas.push({
        category: category.category,
        score: category.score,
        delta: category.score - earlier,
      })
    }
  }

  return {
    previousId,
    previousScannedAt: previous.scannedAt,
    scoreDelta: current.summary.score - previous.summary.score,
    previousScore: previous.summary.score,
    pagesDelta: current.pagesScanned - previous.pagesScanned,
    errorsDelta:
      current.summary.criticalIssues - previous.summary.criticalIssues,
    warningsDelta:
      current.summary.warningIssues - previous.summary.warningIssues,
    introduced,
    resolved,
    worsened,
    improved,
    categoryDeltas,
  }
}
