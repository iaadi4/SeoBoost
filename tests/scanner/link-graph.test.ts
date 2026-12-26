import { describe, expect, it } from 'vitest'
import {
  applyGraphToFacts,
  buildLinkGraph,
  DEEP_PAGE_CLICKS,
  linkGraphChecks,
  summariseGraph,
  type LinkCheckContext,
} from '@/lib/link-graph'
import type { CheckResult, CrawledPage } from '@/lib/report-types'
import {
  errorPage,
  htmlPage,
  link,
  redirectPage,
  SITE,
} from '@/tests/helpers/crawl'

const HOME = `${SITE}/`
const u = (path: string) => `${SITE}${path}`

const complete: LinkCheckContext = {
  crawlComplete: true,
  sitemapSeeded: false,
  pagesCrawled: 5,
}

function byId(checks: CheckResult[], id: string): CheckResult | undefined {
  return checks.find((check) => check.id === id)
}

/** home → /p1 → /p2 → … → /p{length} */
function chain(length: number): CrawledPage[] {
  const urls = [HOME, ...Array.from({ length }, (_, i) => u(`/p${i + 1}`))]
  return urls.map((url, i) =>
    htmlPage(url, { links: i + 1 < urls.length ? [link(urls[i + 1])] : [] })
  )
}

describe('buildLinkGraph: broken links', () => {
  it('reports a link to a 404 page with the page it was found on', () => {
    const pages = [
      htmlPage(HOME, {
        links: [link(u('/about'), 'About us'), link(u('/gone'), 'Old offer')],
      }),
      htmlPage(u('/about')),
      errorPage(u('/gone'), 404),
    ]
    const graph = buildLinkGraph(pages, HOME)

    expect(graph.broken).toEqual([
      { from: HOME, to: u('/gone'), anchor: 'Old offer', status: 404 },
    ])
    expect(graph.inlinks.has(u('/gone'))).toBe(false)
    expect(graph.depth.has(u('/gone'))).toBe(false)
    expect(graph.internalLinks).toBe(1)
  })

  it('treats 5xx and unanswered targets as broken too', () => {
    const pages = [
      htmlPage(HOME, {
        links: [link(u('/crash'), 'Crash'), link(u('/timeout'), 'Timeout')],
      }),
      errorPage(u('/crash'), 503),
      errorPage(u('/timeout'), 0),
    ]
    expect(buildLinkGraph(pages, HOME).broken).toEqual([
      { from: HOME, to: u('/crash'), anchor: 'Crash', status: 503 },
      { from: HOME, to: u('/timeout'), anchor: 'Timeout', status: 0 },
    ])
  })

  it('reports each page that links to the same broken URL', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/a')), link(u('/gone'), 'From home')] }),
      htmlPage(u('/a'), { links: [link(u('/gone'), 'From A')] }),
      errorPage(u('/gone'), 410),
    ]
    expect(
      buildLinkGraph(pages, HOME).broken.map((l) => [l.from, l.anchor])
    ).toEqual([
      [HOME, 'From home'],
      [u('/a'), 'From A'],
    ])
  })

  it('ignores links to URLs that were never crawled and links a page makes to itself', () => {
    const pages = [
      htmlPage(HOME, {
        links: [link(HOME, 'Logo'), link(u('/not-crawled')), link(u('/a'))],
      }),
      htmlPage(u('/a')),
    ]
    const graph = buildLinkGraph(pages, HOME)
    expect(graph.broken).toEqual([])
    expect(graph.internalLinks).toBe(1)
    expect(graph.inlinks.has(HOME)).toBe(false)
    expect([...graph.inlinks.keys()]).toEqual([u('/a')])
  })
})

