import type {
  AffectedPage,
  CheckResult,
  CrawledPage,
  LinkGraphSummary,
  LinkIssue,
} from '@/lib/report-types'

/**
 * Internal link graph built from the links found in crawled HTML. Everything
 * here is derived from the crawl set: a page that was never fetched (plan cap,
 * robots.txt, skip rules) is neither a broken target nor an orphan.
 */

export interface InlinkRef {
  from: string
  anchor: string
  nofollow: boolean
}

export interface LinkGraph {
  /** Unique crawled sources per page, keyed by the page's own URL. */
  inlinks: Map<string, InlinkRef[]>
  /** Clicks from the homepage. Pages with no path are absent. */
  depth: Map<string, number>
  broken: LinkIssue[]
  redirected: LinkIssue[]
  nofollow: LinkIssue[]
  orphans: string[]
  /** Indexable pages deeper than `DEEP_PAGE_CLICKS`. */
  deep: Array<{ url: string; depth: number }>
  internalLinks: number
}

export const DEEP_PAGE_CLICKS = 3
const DEPTH_BUCKETS = 9
const MAX_REDIRECT_FOLLOW = 5

function isBrokenTarget(page: CrawledPage): boolean {
  const kind = page.facts.indexability
  // 429 means the site turned the crawler away, not that the page is broken.
  if (page.facts.status === 429) return false
  return (
    kind === 'client-error' || kind === 'server-error' || kind === 'fetch-error'
  )
}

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

function anchorLabel(anchor: string): string {
  const text = anchor.replace(/\s+/g, ' ').trim()
  if (!text) return 'no anchor text'
  return `“${text.length > 60 ? `${text.slice(0, 57)}…` : text}”`
}

export function buildLinkGraph(
  pages: CrawledPage[],
  homeUrl: string
): LinkGraph {
  const byUrl = new Map<string, CrawledPage>()
  for (const page of pages) byUrl.set(page.url, page)

  /** Follow redirect records to the page that finally answers. */
  const resolve = (url: string): CrawledPage | undefined => {
    let current = byUrl.get(url)
    for (let hop = 0; current && hop < MAX_REDIRECT_FOLLOW; hop++) {
      if (current.facts.indexability !== 'redirect') return current
      const next = current.facts.redirectTo
      if (!next || next === current.url) return current
      const target = byUrl.get(next)
      if (!target) return current
      current = target
    }
    return current
  }

  const inlinks = new Map<string, InlinkRef[]>()
  const adjacency = new Map<string, Set<string>>()
  const broken: LinkIssue[] = []
  const redirected: LinkIssue[] = []
  const nofollow: LinkIssue[] = []
  let internalLinks = 0

  for (const page of pages) {
    if (page.links.length === 0) continue
    const targets = new Set<string>()

    for (const link of page.links) {
      const direct = byUrl.get(link.to)
      if (!direct || direct.url === page.url) continue

      const final = resolve(link.to) ?? direct
      if (direct.facts.indexability === 'redirect' && final.url !== page.url) {
        redirected.push({
          from: page.url,
          to: link.to,
          anchor: link.anchor,
          status: direct.facts.redirectStatus,
          finalUrl: direct.facts.redirectTo,
        })
      }
      if (isBrokenTarget(final)) {
        broken.push({
          from: page.url,
          to: link.to,
          anchor: link.anchor,
          status: final.facts.status,
        })
        continue
      }
      if (final.url === page.url) continue
      if (link.nofollow) {
        nofollow.push({ from: page.url, to: link.to, anchor: link.anchor })
      }
      if (targets.has(final.url)) {
        // A second link to the same target: the page passes authority if any
        // one of its links to that target is followed.
        const refs = inlinks.get(final.url)
        const own = refs?.[refs.length - 1]
        if (own && own.from === page.url && !link.nofollow) own.nofollow = false
        continue
      }
      targets.add(final.url)
      internalLinks++
      const refs = inlinks.get(final.url) ?? []
      refs.push({
        from: page.url,
        anchor: link.anchor,
        nofollow: !!link.nofollow,
      })
      inlinks.set(final.url, refs)
    }

    adjacency.set(page.url, targets)
  }

  // Breadth-first from the homepage gives the fewest clicks to each page.
  const depth = new Map<string, number>()
  const home = resolve(homeUrl)
  if (home) {
    depth.set(home.url, 0)
    let frontier = [home.url]
    while (frontier.length > 0) {
      const next: string[] = []
      for (const url of frontier) {
        const level = depth.get(url)!
        for (const target of adjacency.get(url) ?? []) {
          if (depth.has(target)) continue
          depth.set(target, level + 1)
          next.push(target)
        }
      }
      frontier = next
    }
  }

  const orphans: string[] = []
  const deep: Array<{ url: string; depth: number }> = []
  for (const page of pages) {
    if (page.facts.indexability !== 'indexable') continue
    if (home && page.url === home.url) continue
    if ((inlinks.get(page.url)?.length ?? 0) === 0) orphans.push(page.url)
    const level = depth.get(page.url)
    if (level != null && level > DEEP_PAGE_CLICKS) {
      deep.push({ url: page.url, depth: level })
    }
  }
  deep.sort((a, b) => b.depth - a.depth || a.url.localeCompare(b.url))

  return {
    inlinks,
    depth,
    broken,
    redirected,
    nofollow,
    orphans,
    deep,
    internalLinks,
  }
}

