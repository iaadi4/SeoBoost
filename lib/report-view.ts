import type {
  AggregatedCheck,
  CheckCategory,
  Indexability,
  IssueTier,
  PageAnalysis,
  SEOReport,
} from '@/lib/report-types'

/** Display helpers for the report UI. Pure, so they can be tested. */

export const CATEGORY_LABELS: Record<CheckCategory, string> = {
  technical: 'Crawling & indexing',
  domain: 'Site setup',
  meta: 'Titles & meta',
  content: 'Content',
  links: 'Links',
  performance: 'Performance',
  'structured-data': 'Structured data',
  images: 'Images',
  social: 'Social previews',
  'ai-search': 'AI search',
  accessibility: 'Accessibility',
  security: 'Security',
}

export const CATEGORY_NOTES: Partial<Record<CheckCategory, string>> = {
  performance:
    'Read from the HTML and response headers. Field Core Web Vitals appear on the Performance tab when PageSpeed data is available.',
  'ai-search':
    'Whether AI crawlers and answer engines are allowed to read and quote the page. Not a prediction of being cited.',
}

export const TIER_LABEL: Record<IssueTier, string> = {
  error: 'Error',
  warning: 'Warning',
  notice: 'Notice',
  pass: 'Passed',
}

export const TIER_PLURAL: Record<IssueTier, string> = {
  error: 'Errors',
  warning: 'Warnings',
  notice: 'Notices',
  pass: 'Passed',
}

export const TIER_HELP: Record<IssueTier, string> = {
  error:
    'Stops pages being crawled, indexed or shown properly. Fix these first.',
  warning: 'Costs visibility or clicks, but the page still works in search.',
  notice: 'Worth tidying. Small or situational effect.',
  pass: 'Nothing to do.',
}

export function tierOfCheck(
  check: Pick<AggregatedCheck, 'tier' | 'status'>
): IssueTier {
  if (check.tier) return check.tier
  if (check.status === 'critical') return 'error'
  if (check.status === 'warning') return 'warning'
  return 'pass'
}

export const INDEXABILITY_LABEL: Record<Indexability, string> = {
  indexable: 'Indexable',
  noindex: 'Noindex',
  canonicalised: 'Canonicalised',
  redirect: 'Redirect',
  'client-error': '4xx error',
  'server-error': '5xx error',
  'fetch-error': 'No response',
  'non-html': 'Not HTML',
  blocked: 'Blocked by robots.txt',
}

export const INDEXABILITY_HELP: Record<Indexability, string> = {
  indexable:
    'Returns 200, allows indexing, and names itself as the canonical URL.',
  noindex: 'Carries a noindex directive, so search engines leave it out.',
  canonicalised: 'Points its canonical tag at a different URL.',
  redirect: 'Sends visitors and crawlers to another URL.',
  'client-error': 'Returns a 4xx status such as 404.',
  'server-error': 'Returns a 5xx status.',
  'fetch-error': 'Timed out or refused the connection.',
  'non-html': 'Served something other than an HTML document.',
  blocked: 'robots.txt tells Googlebot not to fetch it.',
}

export type IndexGroup =
  'indexable' | 'excluded' | 'redirect' | 'error' | 'other'

export const INDEX_GROUP_LABEL: Record<IndexGroup, string> = {
  indexable: 'Indexable',
  excluded: 'Kept out of the index',
  redirect: 'Redirects',
  error: 'Errors',
  other: 'Not HTML',
}

export function indexGroup(kind: Indexability): IndexGroup {
  switch (kind) {
    case 'indexable':
      return 'indexable'
    case 'noindex':
    case 'canonicalised':
    case 'blocked':
      return 'excluded'
    case 'redirect':
      return 'redirect'
    case 'client-error':
    case 'server-error':
    case 'fetch-error':
      return 'error'
    default:
      return 'other'
  }
}

export const INDEX_GROUP_ORDER: IndexGroup[] = [
  'indexable',
  'excluded',
  'redirect',
  'error',
  'other',
]