describe('buildLinkGraph: redirects', () => {
  it('reports a link to a redirecting URL with where it ends up', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/old'), 'Pricing')] }),
      redirectPage(u('/old'), u('/new'), 301),
      htmlPage(u('/new')),
    ]
    const graph = buildLinkGraph(pages, HOME)

    expect(graph.redirected).toEqual([
      {
        from: HOME,
        to: u('/old'),
        anchor: 'Pricing',
        status: 301,
        finalUrl: u('/new'),
      },
    ])
    expect(graph.broken).toEqual([])
  })

  it('credits the link to the page the redirect lands on', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/old'), 'Pricing')] }),
      redirectPage(u('/old'), u('/new'), 302),
      htmlPage(u('/new')),
    ]
    const graph = buildLinkGraph(pages, HOME)

    expect(graph.inlinks.get(u('/new'))).toEqual([
      { from: HOME, anchor: 'Pricing', nofollow: false },
    ])
    expect(graph.inlinks.has(u('/old'))).toBe(false)
    expect(graph.depth.get(u('/new'))).toBe(1)
    expect(graph.orphans).toEqual([])
  })

  it('follows a chain of redirect records to the final page', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/v1'), 'Docs')] }),
      redirectPage(u('/v1'), u('/v2')),
      redirectPage(u('/v2'), u('/v3')),
      htmlPage(u('/v3')),
    ]
    const graph = buildLinkGraph(pages, HOME)
    expect(graph.inlinks.get(u('/v3'))?.map((ref) => ref.from)).toEqual([HOME])
    expect(graph.redirected).toHaveLength(1)
  })

  it('reports a redirect that ends on an error page as both redirected and broken', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/old'), 'Offer')] }),
      redirectPage(u('/old'), u('/gone')),
      errorPage(u('/gone'), 404),
    ]
    const graph = buildLinkGraph(pages, HOME)
    expect(graph.redirected.map((l) => l.to)).toEqual([u('/old')])
    expect(graph.broken).toEqual([
      { from: HOME, to: u('/old'), anchor: 'Offer', status: 404 },
    ])
  })

  it('does not report a redirect that only leads back to the linking page', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/new'))] }),
      htmlPage(u('/new'), { links: [link(u('/old'), 'Self via old URL')] }),
      redirectPage(u('/old'), u('/new')),
    ]
    const graph = buildLinkGraph(pages, HOME)
    expect(graph.redirected).toEqual([])
    expect(graph.inlinks.get(u('/new'))?.map((ref) => ref.from)).toEqual([HOME])
  })

  it('measures depth from the page the homepage URL redirects to', () => {
    const pages = [
      redirectPage(HOME, u('/en')),
      htmlPage(u('/en'), { links: [link(u('/en/about'))] }),
      htmlPage(u('/en/about')),
    ]
    const graph = buildLinkGraph(pages, HOME)
    expect(graph.depth.get(u('/en'))).toBe(0)
    expect(graph.depth.get(u('/en/about'))).toBe(1)
    expect(graph.orphans).toEqual([])
  })
})

describe('buildLinkGraph: inlinks and orphans', () => {
  it('counts several links from one page to the same target once', () => {
    const pages = [
      htmlPage(HOME, {
        links: [
          link(u('/a'), 'Nav'),
          link(u('/a'), 'Footer'),
          link(u('/old-a'), 'Body'),
        ],
      }),
      htmlPage(u('/a')),
      redirectPage(u('/old-a'), u('/a')),
    ]
    const graph = buildLinkGraph(pages, HOME)
    expect(graph.internalLinks).toBe(1)
    expect(graph.inlinks.get(u('/a'))).toEqual([
      { from: HOME, anchor: 'Nav', nofollow: false },
    ])
  })

  it('lists an indexable page that no crawled page links to as an orphan', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/about'))] }),
      htmlPage(u('/about'), { links: [link(HOME, 'Home')] }),
      htmlPage(u('/landing/spring-sale'), { facts: { inSitemap: true } }),
    ]
    const graph = buildLinkGraph(pages, HOME)
    expect(graph.orphans).toEqual([u('/landing/spring-sale')])
  })

  it('never calls the homepage an orphan', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/about'))] }),
      htmlPage(u('/about')),
    ]
    expect(buildLinkGraph(pages, HOME).orphans).toEqual([])
  })

  it('only considers indexable pages for orphan status', () => {
    const pages = [
      htmlPage(HOME),
      htmlPage(u('/thanks'), {
        facts: { indexability: 'noindex', noindex: true },
      }),
      htmlPage(u('/print'), {
        facts: { indexability: 'canonicalised', canonical: HOME },
      }),
      redirectPage(u('/old'), HOME),
      errorPage(u('/gone'), 404),
    ]
    expect(buildLinkGraph(pages, HOME).orphans).toEqual([])
  })

  it('still calls a page an orphan when its only inlink comes through a broken chain', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/gone'))] }),
      errorPage(u('/gone'), 404),
      htmlPage(u('/island')),
    ]
    expect(buildLinkGraph(pages, HOME).orphans).toEqual([u('/island')])
  })
})

