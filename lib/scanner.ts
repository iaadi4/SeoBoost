import { HOBBY_MAX_PAGES, PAGES_PER_TICK } from '@/lib/crawl-limits'
import {
  evaluateCrossPageChecks,
  snapshotFromParsed,
} from '@/lib/cross-page'
import { cwvChecks, type PageSpeedResult } from '@/lib/cwv'
import { runDomainChecks } from '@/lib/domain-checks'
import {
  externalLinkCheck,
  type ExternalLinkReport,
} from '@/lib/external-links'
import {
  buildFetchChecks,
  detectSoft404,
  fetchPage,
  isHtmlResponse,
  type FetchPageResult,
} from '@/lib/fetch-page'
import {
  applyGraphToFacts,
  buildLinkGraph,
  linkGraphChecks,
  summariseGraph,
  type LinkGraph,
} from '@/lib/link-graph'
import { analysePage } from '@/lib/page-analysis'
import {
  AFFECTED_PAGE_CAP,
  IMPLICIT_PASS_CHECKS,
  type AffectedPage,
  type AggregatedCheck,
  type CheckCategory,
  type CheckResult,
  type CheckStatus,
  type CrawlCoverage,
  type CrawledPage,
  type Indexability,
  type LinkGraphSummary,
  type PageAnalysis,
  type PageFacts,
  type RecordedPage,
  type ScanOptions,
  type ScanSummary,
  type ScoreCap,
  type SEOReport,
  type StatusBucket,
} from '@/lib/report-types'
import {
  crawlDelayFor,
  deserialiseGroups,
  isRobotsAllowed,
  serialiseGroups,
  type SerialisedRobotsGroups,
} from '@/lib/robots'
import {
  applyScoreCaps,
  CATEGORY_ORDER,
  checkWeight,
  creditFor,
  gradeFromScore,
  issueTier,
  pageScore,
  scoreSite,
  TIER_ORDER,
  type ScoredCheck,
} from '@/lib/scoring'
import {
  canonicalTargetCheck,
  duplicateContentCheck,
  hreflangReciprocityCheck,
  sitemapChecks,
} from '@/lib/site-checks'
import { CANONICAL_ORIGIN } from '@/lib/site'
import { assertPublicUrl, unsafeUrlReason } from '@/lib/url-safety'

export {
  evaluateAiSnippetEligible,
  evaluateExtractableText,
  evaluateLlmsTxt,
  evaluateRobotsTxt,
} from '@/lib/ai-search'
export { runDomainChecks } from '@/lib/domain-checks'
export { analysePage, type AnalysePageResult } from '@/lib/page-analysis'
export type {
  AffectedPage,
  AggregatedCheck,
  CategoryScore,
  CheckCategory,
  CheckResult,
  CheckStatus,
  CrawlCoverage,
  CrawledPage,
  Grade,
  Indexability,
  IssueTier,
  LinkGraphSummary,
  LinkIssue,
  PageAnalysis,
  PageFacts,
  PageLink,
  ScanOptions,
  ScanSummary,
  SEOReport,
  SitemapSummary,
  StopReason,
} from '@/lib/report-types'