export function indexGroups(
  counts: Partial<Record<Indexability, number>> | undefined
): Array<{
  group: IndexGroup
  count: number
  parts: Array<{ kind: Indexability; count: number }>
}> {
  const out = new Map<
    IndexGroup,
    { count: number; parts: Array<{ kind: Indexability; count: number }> }
  >()
  for (const [kind, count] of Object.entries(counts ?? {}) as Array<
    [Indexability, number]
  >) {
    if (!count) continue
    const group = indexGroup(kind)
    const entry = out.get(group) ?? { count: 0, parts: [] }
    entry.count += count
    entry.parts.push({ kind, count })
    out.set(group, entry)
  }
  return INDEX_GROUP_ORDER.filter((g) => out.has(g)).map((group) => ({
    group,
    ...out.get(group)!,
  }))
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`
}

export function formatDuration(ms: number | undefined): string {
  if (!ms || ms < 0) return ''
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${Math.max(1, seconds)}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`
}

export function formatDate(iso: string, withTime = false): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
    timeZone: 'UTC',
  })
}

export function formatBytes(bytes: number | undefined): string {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  // Compare the rounded figure, so a value just under 1 MB reads "1.0 MB"
  // and not "1024 KB".
  if (Math.round(bytes / 1024) < 1024)
    return `${(bytes / 1024).toFixed(bytes / 1024 < 9.95 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname
  } catch {
    return raw
  }
}

export function pathOf(raw: string): string {
  try {
    const url = new URL(raw)
    return url.pathname + url.search || '/'
  } catch {
    return raw
  }
}

/** How many pages (or "site-wide") an issue touches, for one-line summaries. */
export function affectedLabel(check: AggregatedCheck): string {
  if (check.scope === 'page') {
    return `${plural(check.issueCount, 'page')} of ${check.totalScanned.toLocaleString('en-US')}`
  }
  const rows = check.pageBreakdown?.length ?? 0
  if (rows > 0) return plural(Math.max(check.issueCount, rows), 'URL')
  return 'Site-wide'
}

export interface Verdict {
  headline: string
  detail: string
}

const GRADE_HEADLINE: Record<string, string> = {
  A: 'In good shape.',
  B: 'Solid, with a few things to fix.',
  C: 'Working, but held back.',
  D: 'Several problems are costing visibility.',
  F: 'Search engines are struggling with this site.',
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('')
  if (items.length === 2) return `${items[0]} and ${items[1]}`
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`
}

function lowerFirst(text: string): string {
  // Keep acronyms (H1, HTTPS, XML) as written.
  if (/^(Open Graph|Twitter|Google|Core Web Vitals|Lighthouse)\b/.test(text))
    return text
  return /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text
}

/** A plain-language reading of the report: what state the site is in and why. */
export function reportVerdict(report: SEOReport): Verdict {
  const { summary } = report
  if (report.pagesScanned === 0) {
    return {
      headline: 'No pages could be read.',
      detail:
        'The crawler did not get an HTML page back from this site, so only site-level checks ran.',
    }
  }

  const drags = report.aggregatedChecks
    .filter((c) => tierOfCheck(c) === 'error' || tierOfCheck(c) === 'warning')
    .slice(0, 3)
    .map((c) =>
      c.scope === 'page' && c.issueCount > 0
        ? `${lowerFirst(c.label)} on ${plural(c.issueCount, 'page')}`
        : lowerFirst(c.label)
    )

  const indexable = report.indexability?.indexable ?? 0
  const coverageLine =
    report.indexability && report.pagesScanned > 0
      ? `${indexable.toLocaleString('en-US')} of ${plural(report.pagesScanned, 'crawled URL')} can be indexed.`
      : ''

  if (summary.scoreCap) {
    return {
      headline: summary.scoreCap.reason,
      detail:
        `The score is held at ${summary.scoreCap.cap} until that is fixed, whatever else passes. ${coverageLine}`.trim(),
    }
  }

  const headline = GRADE_HEADLINE[summary.grade] ?? GRADE_HEADLINE.C
  if (drags.length === 0) {
    return {
      headline,
      detail: `No errors or warnings in this crawl. ${coverageLine}`.trim(),
    }
  }
  return {
    headline,
    detail:
      `${coverageLine} The score is held back most by ${joinList(drags)}.`.trim(),
  }
}