/** Copy graph-derived numbers onto each page's facts. */
export function applyGraphToFacts(
  pages: CrawledPage[],
  graph: LinkGraph
): void {
  for (const page of pages) {
    page.facts.inlinks = graph.inlinks.get(page.url)?.length ?? 0
    page.facts.depth = graph.depth.get(page.url) ?? null
  }
}

export function summariseGraph(
  pages: CrawledPage[],
  graph: LinkGraph,
  caps = { broken: 500, redirected: 300, orphans: 300 }
): LinkGraphSummary {
  const histogram = new Array<number>(DEPTH_BUCKETS).fill(0)
  let maxDepth = 0
  let unreachable = 0

  for (const page of pages) {
    if (page.facts.indexability !== 'indexable') continue
    const level = graph.depth.get(page.url)
    if (level == null) {
      unreachable++
      continue
    }
    maxDepth = Math.max(maxDepth, level)
    histogram[Math.min(level, DEPTH_BUCKETS - 1)]++
  }

  const topLinked = [...graph.inlinks.entries()]
    .map(([url, refs]) => ({ url, inlinks: refs.length }))
    .sort((a, b) => b.inlinks - a.inlinks || a.url.localeCompare(b.url))
    .slice(0, 10)

  return {
    internalLinks: graph.internalLinks,
    broken: graph.broken.slice(0, caps.broken),
    brokenTotal: graph.broken.length,
    redirected: graph.redirected.slice(0, caps.redirected),
    redirectedTotal: graph.redirected.length,
    orphans: graph.orphans.slice(0, caps.orphans),
    orphansTotal: graph.orphans.length,
    depthHistogram: histogram,
    unreachable,
    maxDepth,
    topLinked,
  }
}

function uniqueCount<T>(items: T[], key: (item: T) => string): number {
  return new Set(items.map(key)).size
}

export interface LinkCheckContext {
  /** False when the crawl stopped at the plan cap with URLs still queued. */
  crawlComplete: boolean
  /** True when XML sitemap URLs seeded the crawl. */
  sitemapSeeded: boolean
  pagesCrawled: number
}

