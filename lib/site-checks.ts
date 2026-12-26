import type {
  AffectedPage,
  CheckResult,
  CrawledPage,
  Indexability,
} from '@/lib/report-types'
import { clusterNearDuplicates } from '@/lib/simhash'

/**
 * Site-level findings that need the whole crawl set: sitemap vs crawl,
 * near-duplicate bodies, hreflang return links, and canonical targets.
 */

function pathOf(url: string): string {
  try {
    const u = new URL(url)
    let path = u.pathname || '/'
    if (path !== '/' && path.endsWith('/')) path = path.slice(0, -1)
    return path + u.search
  } catch {
    return url
  }
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

const INDEXABILITY_LABEL: Record<Indexability, string> = {
  indexable: 'indexable',
  noindex: 'noindex',
  canonicalised: 'canonical points elsewhere',
  redirect: 'redirects',
  'client-error': '4xx error',
  'server-error': '5xx error',
  'fetch-error': 'did not respond',
  'non-html': 'not an HTML page',
  blocked: 'blocked by robots.txt',
}

/** What is wrong with a URL, phrased to follow "the page …" or "… but". */
const URL_PROBLEM: Record<Indexability, string> = {
  indexable: 'is indexable',
  noindex: 'is noindex',
  canonicalised: 'names a different canonical itself',
  redirect: 'redirects',
  'client-error': 'returns a 4xx error',
  'server-error': 'returns a 5xx error',
  'fetch-error': 'did not respond',
  'non-html': 'is not an HTML page',
  blocked: 'is blocked by robots.txt',
}

export interface SitemapContext {
  found: boolean
  /** Normalised page URLs listed in the sitemap(s). */
  urls: Set<string>
  /** True when the sitemap listed more URLs than were kept. */
  truncated: boolean
  /** Raw <lastmod> values, in document order. */
  lastmods: string[]
  /** False when the crawl stopped at the plan cap. */
  crawlComplete: boolean
}

export function sitemapChecks(
  pages: CrawledPage[],
  ctx: SitemapContext
): CheckResult[] {
  if (!ctx.found || ctx.urls.size === 0) return []
  const checks: CheckResult[] = []

  // ── Sitemap URLs that cannot be indexed ──────────────────────────────────
  const listed = pages.filter((p) => ctx.urls.has(p.url))
  const bad = listed.filter(
    (p) =>
      p.facts.indexability !== 'indexable' &&
      p.facts.indexability !== 'non-html'
  )
  if (bad.length > 0) {
    const hasErrors = bad.some((p) =>
      ['client-error', 'server-error', 'fetch-error'].includes(
        p.facts.indexability
      )
    )
    const affected: AffectedPage[] = bad.map((p) => ({
      path: pathOf(p.url),
      url: p.url,
      status: ['client-error', 'server-error', 'fetch-error'].includes(
        p.facts.indexability
      )
        ? 'critical'
        : 'warning',
      value: INDEXABILITY_LABEL[p.facts.indexability],
      message:
        p.facts.indexability === 'redirect'
          ? `Listed in the sitemap but redirects to ${p.facts.redirectTo ? pathOf(p.facts.redirectTo) : 'another URL'}`
          : p.facts.indexability === 'canonicalised'
            ? `Listed in the sitemap but its canonical is ${pathOf(p.facts.canonical)}`
            : `Listed in the sitemap but ${URL_PROBLEM[p.facts.indexability]}${p.facts.status ? ` (HTTP ${p.facts.status})` : ''}`,
    }))
    checks.push({
      id: 'sitemap-errors',
      label: 'Non-indexable URLs in sitemap',
      category: 'domain',
      status: hasErrors ? 'critical' : 'warning',
      value: `${bad.length} of ${listed.length} checked`,
      message: `${plural(bad.length, 'sitemap URL')} cannot be indexed as listed (errors, redirects, noindex, or a canonical pointing elsewhere)`,
      whyItMatters:
        'A sitemap is your list of URLs you want indexed. Entries that error, redirect, or opt out of indexing waste crawl requests and make the rest of the file less trustworthy to search engines.',
      howToFix:
        'List only final, 200-status, indexable, self-canonical URLs. Remove or replace each entry in the evidence.',
      reference:
        'https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap',
      effort: 'low',
      impact: hasErrors ? 'high' : 'medium',
      affected,
    })
  } else if (listed.length > 0) {
    checks.push({
      id: 'sitemap-errors',
      label: 'Non-indexable URLs in sitemap',
      category: 'domain',
      status: 'good',
      value: `${listed.length} checked, all indexable`,
      message: `All ${plural(listed.length, 'crawled sitemap URL')} return 200 and are indexable`,
      whyItMatters: 'A clean sitemap lists only URLs search engines can index.',
      howToFix:
        'Regenerate the sitemap whenever URLs are removed or redirected.',
    })
  }

  // ── Indexable pages the sitemap leaves out ───────────────────────────────
  if (!ctx.truncated) {
    const missing = pages.filter(
      (p) => p.facts.indexability === 'indexable' && !ctx.urls.has(p.url)
    )
    const indexable = pages.filter(
      (p) => p.facts.indexability === 'indexable'
    ).length
    if (missing.length > 0) {
      const affected: AffectedPage[] = missing.map((p) => ({
        path: pathOf(p.url),
        url: p.url,
        status: 'warning',
        value: 'Not in sitemap',
        message:
          'Indexable page found by following links, but not listed in the XML sitemap',
      }))
      checks.push({
        id: 'sitemap-coverage',
        label: 'Pages missing from sitemap',
        category: 'domain',
        status: 'warning',
        value: `${missing.length} of ${indexable} indexable pages`,
        message: `${plural(missing.length, 'indexable page')} found by crawling ${missing.length === 1 ? 'is' : 'are'} not in the XML sitemap`,
        whyItMatters:
          'Pages outside the sitemap depend on link discovery alone, so new or changed content there is found more slowly.',
        howToFix:
          'Generate the sitemap from the same source as your routes so every indexable URL is listed automatically.',
        reference:
          'https://developers.google.com/search/docs/crawling-indexing/sitemaps/overview',
        effort: 'low',
        impact: 'medium',
        affected,
      })
    } else if (indexable > 0) {
      checks.push({
        id: 'sitemap-coverage',
        label: 'Pages missing from sitemap',
        category: 'domain',
        status: 'good',
        value: 'All crawled pages listed',
        message: `All ${plural(indexable, 'crawled indexable page')} appear in the XML sitemap`,
        whyItMatters:
          'A complete sitemap helps search engines find every page you want indexed.',
        howToFix: 'Keep the sitemap generated from your route list.',
      })
    }
  }

  // ── lastmod that cannot be true ──────────────────────────────────────────
  const stamps = ctx.lastmods.map((v) => v.trim()).filter(Boolean)
  if (stamps.length >= 5) {
    const days = new Set(stamps.map((v) => v.slice(0, 10)))
    const today = new Date().toISOString().slice(0, 10)
    if (days.size === 1) {
      const only = [...days][0]
      checks.push({
        id: 'sitemap-lastmod',
        label: 'Sitemap lastmod',
        category: 'domain',
        status: 'warning',
        value: `All ${stamps.length} entries: ${only}`,
        message:
          only === today
            ? `Every sitemap entry has today's date as lastmod — it is probably generated at request time`
            : `Every sitemap entry shares the same lastmod (${only})`,
        whyItMatters:
          'Google uses lastmod only when it is consistently accurate. Stamping every URL with the same date teaches it to ignore the field for your whole site.',
        howToFix:
          'Set lastmod from each page’s real last content change, or omit it. In Next.js, do not use new Date() for every sitemap entry.',
        reference:
          'https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap#additional-notes-about-xml-sitemaps',
        effort: 'low',
        impact: 'low',
      })
    } else {
      checks.push({
        id: 'sitemap-lastmod',
        label: 'Sitemap lastmod',
        category: 'domain',
        status: 'good',
        value: `${days.size} distinct dates`,
        message: `lastmod varies across ${stamps.length} sitemap entries`,
        whyItMatters:
          'Accurate lastmod values help search engines prioritise recrawling.',
        howToFix: 'Keep lastmod tied to real content changes.',
      })
    }
  }

  return checks
}

export function duplicateContentCheck(
  pages: CrawledPage[]
): CheckResult | null {
  const candidates = pages.filter(
    (p) => p.facts.indexability === 'indexable' && p.facts.simhash
  )
  if (candidates.length < 2) return null

  const clusters = clusterNearDuplicates(candidates, (p) => p.facts.simhash)
  if (clusters.length === 0) {
    return {
      id: 'duplicate-content',
      label: 'Near-duplicate content',
      category: 'content',
      status: 'good',
      value: 'No duplicates found',
      message: `${candidates.length} indexable pages compared; no two share the same main text`,
      whyItMatters:
        'Distinct pages give search engines a clear reason to index each one.',
      howToFix: 'Keep each indexable URL focused on its own topic.',
    }
  }

  const duplicated = clusters.reduce((sum, cluster) => sum + cluster.length, 0)
  const affected: AffectedPage[] = clusters.flatMap((cluster, index) =>
    cluster.map((page) => ({
      path: pathOf(page.url),
      url: page.url,
      status: 'warning' as const,
      value: `Group ${index + 1} · ${cluster.length} pages`,
      message: `Main text matches ${cluster
        .filter((other) => other.url !== page.url)
        .slice(0, 3)
        .map((other) => pathOf(other.url))
        .join(
          ', '
        )}${cluster.length > 4 ? ` and ${cluster.length - 4} more` : ''}`,
    }))
  )
  const share = duplicated / candidates.length

  return {
    id: 'duplicate-content',
    label: 'Near-duplicate content',
    category: 'content',
    status: share >= 0.3 && duplicated >= 6 ? 'critical' : 'warning',
    value: `${duplicated} pages in ${plural(clusters.length, 'group')}`,
    message: `${duplicated} indexable pages share almost the same main text with another page (${plural(clusters.length, 'group')})`,
    whyItMatters:
      'When several URLs carry the same body, search engines pick one to index and filter the rest. Which one they pick is out of your hands unless you say so.',
    howToFix:
      'For each group: keep one URL and 301 or canonical the others to it, or rewrite the pages so each has its own content. Parameter and print variants should canonical to the main URL.',
    reference:
      'https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls',
    effort: 'medium',
    impact: 'high',
    affected,
  }
}

const HREFLANG_CODE =
  /^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$/i

/** Looks up a code's English name; undefined when the code is not assigned. */
function codeName(
  type: 'language' | 'region',
  code: string
): string | undefined {
  try {
    return new Intl.DisplayNames(['en'], { type, fallback: 'none' }).of(code)
  } catch {
    return 'unknown' // no data to judge with: do not call the code invalid
  }
}

/**
 * Why search engines would ignore this hreflang value, or null when it is
 * fine. Beyond the shape, the language must be a real ISO 639-1 code and the
 * region a real ISO 3166-1 one: "jp" (for ja), "cz" (for cs) and "en-UK"
 * (for en-GB) are the usual mistakes.
 */
export function hreflangCodeProblem(code: string): string | null {
  if (!HREFLANG_CODE.test(code)) return `"${code}"`
  if (code.toLowerCase() === 'x-default') return null
  const parts = code.split('-')
  const language = parts[0].toLowerCase()
  if (language.length === 2 && !codeName('language', language)) {
    return `"${code}" (${language} is not a language code)`
  }
  const region = parts
    .slice(1)
    .find((part) => /^[a-z]{2}$/i.test(part))
    ?.toUpperCase()
  if (region === 'UK') return `"${code}" (the United Kingdom is GB)`
  if (region && !codeName('region', region)) {
    return `"${code}" (${region} is not a country code)`
  }
  return null
}

function stripSlash(url: string): string {
  return url.length > 1 ? url.replace(/\/+$/, '') : url
}

export function hreflangReciprocityCheck(
  pages: CrawledPage[]
): CheckResult | null {
  const tagged = pages.filter((p) => p.facts.hreflang.length > 0)
  if (tagged.length === 0) return null

  const byUrl = new Map<string, CrawledPage>()
  for (const page of pages) byUrl.set(stripSlash(page.url), page)

  const affected: AffectedPage[] = []
  for (const page of tagged) {
    const self = stripSlash(page.url)
    const problems: string[] = []

    const invalid = page.facts.hreflang
      .map((h) => hreflangCodeProblem(h.lang))
      .filter((problem): problem is string => problem !== null)
    if (invalid.length > 0) {
      problems.push(`invalid code ${[...new Set(invalid)].join(', ')}`)
    }
    if (!page.facts.hreflang.some((h) => stripSlash(h.href) === self)) {
      problems.push('no self-referencing entry')
    }

    const noReturn: string[] = []
    for (const entry of page.facts.hreflang) {
      const href = stripSlash(entry.href)
      if (href === self) continue
      const target = byUrl.get(href)
      // Not crawled, or a file such as a PDF: nothing to judge. A redirect or
      // an error is not HTML either, and is exactly what should be flagged.
      if (!target || target.facts.indexability === 'non-html') continue
      if (target.facts.indexability !== 'indexable') {
        problems.push(
          `${entry.lang} alternate is not indexable (${INDEXABILITY_LABEL[target.facts.indexability]})`
        )
        continue
      }
      if (!target.facts.hreflang.some((h) => stripSlash(h.href) === self)) {
        noReturn.push(pathOf(target.url))
      }
    }
    if (noReturn.length > 0) {
      problems.push(
        `no return link from ${noReturn.slice(0, 3).join(', ')}${noReturn.length > 3 ? ` (+${noReturn.length - 3})` : ''}`
      )
    }

    if (problems.length > 0) {
      affected.push({
        path: pathOf(page.url),
        url: page.url,
        status: 'warning',
        value: plural(
          page.facts.hreflang.length,
          'hreflang entry',
          'hreflang entries'
        ),
        message: problems.join('; '),
      })
    }
  }

  if (affected.length === 0) {
    return {
      id: 'hreflang-reciprocity',
      label: 'Hreflang return links',
      category: 'meta',
      status: 'good',
      value: `${plural(tagged.length, 'page')} checked`,
      message: `hreflang annotations on ${plural(tagged.length, 'page')} use valid codes and link back to each other`,
      whyItMatters:
        'Reciprocal hreflang lets search engines serve each visitor the right language or region.',
      howToFix: 'Add every new locale to the full set on all alternates.',
    }
  }

  return {
    id: 'hreflang-reciprocity',
    label: 'Hreflang return links',
    category: 'meta',
    status: 'warning',
    value: `${affected.length} of ${tagged.length} pages`,
    message: `${plural(affected.length, 'page')} with hreflang ${affected.length === 1 ? 'has' : 'have'} annotations search engines will ignore`,
    whyItMatters:
      'hreflang only works in confirmed pairs. If page A names page B as an alternate but B does not name A back, Google ignores the annotation and may show the wrong language.',
    howToFix:
      'Every page in a language set must list every alternate including itself, with the same URLs and valid ISO 639-1 language / ISO 3166-1 region codes.',
    reference:
      'https://developers.google.com/search/docs/specialty/international/localized-versions',
    effort: 'medium',
    impact: 'medium',
    affected,
  }
}

export function canonicalTargetCheck(pages: CrawledPage[]): CheckResult | null {
  const byUrl = new Map<string, CrawledPage>()
  for (const page of pages) byUrl.set(stripSlash(page.url), page)

  const canonicalised = pages.filter(
    (p) =>
      p.facts.isHtml &&
      p.facts.canonical &&
      p.facts.indexability === 'canonicalised'
  )
  const withCanonical = pages.filter((p) => p.facts.isHtml && p.facts.canonical)
  if (withCanonical.length === 0) return null

  const affected: AffectedPage[] = []
  for (const page of canonicalised) {
    const target = byUrl.get(stripSlash(page.facts.canonical))
    if (!target) continue
    const kind = target.facts.indexability
    if (kind === 'indexable') continue
    affected.push({
      path: pathOf(page.url),
      url: page.url,
      status: ['client-error', 'server-error', 'fetch-error'].includes(kind)
        ? 'critical'
        : 'warning',
      value: `canonical → ${pathOf(target.url)}`,
      message: `Canonical target ${URL_PROBLEM[kind]}${target.facts.status ? ` (HTTP ${target.facts.status})` : ''}`,
    })
  }

  if (affected.length === 0) {
    return {
      id: 'canonical-target',
      label: 'Canonical targets',
      category: 'meta',
      status: 'good',
      value: 'All targets indexable',
      message:
        canonicalised.length === 0
          ? 'No crawled page canonicalises to a different URL'
          : `${plural(canonicalised.length, 'page')} ${canonicalised.length === 1 ? 'canonicalises' : 'canonicalise'} to another URL, and every crawled target is indexable`,
      whyItMatters:
        'A canonical must point at a live, indexable URL to consolidate signals.',
      howToFix: 'Re-check canonicals after redirects or URL changes.',
    }
  }

  const hasErrors = affected.some((a) => a.status === 'critical')
  return {
    id: 'canonical-target',
    label: 'Canonical targets',
    category: 'meta',
    status: hasErrors ? 'critical' : 'warning',
    value: `${plural(affected.length, 'bad target')}`,
    message: `${plural(affected.length, 'page')} ${affected.length === 1 ? 'names' : 'name'} a canonical URL that is itself not indexable`,
    whyItMatters:
      'A canonical says “index that URL instead of me”. If that URL errors, redirects, or is noindex, search engines may ignore the hint or drop both pages.',
    howToFix:
      'Point each canonical at the final, 200-status, indexable version of the page.',
    reference:
      'https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls',
    effort: 'low',
    impact: 'high',
    affected,
  }
}
