import type {
  AggregatedCheck,
  CheckCategory,
  CheckResult,
  CrawledPage,
  PageFacts,
  PageLink,
  SEOReport,
} from '@/lib/report-types'

/**
 * Hand-built crawl records for unit tests. Shapes mirror what the crawler
 * stores: analysed HTML pages carry `isHtml: true`; redirect and error stubs
 * do not.
 */

export const SITE = 'https://example.com'

export function facts(overrides: Partial<PageFacts> = {}): PageFacts {
  return {
    status: 200,
    redirectHops: 0,
    responseMs: 120,
    htmlBytes: 4096,
    isHtml: true,
    indexability: 'indexable',
    noindex: false,
    nofollow: false,
    canonical: '',
    title: '',
    description: '',
    h1: '',
    wordCount: 300,
    simhash: '',
    lang: 'en',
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

export function link(
  to: string,
  anchor = 'link',
  nofollow?: boolean
): PageLink {
  return nofollow == null ? { to, anchor } : { to, anchor, nofollow }
}

interface PageInit {
  facts?: Partial<PageFacts>
  links?: PageLink[]
  externalLinks?: string[]
  checks?: CheckResult[]
}

function pathFrom(url: string): string {
  const u = new URL(url)
  return u.pathname + u.search
}

/** An analysed, indexable HTML page unless `facts` says otherwise. */
export function htmlPage(url: string, init: PageInit = {}): CrawledPage {
  const path = pathFrom(url)
  const links = init.links ?? []
  const externalLinks = init.externalLinks ?? []
  return {
    url,
    path,
    checks: init.checks ?? [],
    links,
    externalLinks,
    meta: { url, path, title: '', description: '', canonical: url, h1: '' },
    facts: facts({
      canonical: url,
      internalLinks: links.length,
      externalLinks: externalLinks.length,
      ...init.facts,
    }),
  }
}

/** A URL the crawler recorded without analysing HTML (redirect, error…). */
function stub(url: string, overrides: Partial<PageFacts>): CrawledPage {
  const path = pathFrom(url)
  return {
    url,
    path,
    checks: [],
    links: [],
    externalLinks: [],
    meta: { url, path, title: '', description: '', canonical: '', h1: '' },
    facts: facts({
      isHtml: false,
      htmlBytes: 0,
      wordCount: 0,
      lang: '',
      ...overrides,
    }),
  }
}

export function redirectPage(
  url: string,
  to: string,
  status = 301
): CrawledPage {
  return stub(url, {
    status,
    redirectHops: 1,
    redirectTo: to,
    redirectStatus: status,
    indexability: 'redirect',
  })
}

export function errorPage(url: string, status: number): CrawledPage {
  return stub(url, {
    status,
    indexability:
      status === 0
        ? 'fetch-error'
        : status >= 500
          ? 'server-error'
          : 'client-error',
  })
}

/** A file the crawler fetched but did not analyse (PDF, image…). */
export function nonHtmlPage(url: string): CrawledPage {
  return stub(url, { status: 200, indexability: 'non-html' })
}

export function pageCheck(
  id: string,
  status: CheckResult['status'],
  overrides: Partial<CheckResult> = {}
): CheckResult {
  return {
    id,
    label: id,
    category: 'meta',
    status,
    value: status,
    message: `${id} is ${status}`,
    whyItMatters: `Why ${id} matters`,
    howToFix: `How to fix ${id}`,
    ...overrides,
  }
}

export function aggregated(
  overrides: Partial<AggregatedCheck> & { id: string }
): AggregatedCheck {
  return {
    label: overrides.id,
    category: 'meta',
    status: 'good',
    currentValue: '',
    issueCount: 0,
    totalScanned: 10,
    issueText: '',
    whyItMatters: '',
    howToFix: '',
    ...overrides,
  }
}

const CATEGORIES: CheckCategory[] = [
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

function byCategory(
  checks: AggregatedCheck[]
): Record<CheckCategory, AggregatedCheck[]> {
  const grouped = Object.fromEntries(
    CATEGORIES.map((category) => [category, [] as AggregatedCheck[]])
  ) as Record<CheckCategory, AggregatedCheck[]>
  for (const check of checks) grouped[check.category].push(check)
  return grouped
}

/** A finished report; `checksByCategory` follows `aggregatedChecks` unless given. */
export function seoReport(overrides: Partial<SEOReport> = {}): SEOReport {
  const aggregatedChecks = overrides.aggregatedChecks ?? []
  const pageAnalysis = overrides.pageAnalysis ?? []
  return {
    version: 3,
    domain: SITE,
    summary: {
      score: 80,
      grade: 'B',
      criticalIssues: 0,
      warningIssues: 0,
      noticeIssues: 0,
      passedChecks: 0,
      totalChecks: aggregatedChecks.length,
      topPriorities: [],
    },
    pagesScanned: pageAnalysis.length,
    pageAnalysis,
    aggregatedChecks,
    checksByCategory: byCategory(aggregatedChecks),
    scannedAt: '2026-03-04T10:00:00.000Z',
    durationMs: 42_000,
    ...overrides,
  }
}
