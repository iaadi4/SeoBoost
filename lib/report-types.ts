/**
 * Shared report types. Kept free of runtime imports so client components can
 * import them without pulling the crawler (cheerio, node:dns) into a bundle.
 */

import type { PageSpeedResult } from '@/lib/cwv'
import type { PageMetaSnapshot } from '@/lib/cross-page'

export type CheckStatus = 'good' | 'warning' | 'critical'

/**
 * How a finding is presented. Derived from status and check weight so a
 * failed advisory hint never sits beside a broken title as an "error".
 */
export type IssueTier = 'error' | 'warning' | 'notice' | 'pass'

export type CheckCategory =
  | 'meta' // Title, description, canonical, robots, URL, hreflang
  | 'content' // Headings, text volume, duplicate content
  | 'technical' // Status codes, redirects, doctype, charset, viewport
  | 'performance' // Core Web Vitals (field + lab) and HTML performance hints
  | 'social' // Open Graph, Twitter Cards
  | 'accessibility' // lang, landmarks, labels, skip links
  | 'security' // HTTPS, HSTS, security headers, mixed content
  | 'links' // Link graph: broken links, orphans, click depth, anchors
  | 'images' // Alt text, dimensions
  | 'structured-data' // JSON-LD validated against Google's required properties
  | 'ai-search' // Snippet / AI-crawler eligibility heuristics — not a GEO score
  | 'domain' // robots.txt, XML sitemap, host redirects

export type Level = 'low' | 'medium' | 'high'

export interface CheckResult {
  id: string
  label: string
  category: CheckCategory
  status: CheckStatus
  /** Short display value shown in the UI card */
  value: string
  /** One-line summary of the finding */
  message: string
  /** 2–3 sentence explanation of SEO/UX impact. Omitted on stored passes. */
  whyItMatters: string
  /** Actionable fix instructions. Omitted on stored passes. */
  howToFix: string
  /** Copy-paste code snippet */
  snippet?: string
  /** WCAG / Google spec reference URL */
  reference?: string
  /** WCAG success criterion, e.g. "1.1.1 Level A" */
  wcag?: string
  /** Rough effort estimate */
  effort?: Level
  /** Expected impact if fixed */
  impact?: Level
  /** Affected URLs for site-level / cross-page findings */
  evidence?: string[]
  /** Per-URL detail rows for site-level findings (link graph, sitemap). */
  affected?: AffectedPage[]
}

export interface PageLink {
  /** Normalised absolute target URL */
  to: string
  anchor: string
  nofollow?: boolean
}

export type Indexability =
  | 'indexable'
  | 'noindex'
  | 'canonicalised'
  | 'redirect'
  | 'client-error'
  | 'server-error'
  | 'fetch-error'
  | 'non-html'
  | 'blocked'

export const INDEXABILITY_ORDER: Indexability[] = [
  'indexable',
  'canonicalised',
  'noindex',
  'redirect',
  'client-error',
  'server-error',
  'fetch-error',
  'blocked',
  'non-html',
]

export interface HreflangEntry {
  lang: string
  href: string
}

/** What the crawler learned about one URL, independent of pass/fail checks. */
/** Structured data found on a page, with the validator's verdict. */
export interface PageSchemaFacts {
  types: string[]
  /** Google rich-result features whose required properties are all present. */
  eligible: string[]
  issues: {
    type: string
    severity: 'error' | 'warning'
    property?: string
    message: string
  }[]
}

/** Open Graph / Twitter values used to preview how a shared link looks. */
export interface PageSocialFacts {
  title?: string
  description?: string
  image?: string
  siteName?: string
}

export interface PageFacts {
  /** Final HTTP status; 0 when no response arrived. */
  status: number
  redirectHops: number
  /** Final URL when this URL redirected elsewhere. */
  redirectTo?: string
  /** First 3xx status in the chain, when redirected. */
  redirectStatus?: number
  responseMs: number
  htmlBytes: number
  isHtml: boolean
  indexability: Indexability
  noindex: boolean
  nofollow: boolean
  /** Resolved absolute canonical, '' when the page declares none. */
  canonical: string
  title: string
  description: string
  h1: string
  wordCount: number
  /** SimHash of the main text; '' when the page is too short to compare. */
  simhash: string
  lang: string
  hreflang: HreflangEntry[]
  inSitemap: boolean
  /** Unique internal link targets on this page. */
  internalLinks: number
  externalLinks: number
  images: number
  imagesMissingAlt: number
  schema?: PageSchemaFacts
  social?: PageSocialFacts
  /** Clicks from the homepage; null when no crawled path reaches the page. */
  depth: number | null
  /** Unique crawled pages linking here. */
  inlinks: number
}

/** One crawled URL as stored during a scan. */
export interface CrawledPage {
  /** Normalised URL this record describes. */
  url: string
  path: string
  checks: CheckResult[]
  facts: PageFacts
  /** Internal links found in the HTML (normalised targets). */
  links: PageLink[]
  /** Unique external http(s) link targets. */
  externalLinks: string[]
  meta: PageMetaSnapshot
}

/**
 * A page as it may arrive at report time: fully recorded by the crawler, or
 * an older / hand-built record carrying only checks and meta.
 */
export type RecordedPage = Omit<
  CrawledPage,
  'facts' | 'links' | 'externalLinks'
> & {
  facts?: PageFacts | Partial<PageFacts>
  links?: PageLink[]
  externalLinks?: string[]
  outboundLinks?: string[]
}