describe('buildLinkGraph: click depth', () => {
  it('gives each page its shortest click path from the homepage', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/a')), link(u('/b'))] }),
      htmlPage(u('/a'), { links: [link(u('/c'))] }),
      htmlPage(u('/b'), { links: [link(u('/d'))] }), // shortcut: /d is 2 clicks, not 3
      htmlPage(u('/c'), { links: [link(u('/d')), link(HOME)] }),
      htmlPage(u('/d'), { links: [link(u('/e'))] }),
      htmlPage(u('/e'), { links: [link(u('/f'))] }),
      htmlPage(u('/f')),
    ]
    const graph = buildLinkGraph(pages, HOME)
    expect(Object.fromEntries(graph.depth)).toEqual({
      [HOME]: 0,
      [u('/a')]: 1,
      [u('/b')]: 1,
      [u('/c')]: 2,
      [u('/d')]: 2,
      [u('/e')]: 3,
      [u('/f')]: 4,
    })
  })

  it('flags indexable pages more than three clicks deep, deepest first', () => {
    expect(DEEP_PAGE_CLICKS).toBe(3)
    const pages = chain(5)
    pages[4] = htmlPage(u('/p4'), {
      links: [link(u('/p5'))],
      facts: { indexability: 'noindex', noindex: true },
    })
    pages.push(htmlPage(u('/p6')))
    pages[5] = htmlPage(u('/p5'), { links: [link(u('/p6'))] })

    const graph = buildLinkGraph(pages, HOME)
    expect(graph.depth.get(u('/p3'))).toBe(3)
    expect(graph.depth.get(u('/p4'))).toBe(4)
    // /p3 is exactly at the limit; /p4 is deep but noindex.
    expect(graph.deep).toEqual([
      { url: u('/p6'), depth: 6 },
      { url: u('/p5'), depth: 5 },
    ])
  })

  it('leaves pages with no link path from the homepage without a depth', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/a'))] }),
      htmlPage(u('/a')),
      htmlPage(u('/island'), { links: [link(u('/island/child'))] }),
      htmlPage(u('/island/child')),
    ]
    const graph = buildLinkGraph(pages, HOME)
    expect(graph.depth.has(u('/island'))).toBe(false)
    expect(graph.depth.has(u('/island/child'))).toBe(false)
    // The child has an inlink, so it is unreachable but not an orphan.
    expect(graph.orphans).toEqual([u('/island')])
  })

  it('has no depths at all when the homepage was not crawled', () => {
    const pages = [
      htmlPage(u('/a'), { links: [link(u('/b'))] }),
      htmlPage(u('/b')),
    ]
    const graph = buildLinkGraph(pages, HOME)
    expect(graph.depth.size).toBe(0)
    expect(graph.inlinks.get(u('/b'))).toHaveLength(1)
  })
})