export function linkGraphChecks(
  graph: LinkGraph,
  ctx: LinkCheckContext
): CheckResult[] {
  const checks: CheckResult[] = []
  const partialNote = ctx.crawlComplete
    ? ''
    : ' The crawl stopped at the plan cap, so links from uncrawled pages are not counted.'

  // ── Broken internal links ────────────────────────────────────────────────
  if (graph.broken.length > 0) {
    const targets = uniqueCount(graph.broken, (l) => l.to)
    const sources = uniqueCount(graph.broken, (l) => l.from)
    const affected: AffectedPage[] = graph.broken.map((link) => ({
      path: pathOf(link.from),
      url: link.from,
      status: 'critical',
      value: `→ ${pathOf(link.to)} (${link.status ? `HTTP ${link.status}` : 'no response'})`,
      message: `Link with ${anchorLabel(link.anchor)} points to a URL that ${
        link.status ? `returns ${link.status}` : 'did not respond'
      }`,
    }))
    checks.push({
      id: 'broken-internal-links',
      label: 'Broken internal links',
      category: 'links',
      status: 'critical',
      value: `${graph.broken.length} broken link${graph.broken.length === 1 ? '' : 's'}`,
      message: `${graph.broken.length} internal link${graph.broken.length === 1 ? '' : 's'} on ${sources} page${sources === 1 ? '' : 's'} ${graph.broken.length === 1 ? 'points' : 'point'} to ${targets} URL${targets === 1 ? ' that returns' : 's that return'} an error`,
      whyItMatters:
        'A link to a 4xx or 5xx URL is a dead end for visitors and for crawlers. The linked page cannot rank, and any authority the link would have passed is lost.',
      howToFix:
        'Update each link to the live URL, restore the missing page, or remove the link. If the page moved, add a 301 to its replacement and still update the link.',
      reference:
        'https://developers.google.com/search/docs/crawling-indexing/links-crawlable',
      effort: 'low',
      impact: 'high',
      affected,
    })
  } else {
    checks.push({
      id: 'broken-internal-links',
      label: 'Broken internal links',
      category: 'links',
      status: 'good',
      value: 'None found',
      message: `No internal link between crawled pages points to an error URL${ctx.crawlComplete ? '' : ' (crawl stopped at the plan cap)'}`,
      whyItMatters:
        'Working internal links keep every page reachable for visitors and crawlers.',
      howToFix: 'Re-scan after removing or moving pages.',
    })
  }

  // ── Internal links that redirect ─────────────────────────────────────────
  if (graph.redirected.length > 0) {
    const sources = uniqueCount(graph.redirected, (l) => l.from)
    const affected: AffectedPage[] = graph.redirected.map((link) => ({
      path: pathOf(link.from),
      url: link.from,
      status: 'warning',
      value: `→ ${pathOf(link.to)} ⇒ ${link.finalUrl ? pathOf(link.finalUrl) : 'redirect'}`,
      message: `Link with ${anchorLabel(link.anchor)} goes through a ${link.status ?? '3xx'} redirect`,
    }))
    checks.push({
      id: 'redirected-internal-links',
      label: 'Internal links to redirects',
      category: 'links',
      status: 'warning',
      value: `${graph.redirected.length} link${graph.redirected.length === 1 ? '' : 's'}`,
      message: `${graph.redirected.length} internal link${graph.redirected.length === 1 ? '' : 's'} on ${sources} page${sources === 1 ? '' : 's'} ${graph.redirected.length === 1 ? 'points' : 'point'} to a URL that redirects`,
      whyItMatters:
        'Each redirect is an extra request before the real page loads. The destination still gets found, so this is cleanup rather than a ranking problem.',
      howToFix:
        'Point each link straight at the final URL shown in the evidence.',
      effort: 'low',
      impact: 'low',
      affected,
    })
  } else {
    checks.push({
      id: 'redirected-internal-links',
      label: 'Internal links to redirects',
      category: 'links',
      status: 'good',
      value: 'None found',
      message:
        'Internal links between crawled pages go straight to the final URL',
      whyItMatters:
        'Direct links avoid an extra request per click and per crawl.',
      howToFix: 'Update links whenever a URL is moved.',
    })
  }

  // ── Orphan pages ─────────────────────────────────────────────────────────
  if (ctx.pagesCrawled >= 2) {
    if (graph.orphans.length > 0) {
      const affected: AffectedPage[] = graph.orphans.map((url) => ({
        path: pathOf(url),
        url,
        status: 'warning',
        value: '0 internal links in',
        message: ctx.sitemapSeeded
          ? 'Found through the XML sitemap; no crawled page links to it'
          : 'No crawled page links to it',
      }))
      checks.push({
        id: 'orphan-pages',
        label: 'Orphan pages',
        category: 'links',
        status: 'warning',
        value: `${graph.orphans.length} orphan page${graph.orphans.length === 1 ? '' : 's'}`,
        message: `${graph.orphans.length} indexable page${graph.orphans.length === 1 ? ' has' : 's have'} no internal link from any crawled page.${partialNote}`,
        whyItMatters:
          'A page that nothing links to is found only through the sitemap. It receives no internal authority, and visitors cannot navigate to it.',
        howToFix:
          'Link to each orphan from a relevant hub, category, or related page. If a page should not exist, remove it and drop it from the sitemap.',
        reference:
          'https://developers.google.com/search/docs/crawling-indexing/links-crawlable',
        effort: 'medium',
        impact: 'medium',
        affected,
      })
    } else {
      checks.push({
        id: 'orphan-pages',
        label: 'Orphan pages',
        category: 'links',
        status: 'good',
        value: 'None found',
        message: `Every crawled indexable page has at least one internal link pointing to it${ctx.crawlComplete ? '' : ' (crawl stopped at the plan cap)'}`,
        whyItMatters:
          'Internally linked pages are discoverable without relying on the sitemap.',
        howToFix: 'Link new pages from an existing page when you publish them.',
      })
    }
  }

  // ── Click depth ──────────────────────────────────────────────────────────
  if (graph.depth.size >= 2) {
    if (graph.deep.length > 0) {
      const deepest = graph.deep[0].depth
      const affected: AffectedPage[] = graph.deep.map((entry) => ({
        path: pathOf(entry.url),
        url: entry.url,
        status: 'warning',
        value: `${entry.depth} clicks from the homepage`,
        message: `Shortest link path from the homepage is ${entry.depth} clicks`,
      }))
      checks.push({
        id: 'click-depth',
        label: 'Click depth',
        category: 'links',
        status: 'warning',
        value: `${graph.deep.length} page${graph.deep.length === 1 ? '' : 's'} deeper than ${DEEP_PAGE_CLICKS} clicks`,
        message: `${graph.deep.length} indexable page${graph.deep.length === 1 ? ' is' : 's are'} more than ${DEEP_PAGE_CLICKS} clicks from the homepage (deepest: ${deepest})`,
        whyItMatters:
          'Pages many clicks from the homepage are crawled less often and receive less internal authority. This is measured from real links, not from URL folders.',
        howToFix:
          'Link deep pages from hub or category pages, add related-content links, or surface them in navigation so each important page is within three clicks.',
        effort: 'medium',
        impact: 'medium',
        affected,
      })
    } else {
      checks.push({
        id: 'click-depth',
        label: 'Click depth',
        category: 'links',
        status: 'good',
        value: `All within ${DEEP_PAGE_CLICKS} clicks`,
        message: `Every linked indexable page is within ${DEEP_PAGE_CLICKS} clicks of the homepage`,
        whyItMatters:
          'Shallow pages are crawled more often and are easier to reach.',
        howToFix: 'Keep new sections linked from a hub page.',
      })
    }
  }

  // ── Nofollow on internal links ───────────────────────────────────────────
  if (graph.nofollow.length > 0) {
    const affected: AffectedPage[] = graph.nofollow.map((link) => ({
      path: pathOf(link.from),
      url: link.from,
      status: 'warning',
      value: `→ ${pathOf(link.to)}`,
      message: `Link with ${anchorLabel(link.anchor)} carries rel="nofollow"`,
    }))
    checks.push({
      id: 'nofollow-internal-links',
      label: 'Nofollow on internal links',
      category: 'links',
      status: 'warning',
      value: `${graph.nofollow.length} link${graph.nofollow.length === 1 ? '' : 's'}`,
      message: `${graph.nofollow.length} internal link${graph.nofollow.length === 1 ? ' uses' : 's use'} rel="nofollow"`,
      whyItMatters:
        'rel="nofollow" asks search engines not to associate your page with the target. On links to your own pages that withholds authority you control.',
      howToFix:
        'Remove nofollow from links to pages you want indexed. To keep a page out of search, use noindex on that page instead.',
      reference:
        'https://developers.google.com/search/docs/crawling-indexing/qualify-outbound-links',
      effort: 'low',
      impact: 'low',
      affected,
    })
  }

  return checks
}
