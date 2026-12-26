/** Lifetime scan limit for free-tier users (3 scans total, any domain). */
export const FREE_SCAN_LIMIT = 3

export const HOBBY_MAX_PAGES = 50
export const PRO_MAX_PAGES = 500
export const PAGES_PER_TICK = 15
export const MAX_SITEMAP_CHILD_FILES = 5
export const MAX_SITEMAP_SEED_LOCS = 2000
/** Sitemap files named in robots.txt that are read; any beyond are skipped. */
export const MAX_DECLARED_SITEMAPS = 10
/** Sitemap discovery runs before the scan exists, so it gets a fixed time allowance. */
export const SITEMAP_DISCOVERY_BUDGET_MS = 30_000

export function maxPagesForPlan(plan: string | null | undefined): number {
  return plan === 'pro' ? PRO_MAX_PAGES : HOBBY_MAX_PAGES
}

export function canTickReport(
  report: { userId: string; status: string },
  userId: string
): boolean {
  return report.userId === userId && report.status === 'running'
}