describe('buildLinkGraph: nofollow', () => {
  it('lists nofollow internal links and marks the inlink they create', () => {
    const pages = [
      htmlPage(HOME, {
        links: [
          link(u('/login'), 'Sign in', true),
          link(u('/about'), 'About', false),
        ],
      }),
      htmlPage(u('/login')),
      htmlPage(u('/about')),
    ]
    const graph = buildLinkGraph(pages, HOME)

    expect(graph.nofollow).toEqual([
      { from: HOME, to: u('/login'), anchor: 'Sign in' },
    ])
    expect(graph.inlinks.get(u('/login'))).toEqual([
      { from: HOME, anchor: 'Sign in', nofollow: true },
    ])
    expect(graph.inlinks.get(u('/about'))).toEqual([
      { from: HOME, anchor: 'About', nofollow: false },
    ])
  })

  it('still counts a nofollow link as a way to reach the page', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/login'), 'Sign in', true)] }),
      htmlPage(u('/login')),
    ]
    const graph = buildLinkGraph(pages, HOME)
    expect(graph.orphans).toEqual([])
    expect(graph.depth.get(u('/login'))).toBe(1)
    expect(graph.internalLinks).toBe(1)
  })

  it('does not list a nofollow link whose target is broken', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/gone'), 'Gone', true)] }),
      errorPage(u('/gone'), 404),
    ]
    const graph = buildLinkGraph(pages, HOME)
    expect(graph.nofollow).toEqual([])
    expect(graph.broken).toHaveLength(1)
  })
})

describe('applyGraphToFacts', () => {
  it('copies inlink counts and depth onto each page', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/a')), link(u('/b'))] }),
      htmlPage(u('/a'), { links: [link(u('/b'))] }),
      htmlPage(u('/b')),
      htmlPage(u('/island'), { facts: { depth: 7, inlinks: 9 } }),
    ]
    applyGraphToFacts(pages, buildLinkGraph(pages, HOME))

    expect(pages.map((p) => [p.path, p.facts.inlinks, p.facts.depth])).toEqual([
      ['/', 0, 0],
      ['/a', 1, 1],
      ['/b', 2, 1],
      ['/island', 0, null],
    ])
  })
})

describe('summariseGraph', () => {
  it('totals links and issues and builds the depth histogram', () => {
    const pages = [
      htmlPage(HOME, {
        links: [
          link(u('/a')),
          link(u('/b')),
          link(u('/old'), 'Old'),
          link(u('/gone'), 'Gone'),
        ],
      }),
      htmlPage(u('/a'), { links: [link(u('/b')), link(u('/c'))] }),
      htmlPage(u('/b')),
      htmlPage(u('/c')),
      redirectPage(u('/old'), u('/c')),
      errorPage(u('/gone'), 404),
      htmlPage(u('/orphan')),
    ]
    const graph = buildLinkGraph(pages, HOME)
    const summary = summariseGraph(pages, graph)

    expect(summary.internalLinks).toBe(5) // home→a, home→b, home→c (via /old), a→b, a→c
    expect(summary.brokenTotal).toBe(1)
    expect(summary.broken).toEqual([
      { from: HOME, to: u('/gone'), anchor: 'Gone', status: 404 },
    ])
    expect(summary.redirectedTotal).toBe(1)
    expect(summary.redirected[0]).toMatchObject({
      to: u('/old'),
      finalUrl: u('/c'),
    })
    expect(summary.orphansTotal).toBe(1)
    expect(summary.orphans).toEqual([u('/orphan')])
    // depth 0: home · depth 1: /a /b /c · no path: /orphan
    expect(summary.depthHistogram).toEqual([1, 3, 0, 0, 0, 0, 0, 0, 0])
    expect(summary.maxDepth).toBe(1)
    expect(summary.unreachable).toBe(1)
    expect(summary.topLinked).toEqual([
      { url: u('/b'), inlinks: 2 },
      { url: u('/c'), inlinks: 2 },
      { url: u('/a'), inlinks: 1 },
    ])
  })

  it('puts everything eight or more clicks deep in the last bucket', () => {
    const pages = chain(10)
    const summary = summariseGraph(pages, buildLinkGraph(pages, HOME))
    expect(summary.depthHistogram).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 3])
    expect(summary.maxDepth).toBe(10)
    expect(summary.unreachable).toBe(0)
  })

  it('leaves non-indexable pages out of the histogram and the unreachable count', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/thanks'))] }),
      htmlPage(u('/thanks'), {
        facts: { indexability: 'noindex', noindex: true },
      }),
      redirectPage(u('/old'), HOME),
      errorPage(u('/gone'), 404),
    ]
    const summary = summariseGraph(pages, buildLinkGraph(pages, HOME))
    expect(summary.depthHistogram).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(summary.unreachable).toBe(0)
  })

  it('caps the stored lists but keeps the true totals', () => {
    const targets = ['/x1', '/x2', '/x3'].map(u)
    const pages = [
      htmlPage(HOME, { links: targets.map((to) => link(to)) }),
      ...targets.map((to) => errorPage(to, 404)),
      htmlPage(u('/o1')),
      htmlPage(u('/o2')),
    ]
    const summary = summariseGraph(pages, buildLinkGraph(pages, HOME), {
      broken: 2,
      redirected: 2,
      orphans: 1,
    })
    expect(summary.broken.map((l) => l.to)).toEqual([u('/x1'), u('/x2')])
    expect(summary.brokenTotal).toBe(3)
    expect(summary.orphans).toEqual([u('/o1')])
    expect(summary.orphansTotal).toBe(2)
  })

  it('keeps only the ten most linked pages', () => {
    const targets = Array.from({ length: 12 }, (_, i) =>
      u(`/t${String(i).padStart(2, '0')}`)
    )
    const pages = [
      htmlPage(HOME, { links: targets.map((to) => link(to)) }),
      htmlPage(u('/hub'), { links: [link(targets[11])] }),
      ...targets.map((to) => htmlPage(to)),
    ]
    const summary = summariseGraph(pages, buildLinkGraph(pages, HOME))
    expect(summary.topLinked).toHaveLength(10)
    expect(summary.topLinked[0]).toEqual({ url: targets[11], inlinks: 2 })
    expect(summary.topLinked[1]).toEqual({ url: targets[0], inlinks: 1 })
  })
})