export interface PageAnalysis {
  url: string
  path: string
  /** 0–100 weighted pass rate for this page's checks */
  score: number
  issuesCount: number
  errors?: number
  warnings?: number
  notices?: number
  facts?: PageFacts
  /** Stored reports keep per-page checks in page rows; this is then empty. */
  checks: CheckResult[]
}

export interface AffectedPage {
  path: string
  url?: string
  status: CheckStatus
  value: string
  message: string
}

export interface AggregatedCheck {
  id: string
  label: string
  category: CheckCategory
  status: CheckStatus
  /** Representative value to display (worst-case page or domain value) */
  currentValue: string
  issueCount: number
  totalScanned: number
  issueText: string
  whyItMatters: string
  howToFix: string
  snippet?: string
  reference?: string
  wcag?: string
  effort?: Level
  impact?: Level
  /** Path of the worst-affected page */
  worstPage?: string
  /** Failing pages, capped. `issueCount` holds the true total. */
  pageBreakdown?: AffectedPage[]
  tier?: IssueTier
  /** Scoring weight, 0–10. */
  weight?: number
  /** Share of applicable pages passing, 0–1. */
  passRate?: number
  /** 'site' for domain-level and cross-page findings. */
  scope?: 'page' | 'site'
}

export type Grade = 'A' | 'B' | 'C' | 'D' | 'F'

export interface ScoreCap {
  cap: number
  reason: string
}

export interface ScanSummary {
  score: number
  grade: Grade
  criticalIssues: number
  warningIssues: number
  noticeIssues?: number
  passedChecks: number
  totalChecks: number
  /** Prioritised list of issues to fix first */
  topPriorities: AggregatedCheck[]
  /** Set when a site-blocking problem limits the score. */
  scoreCap?: ScoreCap
}

export interface CategoryScore {
  category: CheckCategory
  /** 0–100 weighted pass rate; null when the category has no scored checks. */
  score: number | null
  errors: number
  warnings: number
  notices: number
  passed: number
}

export type StopReason = 'complete' | 'cap'

export interface CrawlCoverage {
  crawled: number
  discovered: number
  cap: number
  stopReason: StopReason
  /** URLs robots.txt told the crawler not to fetch. */
  blockedByRobots?: number
  /** URLs found in XML sitemaps. */
  sitemapUrls?: number
}

export interface LinkIssue {
  /** Page containing the link */
  from: string
  /** Link target */
  to: string
  anchor: string
  /** HTTP status of the target; 0 when the request failed. */
  status?: number
  /** Where a redirecting target ends up. */
  finalUrl?: string
}

export interface LinkGraphSummary {
  /** Unique internal page-to-page links between crawled URLs. */
  internalLinks: number
  broken: LinkIssue[]
  brokenTotal: number
  redirected: LinkIssue[]
  redirectedTotal: number
  orphans: string[]
  orphansTotal: number
  /** Index = clicks from the homepage (last bucket is 8+); value = pages. */
  depthHistogram: number[]
  /** Crawled indexable pages with no link path from the homepage. */
  unreachable: number
  maxDepth: number
  topLinked: Array<{ url: string; inlinks: number }>
  external?: {
    checked: number
    total: number
    broken: LinkIssue[]
  }
}

export interface SitemapSummary {
  found: boolean
  /** Sitemap files that were read. */
  files: string[]
  /** Page URLs listed across those files. */
  urlCount: number
  /** True when the URL list was cut at the seed limit. */
  truncated: boolean
}

export type StatusBucket = '2xx' | '3xx' | '4xx' | '5xx' | 'failed'

export interface SEOReport {
  /** 3 = link graph, weighted scoring, per-page facts. Absent on older reports. */
  version?: number
  domain: string
  summary: ScanSummary
  pagesScanned: number
  pageAnalysis: PageAnalysis[]
  aggregatedChecks: AggregatedCheck[]
  checksByCategory: Record<CheckCategory, AggregatedCheck[]>
  scannedAt: string
  /** Total scan duration in ms */
  durationMs: number
  coverage?: CrawlCoverage
  categoryScores?: CategoryScore[]
  indexability?: Partial<Record<Indexability, number>>
  statusCodes?: Partial<Record<StatusBucket, number>>
  links?: LinkGraphSummary
  sitemap?: SitemapSummary
  /** PageSpeed Insights results, when an API key is configured. */
  cwv?: PageSpeedResult[]
  /** Origin the user typed, when it redirected to `domain`. */
  requestedOrigin?: string
}

export interface ScanOptions {
  /** Max URLs to crawl. Default: Hobby 50 */
  maxPages?: number
  /** Per-request timeout in ms. Default: 10 000 */
  fetchTimeoutMs?: number
  /** Strip tracking params from crawled URLs. Default: true */
  stripTrackingParams?: boolean
  /** Custom User-Agent string */
  userAgent?: string
  /**
   * Minimum ms between request starts (politeness delay). Default: 150
   */
  politenessDelayMs?: number
  /**
   * How many times to retry a failed fetch before giving up.
   * Uses exponential backoff: 500 ms, 1 000 ms, 2 000 ms… Default: 2
   */
  fetchRetries?: number
  /** Parallel page fetches. Default: 4 */
  concurrency?: number
  /** How many unique external links to status-check. Default: 0 (off) */
  externalLinkSample?: number
}

/** Failing pages kept per check in a stored report. */
export const AFFECTED_PAGE_CAP = 100

/**
 * Checks recorded only on the pages that fail them. A report with no entry
 * for one of these means every page passed it.
 */
export const IMPLICIT_PASS_CHECKS: ReadonlySet<string> = new Set([
  'fetch-error',
  'soft-404',
  'placeholder-links',
  'meta-refresh',
])