/** Thrown by scanDomain when the input URL is invalid or the scan cannot start. */
export class ScanError extends Error {
  constructor(
    message: string,
    /** Machine-readable reason code */
    public readonly code: 'INVALID_URL' | 'FETCH_FAILED' | 'UNKNOWN',
  ) {
    super(message)
    this.name = 'ScanError'
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTS
// ─────────────────────────────────────────────────────────────────────────────

export const CRAWLER_USER_AGENT = `SeoBoostBot/3.0 (+${CANONICAL_ORIGIN}/bot)`

const DEFAULTS: Required<ScanOptions> = {
  maxPages: HOBBY_MAX_PAGES,
  fetchTimeoutMs: 10_000,
  stripTrackingParams: true,
  userAgent: CRAWLER_USER_AGENT,
  politenessDelayMs: 150,
  fetchRetries: 2,
  concurrency: 4,
  externalLinkSample: 0,
}

const TRACKING_PARAMS = [
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'utm_id', 'fbclid', 'gclid', 'gad_source', '_ga', 'msclkid', 'ref',
  'mc_cid', 'mc_eid', 'igshid', 'twclid',
]

/**
 * URL patterns that indicate programmatic / non-canonical pages.
 * These are skipped during crawling.
 */
const PROGRAMMATIC_PATTERNS: RegExp[] = [
  // Static assets
  /\.(xml|json|txt|csv|css|js|mjs|ts|map|woff2?|ttf|eot|otf|ico|png|jpe?g|gif|svg|webp|avif|pdf|zip|gz|tar|br|mp4|webm|mp3|wav|docx?|xlsx?|pptx?)(\?.*)?$/i,
  // CMS / framework internals
  /^\/api\//i,
  /^\/wp-json\//i,
  /^\/wp-admin\//i,
  /^\/wp-content\//i,
  /^\/wp-includes\//i,
  /^\/_next\//i,
  /^\/__/i,
  /^\/cdn-cgi\//i,
  /^\/\.well-known\//i,
  // Feeds & archives
  /\/feed\/?(\?.*)?$/i,
  /\/rss\/?(\?.*)?$/i,
  /\/atom\/?(\?.*)?$/i,
  /\/\d{4}\/\d{2}\/\d{2}\//i,   // Date-based archives /2024/01/15/
  // Taxonomy & pagination (usually low SEO value; crawl separately if needed)
  /\/tag\//i,
  /\/tags\//i,
  /\/author\//i,
  /\/page\/\d+\/?$/i,
  // Search & filter URLs
  /[?&](s|q|search|query|filter|sort|order|min_price|max_price)=/i,
  // Checkout / account
  /^\/(checkout|cart|account|login|register|signup|sign-up|dashboard)\/?/i,
]

/**
 * Checks about how a page looks and ranks in search. They say nothing useful
 * about a page that is deliberately kept out of the index.
 */
const SEARCH_APPEARANCE_CHECKS = new Set([
  'title', 'title-length', 'description', 'description-length', 'canonical',
  'h1', 'word-count', 'heading-hierarchy', 'readability', 'url-structure',
  'hreflang', 'schema', 'breadcrumb-schema', 'video-schema', 'faq-schema',
  'aggregate-rating', 'og-tags', 'twitter-cards', 'ai-snippet-eligible',
  'ai-extractable-text', 'internal-links',
])

/** Paths that sites normally keep out of search on purpose. */
const UTILITY_PATH =
  /(^|[\/_-])(log-?in|sign-?in|sign-?up|sign-?out|log-?out|register|auth|account|profile|settings|cart|basket|checkout|order|thank-?you|thanks|confirm|verify|reset|forgot|password|unsubscribe|preferences|search|admin|dashboard|preview|draft|404|500)([-_/.?]|$)/i


// ─────────────────────────────────────────────────────────────────────────────
// UTILITIES
// ─────────────────────────────────────────────────────────────────────────────

function isProgrammatic(pathname: string, search: string): boolean {
  const full = pathname + search
  return PROGRAMMATIC_PATTERNS.some(p => p.test(full))
}

function normaliseUrl(raw: string, origin: string, opts: Required<ScanOptions>): string {
  try {
    const u = new URL(raw, origin)
    // Only follow links that belong to the same origin.
    const originUrl = new URL(origin)
    // Strip www. from both sides so links like https://www.example.com/page
    // are accepted when origin is https://example.com (and vice-versa).
    if (u.hostname.replace(/^www\./, '') !== originUrl.hostname.replace(/^www\./, '')) return raw
    // Canonicalise to the origin's hostname so that www.example.com/about and
    // example.com/about produce the same string and share a single visited-set
    // slot — preventing the same page from being fetched and analysed twice.
    u.hostname = originUrl.hostname
    u.protocol = originUrl.protocol
    u.port = originUrl.port

    u.hash = ''
    if (opts.stripTrackingParams) {
      TRACKING_PARAMS.forEach(p => u.searchParams.delete(p))
    }
    // Remove trailing slash except for origin root
    let href = u.href
    if (href !== origin + '/' && href !== origin && href.endsWith('/')) {
      href = href.slice(0, -1)
    }
    return href
  } catch {
    return raw
  }
}

function sameSite(a: string, b: string): boolean {
  try {
    return (
      new URL(a).hostname.replace(/^www\./, '') ===
      new URL(b).hostname.replace(/^www\./, '')
    )
  } catch {
    return false
  }
}

function pagePathFromUrl(urlStr: string): string {
  try {
    const url = new URL(urlStr)
    let path = url.pathname || '/'
    if (path !== '/' && path.endsWith('/')) path = path.slice(0, -1)
    return path + url.search
  } catch {
    return '/'
  }
}

function statusFromChecks(checks: CheckResult[]): number {
  const value = checks.find((c) => c.id === 'http-status')?.value
  const parsed = value ? Number(value) : NaN
  return Number.isFinite(parsed) ? parsed : 200
}

function emptyFacts(overrides: Partial<PageFacts> = {}): PageFacts {
  return {
    status: 0,
    redirectHops: 0,
    responseMs: 0,
    htmlBytes: 0,
    isHtml: false,
    indexability: 'non-html',
    noindex: false,
    nofollow: false,
    canonical: '',
    title: '',
    description: '',
    h1: '',
    wordCount: 0,
    simhash: '',
    lang: '',
    hreflang: [],
    inSitemap: false,
    internalLinks: 0,
    externalLinks: 0,
    images: 0,
    imagesMissingAlt: 0,
    depth: null,
    inlinks: 0,
    ...overrides,
  }
}

/**
 * Pages recorded before facts existed (or built by hand in tests) only carry
 * checks and meta. Derive enough facts for the report to stay meaningful.
 */
function withFacts(page: RecordedPage): CrawledPage {
  const links = page.links ?? []
  const externalLinks = page.externalLinks ?? []
  const known = page.facts
  if (known && 'indexability' in known && known.indexability) {
    return { ...page, links, externalLinks, facts: emptyFacts(known) }
  }
  const status = statusFromChecks(page.checks)
  const analysed = page.checks.some((c) => c.id === 'title')
  const noindex =
    known?.noindex ??
    page.checks.some((c) => c.id === 'meta-robots' && c.status === 'critical')
  let indexability: Indexability = 'indexable'
  if (page.checks.some((c) => c.id === 'fetch-error')) indexability = 'fetch-error'
  else if (status >= 500) indexability = 'server-error'
  else if (status >= 400) indexability = 'client-error'
  else if (!analysed) indexability = 'non-html'
  else if (noindex) indexability = 'noindex'
  return {
    ...page,
    links,
    externalLinks,
    facts: emptyFacts({
      canonical: page.meta?.canonical ?? '',
      title: page.meta?.title ?? '',
      description: page.meta?.description ?? '',
      h1: page.meta?.h1 ?? '',
      ...known,
      status,
      isHtml: analysed,
      indexability,
      noindex,
    }),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SCORE (per page)
// ─────────────────────────────────────────────────────────────────────────────

/** 0–100 weighted pass rate for one page. See `lib/scoring.ts`. */
export function calculatePageScore(checks: CheckResult[]): number {
  return pageScore(checks)
}

// ─────────────────────────────────────────────────────────────────────────────
// CRAWL SESSION
// ─────────────────────────────────────────────────────────────────────────────

export interface SessionSitemap {
  found: boolean
  files: string[]
  /** Normalised page URLs listed in the sitemap(s). */
  urls: string[]
  truncated: boolean
  lastmods: string[]
}

export interface CrawlSession {
  origin: string
  /** Origin the user typed, when it redirected to `origin`. */
  requestedOrigin?: string
  opts: Required<ScanOptions>
  queue: string[]
  queued: string[]
  visited: string[]
  discovered: string[]
  /** Crawled pages held in memory. A job runner may move these to storage. */
  rawPages: RecordedPage[]
  /** Pages crawled so far, including any already moved out of `rawPages`. */
  pageCount?: number
  domainChecks: CheckResult[]
  /** @deprecated `*` Disallow prefixes; kept for sessions without `robots`. */
  robotsDisallowed: string[]
  robots?: SerialisedRobotsGroups
  /** URLs robots.txt told this crawler not to fetch. */
  blocked?: string[]
  sitemap?: SessionSitemap
  /** Normalised URLs first seen with a trailing slash (fetched that way). */
  slashed?: string[]
  /** Why/how text for checks that pass, so stored pages can drop it. */
  passDocs?: Record<string, [string, string]>
  /** Set when the host answered 429/503; the crawl slows to one request at a time. */
  throttled?: boolean
  /** How many times each URL has been put back after a 429/503. */
  throttleRetries?: Record<string, number>
  lastFetchAt: number
  startedAt: number
}

export function crawledCount(session: CrawlSession): number {
  return Math.max(session.pageCount ?? 0, session.rawPages.length)
}

function rememberDiscovered(session: CrawlSession, href: string) {
  if (!session.discovered.includes(href)) session.discovered.push(href)
}

function enqueue(session: CrawlSession, href: string) {
  // Longer URLs are almost always generated traps, and cannot be indexed.
  if (href.length > 2000) return
  rememberDiscovered(session, href)
  if (session.visited.includes(href)) return
  if (session.queued.includes(href)) return
  session.queue.push(href)
  session.queued.push(href)
}

function noteTrailingSlash(session: CrawlSession, raw: string, normalised: string) {
  try {
    const u = new URL(raw, session.origin)
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      const list = (session.slashed ??= [])
      if (!list.includes(normalised)) list.push(normalised)
    }
  } catch {
    /* ignore malformed hrefs */
  }
}

/** The URL actually requested for a normalised queue entry. */
function fetchUrlFor(session: CrawlSession, normalised: string): string {
  if (!session.slashed?.includes(normalised)) return normalised
  try {
    const u = new URL(normalised)
    if (!u.pathname.endsWith('/')) u.pathname += '/'
    return u.href
  } catch {
    return normalised
  }
}

export async function startCrawl(
  domainInput: string,
  options: ScanOptions = {}
): Promise<CrawlSession> {
  const opts: Required<ScanOptions> = { ...DEFAULTS, ...options }
  let domainUrl: URL
  try {
    const rawUrl = /^https?:\/\//i.test(domainInput) ? domainInput : `https://${domainInput}`
    domainUrl = new URL(rawUrl)
  } catch {
    throw new ScanError(
      `Invalid domain or URL: "${domainInput}". Provide a hostname (example.com) or full URL (https://example.com).`,
      'INVALID_URL',
    )
  }

  if (unsafeUrlReason(domainUrl.origin + '/')) {
    throw new ScanError(
      `"${domainUrl.hostname}" is not a public website address. Private, local, and internal hosts cannot be scanned.`,
      'INVALID_URL',
    )
  }
  try {
    await assertPublicUrl(domainUrl.origin + '/')
  } catch {
    throw new ScanError(
      `"${domainUrl.hostname}" resolves to a private or internal address and cannot be scanned.`,
      'INVALID_URL',
    )
  }

  // Scan the site where it actually lives: if the typed origin redirects
  // (http → https, apex → www, old domain → new), follow it once up front
  // instead of recording a redirect on every single page.
  let origin = domainUrl.origin
  let requestedOrigin: string | undefined
  const probe = await fetchPage(`${origin}/`, { ...opts, fetchRetries: 1 })
  if (!probe.error && probe.redirectHops > 0 && probe.status < 400) {
    try {
      const landed = new URL(probe.finalUrl).origin
      if (landed !== origin && !unsafeUrlReason(landed + '/')) {
        requestedOrigin = origin
        origin = landed
      }
    } catch {
      /* keep the typed origin */
    }
  }

  const domain = await runDomainChecks(origin, opts)

  const session: CrawlSession = {
    origin,
    requestedOrigin,
    opts,
    queue: [],
    queued: [],
    visited: [],
    discovered: [],
    rawPages: [],
    pageCount: 0,
    domainChecks: domain.checks,
    robotsDisallowed: domain.robotsDisallowed,
    robots: domain.robots ? serialiseGroups(domain.robots.groups) : {},
    blocked: [],
    sitemap: {
      found: domain.sitemap.found,
      files: domain.sitemap.files,
      urls: [],
      truncated: domain.sitemap.truncated,
      lastmods: domain.sitemap.lastmods,
    },
    slashed: [],
    passDocs: {},
    lastFetchAt: 0,
    startedAt: Date.now(),
  }

  // A site that sets a Crawl-delay is asking to be crawled gently: fetch one
  // page at a time, about a second apart, from the first request.
  if (domain.robots && (crawlDelayFor(domain.robots, opts.userAgent) ?? 0) > 0) {
    session.throttled = true
  }

  enqueue(session, normaliseUrl(origin + '/', origin, opts))
  const sitemapUrls = new Set<string>()
  for (const loc of domain.sitemap.locs) {
    const normalised = normaliseUrl(loc, origin, opts)
    sitemapUrls.add(normalised)
    noteTrailingSlash(session, loc, normalised)
    enqueue(session, normalised)
  }
  session.sitemap!.urls = [...sitemapUrls]
  return session
}

export function crawlIsDone(session: CrawlSession): boolean {
  return session.queue.length === 0 || crawledCount(session) >= session.opts.maxPages
}

export function coverageFromSession(session: CrawlSession): CrawlCoverage {
  const crawled = crawledCount(session)
  const discovered = session.discovered.length
  const cap = session.opts.maxPages
  const hitCap = crawled >= cap && session.queue.length > 0
  return {
    crawled,
    discovered,
    cap,
    stopReason: hitCap ? 'cap' : 'complete',
    blockedByRobots: session.blocked?.length ?? 0,
    sitemapUrls: session.sitemap?.urls.length ?? 0,
  }
}

function stubPage(
  url: string,
  checks: CheckResult[],
  facts: Partial<PageFacts>
): CrawledPage {
  const path = pagePathFromUrl(url)
  return {
    url,
    path,
    checks,
    links: [],
    externalLinks: [],
    facts: emptyFacts(facts),
    meta: snapshotFromParsed({
      url,
      path,
      title: '',
      description: '',
      canonical: '',
      h1: '',
    }),
  }
}

function canonicalDiffers(pageUrl: string, canonical: string): boolean {
  if (!canonical) return false
  const clean = (u: string) =>
    u
      .replace(/#.*$/, '')
      .replace(/\/+$/, '')
      .replace(/^http:\/\//, 'https://')
      .replace(/^https?:\/\/www\./, 'https://')
  return clean(pageUrl) !== clean(canonical)
}

/**
 * noindex is only a problem when it lands on a page that was meant to rank.
 * The sitemap and the URL say which case this is.
 */
function noindexVerdict(
  session: CrawlSession,
  url: string,
  found: CheckResult,
  sitemapUrls: Set<string>
): CheckResult {
  const path = pagePathFromUrl(url)
  const isHome = path === '/'
  const intentional = (why: string): CheckResult => ({
    ...found,
    status: 'good',
    value: 'noindex (intentional)',
    message: `Kept out of search by noindex; ${why}`,
    whyItMatters:
      'noindex removes a page from search results. That is the right setting for login, account, cart and thank-you pages.',
    howToFix: 'No action needed unless this page should appear in search.',
    snippet: undefined,
  })

  if (isHome) {
    return { ...found, message: 'The homepage is noindex — it cannot appear in search results' }
  }
  if (sitemapUrls.has(url)) {
    return {
      ...found,
      message: 'Page is noindex but listed in the sitemap — the two signals contradict each other',
      howToFix:
        'If the page should rank, remove the noindex directive. If it should not, take it out of the sitemap.',
    }
  }
  if (UTILITY_PATH.test(path)) return intentional('the URL is a utility page')
  if (session.sitemap?.found && sitemapUrls.size > 0) {
    return intentional('it is not in the sitemap, so this looks deliberate')
  }
  return {
    ...found,
    status: 'warning',
    message: 'Page is noindex — confirm this is intentional',
    whyItMatters:
      'noindex removes the page from search results. With no sitemap to compare against, this audit cannot tell whether that was the intent.',
  }
}

function analysedPage(
  session: CrawlSession,
  url: string,
  fetched: FetchPageResult,
  sitemapUrls: Set<string>
): { page: CrawledPage; follow: boolean } {
  const { origin, opts } = session
  // `url` is the record key, with any trailing slash removed. Relative links
  // resolve against the address the server actually answered on.
  const analysed = analysePage(
    url,
    fetched.html,
    fetched.headers,
    new URL(origin),
    fetched.finalUrl || url
  )
  const checks: CheckResult[] = [...buildFetchChecks(fetched), ...analysed.checks]
  const soft404 = detectSoft404(fetched.html, fetched.status)

  const links = new Map<string, (typeof analysed.links)[number]>()
  for (const link of analysed.links) {
    const to = normaliseUrl(link.to, origin, opts)
    if (to === url || links.has(to)) continue
    links.set(to, { ...link, to })
  }

  const u = new URL(url)
  const groups = deserialiseGroups(session.robots)
  const blockedForGoogle = !isRobotsAllowed(groups, 'googlebot', u.pathname + u.search)

  let indexability: Indexability = 'indexable'
  if (blockedForGoogle) indexability = 'blocked'
  else if (analysed.facts.noindex) indexability = 'noindex'
  else if (canonicalDiffers(url, analysed.facts.canonical)) indexability = 'canonicalised'

  if (analysed.facts.noindex) {
    const kept = checks.filter((c) => !SEARCH_APPEARANCE_CHECKS.has(c.id))
    checks.length = 0
    checks.push(...kept.map((c) => (c.id === 'meta-robots' ? noindexVerdict(session, url, c, sitemapUrls) : c)))
  }

  const page: CrawledPage = {
    url,
    path: pagePathFromUrl(url),
    checks,
    links: [...links.values()],
    externalLinks: analysed.externalLinks,
    meta: { ...analysed.meta, url, path: pagePathFromUrl(url) },
    facts: emptyFacts({
      ...analysed.facts,
      status: fetched.status,
      redirectHops: fetched.redirectHops,
      responseMs: fetched.responseMs ?? 0,
      htmlBytes: fetched.html.length,
      isHtml: true,
      indexability,
      inSitemap: sitemapUrls.has(url),
      internalLinks: links.size,
      externalLinks: analysed.externalLinks.length,
    }),
  }
  return { page, follow: !soft404 }
}

/** Turn one fetch into page records. Returns the pages to store, in order. */
function pagesFromFetch(
  session: CrawlSession,
  target: string,
  fetched: FetchPageResult,
  sitemapUrls: Set<string>,
  visited: Set<string>,
  roomFor: number
): { pages: CrawledPage[]; follow: CrawledPage | null; requeue?: string } {
  const { origin, opts } = session
  const fetchChecks = buildFetchChecks(fetched)
  const inSitemap = sitemapUrls.has(target)
  const base: Partial<PageFacts> = {
    status: fetched.status,
    redirectHops: fetched.redirectHops,
    responseMs: fetched.responseMs ?? 0,
    inSitemap,
  }

  if (fetched.error) {
    return {
      pages: [stubPage(target, fetchChecks, { ...base, indexability: 'fetch-error' })],
      follow: null,
    }
  }

  const finalUrl = fetched.finalUrl || target
  const onSite = sameSite(finalUrl, origin)
  const finalNorm = onSite ? normaliseUrl(finalUrl, origin, opts) : finalUrl
  const redirected = fetched.redirectHops > 0 && finalNorm !== target

  if (redirected) {
    const stub = stubPage(
      target,
      fetchChecks.filter((c) => c.id === 'redirect-chain'),
      {
        ...base,
        status: fetched.redirectStatuses[0] ?? 301,
        indexability: 'redirect',
        redirectTo: finalNorm,
        redirectStatus: fetched.redirectStatuses[0],
      }
    )
    if (!onSite || visited.has(finalNorm)) return { pages: [stub], follow: null }
    if (roomFor < 2) return { pages: [stub], follow: null, requeue: finalNorm }

    // The destination is a page in its own right: analyse it as if it had
    // been requested directly, without the redirect that led here. The caller
    // marks it visited when it stores the record, which is what carries the
    // fact over to the next tick.
    const direct: FetchPageResult = {
      ...fetched,
      requestedUrl: finalUrl,
      redirectHops: 0,
      redirectChain: [finalUrl],
      redirectStatuses: [],
    }
    const rest = pagesFromFetch(session, finalNorm, direct, sitemapUrls, visited, roomFor - 1)
    return { pages: [stub, ...rest.pages], follow: rest.follow }
  }

  if (fetched.status >= 400 || fetched.status < 200) {
    return {
      pages: [
        stubPage(target, fetchChecks, {
          ...base,
          indexability: fetched.status >= 500 ? 'server-error' : 'client-error',
        }),
      ],
      follow: null,
    }
  }

  if (
    fetched.status >= 300 ||
    !isHtmlResponse(fetched.headers['content-type'], fetched.html)
  ) {
    return {
      pages: [
        stubPage(target, fetchChecks, {
          ...base,
          indexability: fetched.status >= 300 ? 'redirect' : 'non-html',
        }),
      ],
      follow: null,
    }
  }

  try {
    const { page, follow } = analysedPage(session, target, fetched, sitemapUrls)
    return { pages: [page], follow: follow ? page : null }
  } catch (error) {
    // One document the analyser cannot handle must not cost the whole scan.
    return {
      pages: [
        stubPage(target, [...fetchChecks, analysisFailedCheck(error)], {
          ...base,
          indexability: 'non-html',
        }),
      ],
      follow: null,
    }
  }
}

function analysisFailedCheck(error: unknown): CheckResult {
  const reason = error instanceof Error ? error.message : 'unknown error'
  return {
    id: 'fetch-error',
    label: 'Fetch error',
    category: 'technical',
    status: 'warning',
    value: 'Could not be analysed',
    message: `The page was fetched but its HTML could not be analysed (${reason})`,
    whyItMatters:
      'This page is missing from the audit: none of the on-page checks ran on it. Markup that defeats this parser can also trip up other crawlers.',
    howToFix:
      'Check the page for malformed or extremely deeply nested markup or structured data, then scan again.',
    effort: 'medium',
    impact: 'medium',
  }
}

function rememberPassDocs(session: CrawlSession, page: RecordedPage) {
  const docs = (session.passDocs ??= {})
  for (const c of page.checks) {
    if (c.status === 'good' && !docs[c.id] && c.whyItMatters) {
      docs[c.id] = [c.whyItMatters, c.howToFix]
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** A URL answered with 429/503 goes back on the queue this many times. */
const MAX_THROTTLE_RETRIES = 2

function isThrottleResponse(result: FetchPageResult): boolean {
  return !result.error && (result.status === 429 || result.status === 503)
}

/** Count one more attempt for `url`; false once it has used its retries. */
function mayRetryThrottled(session: CrawlSession, url: string): boolean {
  const retries = (session.throttleRetries ??= {})
  const used = retries[url] ?? 0
  if (used >= MAX_THROTTLE_RETRIES) return false
  retries[url] = used + 1
  return true
}

/**
 * Crawl up to `pageBudget` more pages, or until `timeBudgetMs` has elapsed.
 * Fetches run in small concurrent batches; results are applied in queue
 * order so the crawl stays deterministic.
 */
export async function crawlTick(
  session: CrawlSession,
  pageBudget = PAGES_PER_TICK,
  timeBudgetMs = Number.POSITIVE_INFINITY
): Promise<CrawlSession> {
  const { opts, origin } = session
  const startedAt = Date.now()
  const groups = deserialiseGroups(session.robots)
  const hasRobots = session.robots != null
  const visited = new Set(session.visited)
  const sitemapUrls = new Set(session.sitemap?.urls ?? [])
  const blocked = (session.blocked ??= [])
  let added = 0

  const markVisited = (url: string) => {
    if (visited.has(url)) return
    visited.add(url)
    session.visited.push(url)
  }

  const forget = (url: string) => {
    visited.delete(url)
    session.visited = session.visited.filter((u) => u !== url)
  }

  const allowedByRobots = (u: URL) => {
    if (hasRobots) return isRobotsAllowed(groups, opts.userAgent, u.pathname + u.search)
    return !session.robotsDisallowed.some((prefix) => u.pathname.startsWith(prefix))
  }

  while (
    session.queue.length > 0 &&
    crawledCount(session) < opts.maxPages &&
    added < pageBudget &&
    Date.now() - startedAt < timeBudgetMs
  ) {
    const room = Math.min(opts.maxPages - crawledCount(session), pageBudget - added)
    const width = session.throttled ? 1 : Math.max(1, Math.min(opts.concurrency, room))

    const batch: string[] = []
    while (batch.length < width && session.queue.length > 0) {
      const target = normaliseUrl(session.queue.shift()!, origin, opts)
      rememberDiscovered(session, target)
      if (visited.has(target)) continue
      markVisited(target)
      try {
        const u = new URL(target)
        if (isProgrammatic(u.pathname, u.search)) continue
        if (!allowedByRobots(u)) {
          if (!blocked.includes(target)) blocked.push(target)
          continue
        }
      } catch {
        continue
      }
      batch.push(target)
    }
    if (batch.length === 0) continue

    const gap = session.throttled ? Math.max(opts.politenessDelayMs, 1000) : opts.politenessDelayMs
    const sinceLast = Date.now() - session.lastFetchAt
    if (session.lastFetchAt > 0 && sinceLast < gap) await delay(gap - sinceLast)

    const results = await Promise.all(
      batch.map(async (target, index) => {
        if (index > 0 && gap > 0) await delay(gap * index)
        return fetchPage(fetchUrlFor(session, target), opts)
      })
    )
    session.lastFetchAt = Date.now()

    if (results.some(isThrottleResponse)) {
      session.throttled = true
    }

    for (let i = 0; i < batch.length; i++) {
      const roomFor = opts.maxPages - crawledCount(session)
      if (roomFor <= 0) {
        // Fetched past the cap in this batch: hand the URL back to the queue.
        forget(batch[i])
        session.queue.unshift(batch[i])
        continue
      }

      // The site is rate-limiting the crawler, which says nothing about the
      // page. Try it again later, at the slower pace, before recording it.
      if (isThrottleResponse(results[i]) && mayRetryThrottled(session, batch[i])) {
        forget(batch[i])
        session.queue.push(batch[i])
        continue
      }

      const outcome = pagesFromFetch(session, batch[i], results[i], sitemapUrls, visited, roomFor)
      for (const page of outcome.pages) {
        markVisited(page.url)
        rememberDiscovered(session, page.url)
        rememberPassDocs(session, page)
        session.rawPages.push(page)
        session.pageCount = (session.pageCount ?? 0) + 1
        added++
      }
      if (outcome.requeue) session.queue.unshift(outcome.requeue)

      if (outcome.follow) {
        for (const link of outcome.follow.links) {
          if (!sameSite(link.to, origin)) continue
          enqueue(session, link.to)
        }
      }
    }
  }

  return session
}

// ─────────────────────────────────────────────────────────────────────────────
// REPORT
// ─────────────────────────────────────────────────────────────────────────────

export interface ReportExtras {
  /** PageSpeed Insights results (homepage first). */
  cwv?: PageSpeedResult[]
  external?: ExternalLinkReport | null
}

interface AggEntry {
  label: string
  category: CheckCategory
  whyItMatters: string
  howToFix: string
  snippet?: string
  reference?: string
  wcag?: string
  effort?: 'low' | 'medium' | 'high'
  impact?: 'low' | 'medium' | 'high'
  good: number
  warning: number
  critical: number
  credit: number
  applicable: number
  pages: AffectedPage[]
  worst?: AffectedPage
  worstDocs?: CheckResult
}

function statusBucket(facts: PageFacts): StatusBucket {
  if (facts.indexability === 'fetch-error' || facts.status === 0) return 'failed'
  if (facts.indexability === 'redirect') return '3xx'
  if (facts.status >= 500) return '5xx'
  if (facts.status >= 400) return '4xx'
  if (facts.status >= 300) return '3xx'
  return '2xx'
}

/** Every URL a site-level finding names, one row each. */
function affectedRows(c: CheckResult): AffectedPage[] {
  return (
    c.affected ??
    (c.evidence ?? []).map((url) => ({
      path: pagePathFromUrl(url),
      url,
      status: c.status,
      // The check's own summary is shown once, above the list.
      value: '',
      message: '',
    }))
  )
}

function siteLevelAggregate(c: CheckResult, pagesScanned: number): AggregatedCheck {
  const weight = checkWeight(c.id)
  const affected = affectedRows(c)
  const issueCount = c.status === 'good' ? 0 : Math.max(1, affected.length)
  return {
    id: c.id,
    label: c.label,
    category: c.category,
    status: c.status,
    currentValue: c.value,
    issueCount,
    totalScanned: affected.length > 0 ? pagesScanned : 1,
    issueText: c.message,
    whyItMatters: c.whyItMatters,
    howToFix: c.howToFix,
    snippet: c.snippet,
    reference: c.reference,
    wcag: c.wcag,
    effort: c.effort,
    impact: c.impact,
    worstPage: affected[0]?.path,
    pageBreakdown: affected.length > 0 ? affected.slice(0, AFFECTED_PAGE_CAP) : undefined,
    tier: issueTier(c.status, weight),
    weight,
    passRate: creditFor(c.status),
    scope: 'site',
  }
}

function scoreCapsFor(
  pages: CrawledPage[],
  homeUrl: string,
  domainChecks: CheckResult[]
): ScoreCap[] {
  const caps: ScoreCap[] = []
  const home = pages.find((p) => p.url === homeUrl)
  const homeFinal =
    home?.facts.indexability === 'redirect' && home.facts.redirectTo
      ? pages.find((p) => p.url === home.facts.redirectTo) ?? home
      : home

  if (pages.length > 0 && homeFinal) {
    const kind = homeFinal.facts.indexability
    if (kind === 'fetch-error' || kind === 'server-error' || kind === 'client-error') {
      caps.push({ cap: 30, reason: 'The homepage did not return a working page.' })
    } else if (kind === 'noindex') {
      caps.push({ cap: 40, reason: 'The homepage is set to noindex, so it cannot appear in search.' })
    } else if (kind === 'blocked') {
      caps.push({ cap: 40, reason: 'robots.txt blocks Googlebot from the homepage.' })
    }
  }
  if (domainChecks.some((c) => c.id === 'robots-txt' && c.status === 'critical')) {
    caps.push({ cap: 40, reason: 'robots.txt blocks all crawling of this site.' })
  }
  if (domainChecks.some((c) => c.id === 'ssl' && c.status === 'critical')) {
    caps.push({ cap: 60, reason: 'The site is not served over HTTPS.' })
  }
  if (pages.length > 0) {
    const analysed = pages.filter((p) => p.facts.isHtml)
    const indexable = analysed.filter((p) => p.facts.indexability === 'indexable')
    if (analysed.length >= 3 && indexable.length === 0) {
      caps.push({ cap: 40, reason: 'None of the crawled pages can be indexed.' })
    }
  }
  return caps
}

interface CrawlWideContext {
  homeUrl: string
  /** False when the crawl stopped at the plan cap with URLs still queued. */
  crawlComplete: boolean
  sitemap: {
    found: boolean
    urls: Set<string>
    truncated: boolean
    lastmods: string[]
  }
}

/**
 * The link graph, and every finding that needs the whole crawl rather than
 * one page. Writes depth and inlink counts onto each page's facts.
 */
function crawlWideFindings(
  pages: CrawledPage[],
  ctx: CrawlWideContext
): { graph: LinkGraph; checks: CheckResult[] } {
  const { crawlComplete } = ctx
  const sitemapUrls = ctx.sitemap.urls

  // ── Link graph ─────────────────────────────────────────────────────────────
  const graph = buildLinkGraph(pages, ctx.homeUrl)
  applyGraphToFacts(pages, graph)

  // ── Site-level findings ────────────────────────────────────────────────────
  const htmlPages = pages.filter((p) => p.facts.isHtml)
  const indexablePages = htmlPages.filter((p) => p.facts.indexability === 'indexable')

  const siteChecks: CheckResult[] = [
    ...evaluateCrossPageChecks(
      indexablePages.map(
        (p) =>
          p.meta ??
          snapshotFromParsed({
            url: p.url,
            path: p.path,
            title: '',
            description: '',
            canonical: '',
            h1: '',
          })
      )
    ),
    ...linkGraphChecks(graph, {
      crawlComplete,
      sitemapSeeded: sitemapUrls.size > 0,
      pagesCrawled: htmlPages.length,
    }),
    ...sitemapChecks(pages, { ...ctx.sitemap, crawlComplete }),
  ]
  for (const extra of [
    duplicateContentCheck(pages),
    hreflangReciprocityCheck(pages),
    canonicalTargetCheck(pages),
  ]) {
    if (extra) siteChecks.push(extra)
  }
  return { graph, checks: siteChecks }
}

export interface UncappedSiteFindings {
  /** Every affected row of each site-level check, by check id. */
  affected: Map<string, AffectedPage[]>
  links: Pick<LinkGraphSummary, 'broken' | 'redirected' | 'orphans'>
}

/**
 * Site-level findings rebuilt from a finished scan's stored pages, without
 * the limits the stored report keeps each list to. This is what lets an
 * export be the full list.
 *
 * The XML sitemap itself is not stored, so sitemap findings are rebuilt from
 * the crawled pages that were listed in it.
 */
export function uncappedSiteFindings(
  report: SEOReport,
  stored: RecordedPage[]
): UncappedSiteFindings {
  const pages = stored.map(withFacts)
  const sitemapUrls = new Set(
    pages.filter((p) => p.facts.inSitemap).map((p) => p.url)
  )
  const { graph, checks } = crawlWideFindings(pages, {
    homeUrl: `${report.domain}/`,
    crawlComplete: (report.coverage?.stopReason ?? 'complete') === 'complete',
    sitemap: {
      found: sitemapUrls.size > 0,
      urls: sitemapUrls,
      truncated: false,
      lastmods: [],
    },
  })
  const external = report.links?.external
    ? externalLinkCheck(report.links.external)
    : null
  if (external) checks.push(external)

  const affected = new Map<string, AffectedPage[]>()
  for (const check of checks) {
    const rows = affectedRows(check)
    if (rows.length > 0) affected.set(check.id, rows)
  }
  return {
    affected,
    links: {
      broken: graph.broken,
      redirected: graph.redirected,
      orphans: graph.orphans,
    },
  }
}

export function finalizeReport(
  session: CrawlSession,
  extras: ReportExtras = {}
): SEOReport {
  const { domainChecks } = session
  const pages = session.rawPages.map(withFacts)
  const pagesScanned = pages.length
  const coverage = coverageFromSession(session)
  const crawlComplete = coverage.stopReason === 'complete'
  const homeUrl = normaliseUrl(session.origin + '/', session.origin, session.opts)

  const { graph, checks: siteChecks } = crawlWideFindings(pages, {
    homeUrl,
    crawlComplete,
    sitemap: {
      found: session.sitemap?.found ?? false,
      urls: new Set(session.sitemap?.urls ?? []),
      truncated: session.sitemap?.truncated ?? false,
      lastmods: session.sitemap?.lastmods ?? [],
    },
  })
  const links = summariseGraph(pages, graph)

  const external = externalLinkCheck(extras.external ?? null)
  if (external) siteChecks.push(external)
  for (const result of extras.cwv ?? []) {
    // Only the first measured page (the homepage) feeds the score.
    if (result === extras.cwv?.[0]) siteChecks.push(...cwvChecks(result))
  }
  if (extras.external) {
    links.external = {
      checked: extras.external.checked,
      total: extras.external.total,
      broken: extras.external.broken,
    }
  }

  // ── Aggregate page-level checks ────────────────────────────────────────────
  const aggMap = new Map<string, AggEntry>()
  for (const page of pages) {
    for (const c of page.checks) {
      let entry = aggMap.get(c.id)
      if (!entry) {
        entry = {
          label: c.label,
          category: c.category,
          whyItMatters: c.whyItMatters,
          howToFix: c.howToFix,
          snippet: c.snippet,
          reference: c.reference,
          wcag: c.wcag,
          effort: c.effort,
          impact: c.impact,
          good: 0,
          warning: 0,
          critical: 0,
          credit: 0,
          applicable: 0,
          pages: [],
        }
        aggMap.set(c.id, entry)
      }
      entry[c.status]++
      entry.credit += creditFor(c.status)
      entry.applicable++
      if (c.status === 'good') continue

      const row: AffectedPage = {
        path: page.path,
        url: page.url,
        status: c.status,
        value: c.value,
        message: c.message,
      }
      entry.pages.push(row)
      const isWorse =
        !entry.worst || (c.status === 'critical' && entry.worst.status !== 'critical')
      if (isWorse) {
        entry.worst = row
        entry.worstDocs = c
      }
    }
  }

  const aggregatedChecks: AggregatedCheck[] = []
  for (const [id, data] of aggMap.entries()) {
    const totalIssues = data.warning + data.critical
    const status: CheckStatus =
      data.critical > 0 ? 'critical' : data.warning > 0 ? 'warning' : 'good'
    const applicable = IMPLICIT_PASS_CHECKS.has(id) ? pagesScanned : data.applicable
    const credit = IMPLICIT_PASS_CHECKS.has(id)
      ? data.credit + (pagesScanned - data.applicable)
      : data.credit
    const passRate = applicable > 0 ? credit / applicable : 1
    const weight = checkWeight(id)

    // Show the fix for the worst page, not whichever page was crawled first.
    const docs = data.worstDocs
    const passDoc = session.passDocs?.[id]
    const whyItMatters =
      docs?.whyItMatters || data.whyItMatters || passDoc?.[0] || ''
    const howToFix = docs?.howToFix || data.howToFix || passDoc?.[1] || ''

    data.pages.sort(
      (a, b) =>
        (a.status === 'critical' ? 0 : 1) - (b.status === 'critical' ? 0 : 1)
    )

    aggregatedChecks.push({
      id,
      label: docs?.label ?? data.label,
      category: data.category,
      status,
      currentValue:
        totalIssues > 0 ? data.worst?.value ?? `${totalIssues} issue(s)` : 'Passed',
      issueCount: totalIssues,
      totalScanned: applicable,
      issueText:
        totalIssues > 0
          ? `${totalIssues} / ${applicable} pages: ${data.worst?.message ?? ''}`
          : `All ${applicable} page${applicable === 1 ? '' : 's'} pass`,
      whyItMatters,
      howToFix,
      snippet: docs?.snippet ?? data.snippet,
      reference: docs?.reference ?? data.reference,
      wcag: docs?.wcag ?? data.wcag,
      effort: docs?.effort ?? data.effort,
      impact: docs?.impact ?? data.impact,
      worstPage: data.worst?.path,
      pageBreakdown: data.pages.slice(0, AFFECTED_PAGE_CAP),
      tier: issueTier(status, weight),
      weight,
      passRate,
      scope: 'page',
    })
  }

  for (const c of [...domainChecks, ...siteChecks]) {
    // A site-level finding replaces any page-level aggregate with the same id.
    const existing = aggregatedChecks.findIndex((a) => a.id === c.id)
    const aggregate = siteLevelAggregate(c, pagesScanned)
    if (existing >= 0) aggregatedChecks[existing] = aggregate
    else aggregatedChecks.push(aggregate)
  }

  // Worst first: tier, then how much score the check is costing.
  const lostScore = (c: AggregatedCheck) => (c.weight ?? 0) * (1 - (c.passRate ?? 1))
  aggregatedChecks.sort((a, b) => {
    const byTier = TIER_ORDER[a.tier ?? 'pass'] - TIER_ORDER[b.tier ?? 'pass']
    if (byTier !== 0) return byTier
    return lostScore(b) - lostScore(a) || (b.weight ?? 0) - (a.weight ?? 0) || a.label.localeCompare(b.label)
  })

  const checksByCategory = Object.fromEntries(
    CATEGORY_ORDER.map((cat) => [cat, aggregatedChecks.filter((c) => c.category === cat)])
  ) as Record<CheckCategory, AggregatedCheck[]>

  // ── Scores ─────────────────────────────────────────────────────────────────
  const scored: ScoredCheck[] = aggregatedChecks.map((c) => ({
    id: c.id,
    category: c.category,
    status: c.status,
    passRate: c.passRate ?? creditFor(c.status),
  }))
  const site = scoreSite(scored)
  const capped = applyScoreCaps(
    pagesScanned === 0 ? Math.min(site.score, 50) : site.score,
    scoreCapsFor(pages, homeUrl, domainChecks)
  )

  const tiers = aggregatedChecks.map((c) => c.tier ?? 'pass')
  const count = (tier: string) => tiers.filter((t) => t === tier).length

  const pageAnalysis: PageAnalysis[] = pages.map((p) => {
    const pageTiers = p.checks.map((c) => issueTier(c.status, checkWeight(c.id)))
    return {
      url: p.url,
      path: p.path,
      score: pageScore(p.checks),
      issuesCount: p.checks.filter((c) => c.status !== 'good').length,
      errors: pageTiers.filter((t) => t === 'error').length,
      warnings: pageTiers.filter((t) => t === 'warning').length,
      notices: pageTiers.filter((t) => t === 'notice').length,
      facts: p.facts,
      checks: p.checks,
    }
  })

  const summary: ScanSummary = {
    score: capped.score,
    grade: gradeFromScore(capped.score),
    criticalIssues: count('error'),
    warningIssues: count('warning'),
    noticeIssues: count('notice'),
    passedChecks: count('pass'),
    totalChecks: aggregatedChecks.length,
    topPriorities: aggregatedChecks
      .filter((c) => c.tier === 'error' || c.tier === 'warning')
      .slice(0, 5)
      .map((c) => ({ ...c, pageBreakdown: undefined })),
    scoreCap: capped.cap,
  }

  const indexability: Partial<Record<Indexability, number>> = {}
  const statusCodes: Partial<Record<StatusBucket, number>> = {}
  for (const page of pages) {
    indexability[page.facts.indexability] = (indexability[page.facts.indexability] ?? 0) + 1
    const bucket = statusBucket(page.facts)
    statusCodes[bucket] = (statusCodes[bucket] ?? 0) + 1
  }

  return {
    version: 3,
    domain: session.origin,
    requestedOrigin: session.requestedOrigin,
    summary,
    pagesScanned,
    pageAnalysis,
    aggregatedChecks,
    checksByCategory,
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - session.startedAt,
    coverage,
    categoryScores: site.categories,
    indexability,
    statusCodes,
    links,
    sitemap: {
      found: session.sitemap?.found ?? false,
      files: session.sitemap?.files ?? [],
      urlCount: session.sitemap?.urls.length ?? 0,
      truncated: session.sitemap?.truncated ?? false,
    },
    cwv: extras.cwv && extras.cwv.length > 0 ? extras.cwv : undefined,
  }
}

export async function scanDomain(
  domainInput: string,
  options: ScanOptions = {}
): Promise<SEOReport> {
  let session = await startCrawl(domainInput, options)
  while (!crawlIsDone(session)) {
    session = await crawlTick(session)
  }
  return finalizeReport(session)
}