describe('linkGraphChecks', () => {
  it('passes every graph check on a clean, fully crawled site', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/a')), link(u('/b'))] }),
      htmlPage(u('/a'), { links: [link(HOME)] }),
      htmlPage(u('/b')),
    ]
    const checks = linkGraphChecks(buildLinkGraph(pages, HOME), {
      ...complete,
      pagesCrawled: 3,
    })

    expect(checks.map((c) => [c.id, c.status, c.value])).toEqual([
      ['broken-internal-links', 'good', 'None found'],
      ['redirected-internal-links', 'good', 'None found'],
      ['orphan-pages', 'good', 'None found'],
      ['click-depth', 'good', 'All within 3 clicks'],
    ])
    expect(checks.every((c) => c.category === 'links')).toBe(true)
    expect(byId(checks, 'broken-internal-links')?.message).toBe(
      'No internal link between crawled pages points to an error URL'
    )
  })

  it('reports broken links as critical with one evidence row per link', () => {
    const pages = [
      htmlPage(HOME, {
        links: [link(u('/gone'), 'Old   offer\n2019'), link(u('/down'), '')],
      }),
      htmlPage(u('/blog/post'), { links: [link(u('/gone'), 'See the offer')] }),
      errorPage(u('/gone'), 404),
      errorPage(u('/down'), 0),
    ]
    const check = byId(
      linkGraphChecks(buildLinkGraph(pages, HOME), complete),
      'broken-internal-links'
    )

    expect(check).toMatchObject({
      status: 'critical',
      category: 'links',
      value: '3 broken links',
      message:
        '3 internal links on 2 pages point to 2 URLs that return an error',
      impact: 'high',
    })
    expect(check?.affected).toEqual([
      {
        path: '/',
        url: HOME,
        status: 'critical',
        value: '→ /gone (HTTP 404)',
        message: 'Link with “Old offer 2019” points to a URL that returns 404',
      },
      {
        path: '/',
        url: HOME,
        status: 'critical',
        value: '→ /down (no response)',
        message:
          'Link with no anchor text points to a URL that did not respond',
      },
      {
        path: '/blog/post',
        url: u('/blog/post'),
        status: 'critical',
        value: '→ /gone (HTTP 404)',
        message: 'Link with “See the offer” points to a URL that returns 404',
      },
    ])
  })

  it('uses singular wording for a single broken or redirected link', () => {
    const broken = [
      htmlPage(HOME, { links: [link(u('/gone'))] }),
      errorPage(u('/gone'), 404),
    ]
    expect(
      byId(
        linkGraphChecks(buildLinkGraph(broken, HOME), complete),
        'broken-internal-links'
      )?.message
    ).toBe('1 internal link on 1 page points to 1 URL that returns an error')

    const redirected = [
      htmlPage(HOME, { links: [link(u('/old'))] }),
      redirectPage(u('/old'), u('/new')),
      htmlPage(u('/new')),
    ]
    expect(
      byId(
        linkGraphChecks(buildLinkGraph(redirected, HOME), complete),
        'redirected-internal-links'
      )?.message
    ).toBe('1 internal link on 1 page points to a URL that redirects')
  })

  it('shortens a very long anchor in the evidence', () => {
    const anchor =
      'Read the complete illustrated guide to repairing vintage bicycles at home'
    const pages = [
      htmlPage(HOME, { links: [link(u('/gone'), anchor)] }),
      errorPage(u('/gone'), 404),
    ]
    const check = byId(
      linkGraphChecks(buildLinkGraph(pages, HOME), complete),
      'broken-internal-links'
    )
    // 57 characters of the anchor, then an ellipsis.
    expect(check?.affected?.[0].message).toBe(
      'Link with “Read the complete illustrated guide to repairing vintage …” points to a URL that returns 404'
    )
  })

  it('reports links to redirects as a warning showing the final destination', () => {
    const pages = [
      htmlPage(HOME, {
        links: [link(u('/old/'), 'Pricing'), link(u('/promo'), 'Promo')],
      }),
      redirectPage(u('/old/'), u('/pricing'), 301),
      redirectPage(u('/promo'), u('/pricing'), 302),
      htmlPage(u('/pricing')),
    ]
    const check = byId(
      linkGraphChecks(buildLinkGraph(pages, HOME), complete),
      'redirected-internal-links'
    )

    expect(check).toMatchObject({
      status: 'warning',
      value: '2 links',
      message: '2 internal links on 1 page point to a URL that redirects',
      impact: 'low',
    })
    expect(check?.affected).toEqual([
      {
        path: '/',
        url: HOME,
        status: 'warning',
        value: '→ /old ⇒ /pricing',
        message: 'Link with “Pricing” goes through a 301 redirect',
      },
      {
        path: '/',
        url: HOME,
        status: 'warning',
        value: '→ /promo ⇒ /pricing',
        message: 'Link with “Promo” goes through a 302 redirect',
      },
    ])
  })

  it('warns about orphan pages and says how they were found', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/a'))] }),
      htmlPage(u('/a')),
      htmlPage(u('/landing'), { facts: { inSitemap: true } }),
    ]
    const graph = buildLinkGraph(pages, HOME)

    const linked = byId(
      linkGraphChecks(graph, { ...complete, pagesCrawled: 3 }),
      'orphan-pages'
    )
    expect(linked).toMatchObject({
      status: 'warning',
      value: '1 orphan page',
      message: '1 indexable page has no internal link from any crawled page.',
    })
    expect(linked?.affected).toEqual([
      {
        path: '/landing',
        url: u('/landing'),
        status: 'warning',
        value: '0 internal links in',
        message: 'No crawled page links to it',
      },
    ])

    const seeded = byId(
      linkGraphChecks(graph, {
        crawlComplete: true,
        sitemapSeeded: true,
        pagesCrawled: 3,
      }),
      'orphan-pages'
    )
    expect(seeded?.affected?.[0].message).toBe(
      'Found through the XML sitemap; no crawled page links to it'
    )
  })

  it('keeps the orphan warning on a capped crawl but adds the caveat', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/a'))] }),
      htmlPage(u('/a')),
      htmlPage(u('/landing')),
      htmlPage(u('/landing-2')),
    ]
    const check = byId(
      linkGraphChecks(buildLinkGraph(pages, HOME), {
        crawlComplete: false,
        sitemapSeeded: true,
        pagesCrawled: 4,
      }),
      'orphan-pages'
    )
    expect(check?.status).toBe('warning')
    expect(check?.value).toBe('2 orphan pages')
    expect(check?.message).toBe(
      '2 indexable pages have no internal link from any crawled page. The crawl stopped at the plan cap, so links from uncrawled pages are not counted.'
    )
  })

  it('notes the plan cap on the passing verdicts of a capped crawl', () => {
    const pages = [
      htmlPage(HOME, { links: [link(u('/a'))] }),
      htmlPage(u('/a')),
    ]
    const checks = linkGraphChecks(buildLinkGraph(pages, HOME), {
      crawlComplete: false,
      sitemapSeeded: false,
      pagesCrawled: 2,
    })
    expect(byId(checks, 'broken-internal-links')?.message).toBe(
      'No internal link between crawled pages points to an error URL (crawl stopped at the plan cap)'
    )
    expect(byId(checks, 'orphan-pages')).toMatchObject({
      status: 'good',
      message:
        'Every crawled indexable page has at least one internal link pointing to it (crawl stopped at the plan cap)',
    })
  })

  it('skips the orphan and depth checks when only one page was crawled', () => {
    const pages = [htmlPage(HOME)]
    const checks = linkGraphChecks(buildLinkGraph(pages, HOME), {
      ...complete,
      pagesCrawled: 1,
    })
    expect(checks.map((c) => c.id)).toEqual([
      'broken-internal-links',
      'redirected-internal-links',
    ])
  })

  it('warns about pages more than three clicks from the homepage', () => {
    const pages = chain(5)
    const check = byId(
      linkGraphChecks(buildLinkGraph(pages, HOME), {
        ...complete,
        pagesCrawled: 6,
      }),
      'click-depth'
    )
    expect(check).toMatchObject({
      status: 'warning',
      value: '2 pages deeper than 3 clicks',
      message:
        '2 indexable pages are more than 3 clicks from the homepage (deepest: 5)',
    })
    expect(check?.affected).toEqual([
      {
        path: '/p5',
        url: u('/p5'),
        status: 'warning',
        value: '5 clicks from the homepage',
        message: 'Shortest link path from the homepage is 5 clicks',
      },
      {
        path: '/p4',
        url: u('/p4'),
        status: 'warning',
        value: '4 clicks from the homepage',
        message: 'Shortest link path from the homepage is 4 clicks',
      },
    ])
  })

  it('adds a nofollow check only when nofollow internal links exist', () => {
    const pages = [
      htmlPage(HOME, {
        links: [link(u('/login?next=/'), 'Sign in', true), link(u('/a'))],
      }),
      htmlPage(u('/login?next=/')),
      htmlPage(u('/a')),
    ]
    const check = byId(
      linkGraphChecks(buildLinkGraph(pages, HOME), complete),
      'nofollow-internal-links'
    )
    expect(check).toMatchObject({
      status: 'warning',
      category: 'links',
      value: '1 link',
      message: '1 internal link uses rel="nofollow"',
    })
    expect(check?.affected).toEqual([
      {
        path: '/',
        url: HOME,
        status: 'warning',
        value: '→ /login?next=/',
        message: 'Link with “Sign in” carries rel="nofollow"',
      },
    ])

    const clean = [
      htmlPage(HOME, { links: [link(u('/a'))] }),
      htmlPage(u('/a')),
    ]
    expect(
      byId(
        linkGraphChecks(buildLinkGraph(clean, HOME), complete),
        'nofollow-internal-links'
      )
    ).toBeUndefined()
  })
})