export type PageSortKey =
  | 'issues'
  | 'score'
  | 'url'
  | 'status'
  | 'depth'
  | 'inlinks'
  | 'words'
  | 'response'

export type PageFilter =
  | 'all'
  | 'issues'
  | 'indexable'
  | 'excluded'
  | 'redirect'
  | 'error'
  | 'orphan'
  | 'deep'
  | 'not-in-sitemap'

export const PAGE_FILTER_LABEL: Record<PageFilter, string> = {
  all: 'All URLs',
  issues: 'With errors',
  indexable: 'Indexable',
  excluded: 'Kept out of the index',
  redirect: 'Redirects',
  error: 'Broken',
  orphan: 'No inlinks',
  deep: '4+ clicks deep',
  'not-in-sitemap': 'Missing from sitemap',
}

export function matchesPageFilter(
  page: PageAnalysis,
  filter: PageFilter,
  context: { hasSitemap: boolean; homeUrl?: string }
): boolean {
  const facts = page.facts
  if (filter === 'all') return true
  if (filter === 'issues') return (page.errors ?? 0) > 0
  if (!facts) return false
  const group = indexGroup(facts.indexability)
  switch (filter) {
    case 'indexable':
    case 'excluded':
    case 'redirect':
    case 'error':
      return group === filter
    case 'orphan':
      return (
        group === 'indexable' &&
        facts.inlinks === 0 &&
        page.url !== context.homeUrl
      )
    case 'deep':
      return group === 'indexable' && facts.depth != null && facts.depth >= 4
    case 'not-in-sitemap':
      return context.hasSitemap && group === 'indexable' && !facts.inSitemap
    default:
      return true
  }
}

export function sortPages(
  pages: PageAnalysis[],
  key: PageSortKey,
  direction: 'asc' | 'desc'
): PageAnalysis[] {
  const sign = direction === 'asc' ? 1 : -1
  const value = (page: PageAnalysis): number | string => {
    const f = page.facts
    switch (key) {
      case 'issues':
        return (
          (page.errors ?? 0) * 10_000 +
          (page.warnings ?? 0) * 100 +
          (page.notices ?? 0)
        )
      case 'score':
        return page.score
      case 'url':
        return page.path
      case 'status':
        return f?.status ?? 0
      case 'depth':
        return f?.depth ?? Number.POSITIVE_INFINITY
      case 'inlinks':
        return f?.inlinks ?? 0
      case 'words':
        return f?.wordCount ?? 0
      case 'response':
        return f?.responseMs ?? 0
    }
  }
  return [...pages].sort((a, b) => {
    const left = value(a)
    const right = value(b)
    if (typeof left === 'string' || typeof right === 'string') {
      return String(left).localeCompare(String(right)) * sign
    }
    if (left === right) return a.path.localeCompare(b.path)
    return (left - right) * sign
  })
}

/**
 * Roughly where Google cuts a title or description in a desktop result.
 * Pixel widths differ per character; this approximates with average widths.
 */
export function truncateForSerp(
  text: string,
  kind: 'title' | 'description'
): string {
  const limit = kind === 'title' ? 60 : 158
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= limit) return clean
  const cut = clean.slice(0, limit)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()} …`
}

/** The breadcrumb-style URL line Google shows above a result title. */
export function serpBreadcrumb(raw: string): string {
  try {
    const url = new URL(raw)
    const parts = url.pathname
      .split('/')
      .filter(Boolean)
      .map((part) => decodeURIComponent(part))
    return [url.hostname, ...parts].join(' › ')
  } catch {
    return raw
  }
}
