import type {
  CategoryScore,
  CheckCategory,
  CheckResult,
  CheckStatus,
  Grade,
  IssueTier,
  ScoreCap,
} from '@/lib/report-types'

/**
 * Health score = weighted pass rate.
 *
 * Every check has a weight (0–10) for how much it matters to search
 * visibility. A page-level check contributes the share of crawled pages that
 * pass it; a site-level check contributes pass / partial / fail once. The
 * score is the weighted mean of those rates, so one broken template counts
 * for what it is — the same defect on 300 pages — instead of 300 deductions.
 */

export const CHECK_WEIGHTS: Record<string, number> = {
  // Can the URL be fetched and indexed at all
  'http-status': 10,
  'fetch-error': 10,
  'meta-robots': 10,
  'robots-txt': 10,
  ssl: 10,
  'soft-404': 8,
  'host-redirects': 6,
  'redirect-chain': 5,
  'canonical-conflicts': 8,
  'canonical-target': 6,
  canonical: 6,
  'canonical-gaps': 1,
  sitemap: 4,
  'sitemap-errors': 5,
  'sitemap-coverage': 3,
  'sitemap-lastmod': 1,

  // What the result looks like and whether it is unique
  title: 10,
  'title-length': 2,
  'duplicate-titles': 7,
  description: 4,
  'description-length': 1,
  'duplicate-descriptions': 3,
  h1: 6,
  'duplicate-h1': 2,
  'duplicate-content': 6,
  'word-count': 2,
  'heading-hierarchy': 2,
  hreflang: 3,
  'hreflang-reciprocity': 4,
  'url-structure': 2,
  'url-keywords': 0,
  'keyword-in-intro': 0,
  readability: 1,

  // Link graph
  'broken-internal-links': 8,
  'orphan-pages': 5,
  'click-depth': 3,
  'redirected-internal-links': 2,
  'nofollow-internal-links': 1,
  'broken-external-links': 2,
  'internal-links': 3,
  'anchor-text': 2,
  'placeholder-links': 1,
  'external-link-security': 1,

  // Rendering and experience
  viewport: 8,
  'ai-extractable-text': 6,
  'cwv-lcp': 6,
  'cwv-inp': 6,
  'cwv-cls': 6,
  'cwv-field-data': 0,
  'lab-performance': 3,
  'page-size': 3,
  compression: 3,
  'meta-refresh': 3,
  caching: 1,
  'lazy-loading': 2,
  'render-blocking': 2,
  'resource-hints': 1,
  doctype: 2,
  charset: 2,
  favicon: 1,

  // Rich results and previews
  schema: 4,
  'aggregate-rating': 6,
  'breadcrumb-schema': 1,
  'video-schema': 1,
  'faq-schema': 0,
  'og-tags': 3,
  'twitter-cards': 1,
  'img-alt': 4,
  'img-dimensions': 2,

  // AI search eligibility
  'ai-snippet-eligible': 5,
  'ai-bots-robots': 3,
  'llms-txt': 0,

  // Accessibility and security hygiene
  'html-lang': 3,
  'semantic-html': 2,
  'form-labels': 2,
  'skip-nav': 1,
  aria: 1,
  'mixed-content': 5,
  hsts: 2,
  'security-headers': 2,
}

const DEFAULT_WEIGHT = 2

export function checkWeight(id: string): number {
  return CHECK_WEIGHTS[id] ?? DEFAULT_WEIGHT
}

const CREDIT: Record<CheckStatus, number> = {
  good: 1,
  warning: 0.5,
  critical: 0,
}

export function creditFor(status: CheckStatus): number {
  return CREDIT[status]
}

/**
 * Errors are failed checks that matter a lot; low-weight failures are
 * demoted so advisory hints never crowd out real problems.
 */
export function issueTier(status: CheckStatus, weight: number): IssueTier {
  if (status === 'good') return 'pass'
  if (status === 'critical') return weight >= 5 ? 'error' : 'warning'
  return weight >= 3 ? 'warning' : 'notice'
}

export function tierOf(check: { id: string; status: CheckStatus }): IssueTier {
  return issueTier(check.status, checkWeight(check.id))
}

export const TIER_ORDER: Record<IssueTier, number> = {
  error: 0,
  warning: 1,
  notice: 2,
  pass: 3,
}

function weightedRate(
  entries: Array<{ weight: number; rate: number }>
): number | null {
  let total = 0
  let earned = 0
  for (const entry of entries) {
    if (entry.weight <= 0) continue
    total += entry.weight
    earned += entry.weight * entry.rate
  }
  return total === 0 ? null : earned / total
}

function toScore(rate: number | null, fallback = 100): number {
  if (rate == null) return fallback
  return Math.max(0, Math.min(100, Math.round(rate * 100)))
}

/** 0–100 weighted pass rate for one page's checks. */
export function pageScore(
  checks: Pick<CheckResult, 'id' | 'status'>[]
): number {
  return toScore(
    weightedRate(
      checks.map((c) => ({
        weight: checkWeight(c.id),
        rate: creditFor(c.status),
      }))
    )
  )
}

export interface ScoredCheck {
  id: string
  category: CheckCategory
  status: CheckStatus
  /** Share of applicable pages passing (site-level checks: 1, 0.5 or 0). */
  passRate: number
}

export function gradeFromScore(score: number): Grade {
  if (score >= 90) return 'A'
  if (score >= 80) return 'B'
  if (score >= 70) return 'C'
  if (score >= 60) return 'D'
  return 'F'
}

export const CATEGORY_ORDER: CheckCategory[] = [
  'technical',
  'domain',
  'meta',
  'content',
  'links',
  'performance',
  'structured-data',
  'images',
  'social',
  'ai-search',
  'accessibility',
  'security',
]

export function scoreSite(checks: ScoredCheck[]): {
  score: number
  categories: CategoryScore[]
} {
  const rated = checks.map((c) => ({
    ...c,
    weight: checkWeight(c.id),
  }))

  const categories: CategoryScore[] = CATEGORY_ORDER.map((category) => {
    const own = rated.filter((c) => c.category === category)
    const rate = weightedRate(
      own.map((c) => ({ weight: c.weight, rate: c.passRate }))
    )
    const tiers = own.map((c) => issueTier(c.status, c.weight))
    return {
      category,
      score: own.length === 0 || rate == null ? null : toScore(rate),
      errors: tiers.filter((t) => t === 'error').length,
      warnings: tiers.filter((t) => t === 'warning').length,
      notices: tiers.filter((t) => t === 'notice').length,
      passed: tiers.filter((t) => t === 'pass').length,
    }
  })

  const overall = weightedRate(
    rated.map((c) => ({ weight: c.weight, rate: c.passRate }))
  )

  return { score: toScore(overall, 0), categories }
}

/** Apply the lowest cap that applies; returns the cap used, if any. */
export function applyScoreCaps(
  score: number,
  caps: ScoreCap[]
): { score: number; cap?: ScoreCap } {
  const binding = caps
    .filter((c) => c.cap < score)
    .sort((a, b) => a.cap - b.cap)[0]
  if (!binding) return { score }
  return { score: binding.cap, cap: binding }
}
