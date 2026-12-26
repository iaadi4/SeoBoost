import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  crawlIsDone,
  crawlTick,
  finalizeReport,
  ScanError,
  startCrawl,
  type SEOReport,
} from '@/lib/scanner'

const ORIGIN = 'https://example.com'

function html(opts: {
  title?: string
  links?: string[]
  robots?: string
  description?: string
}) {
  const title = opts.title ?? 'A clear page title for the fixture'
  return `<!DOCTYPE html><html lang="en"><head>
<meta charset="utf-8">
<title>${title}</title>
${opts.description ? `<meta name="description" content="${opts.description}">` : ''}
${opts.robots ? `<meta name="robots" content="${opts.robots}">` : ''}
</head><body>
<h1>${title}</h1>
<p>Fixture body copy with enough words for the page to count as a real document in the crawl.</p>
${(opts.links ?? []).map((href) => `<a href="${href}">Go to ${href}</a>`).join('\n')}
</body></html>`
}

type Route =
  | { status: 200; body: string; type?: string }
  | { status: 301 | 302; location: string }
  | { status: 404 | 410 | 500 }

/** An in-memory site. Records what was requested and how many requests overlapped. */
function serve(routes: Record<string, Route>, delayMs = 0) {
  const requested: string[] = []
  let inFlight = 0
  let peak = 0
  let pagesInFlight = 0
  let pagePeak = 0
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    const path = url.origin === ORIGIN ? url.pathname : url.href
    requested.push(path)
    // Start-up files are fetched before the crawl proper; pages are counted apart.
    const isPage = !/\.(txt|xml)$/.test(url.pathname)
    inFlight++
    peak = Math.max(peak, inFlight)
    if (isPage) pagePeak = Math.max(pagePeak, ++pagesInFlight)
    if (delayMs > 0)
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    inFlight--
    if (isPage) pagesInFlight--
    const route = routes[path] ?? { status: 404 }
    if (route.status === 200) {
      const type =
        route.type ??
        (path.endsWith('.xml')
          ? 'application/xml'
          : path.endsWith('.txt')
            ? 'text/plain'
            : 'text/html')
      return {
        ok: true,
        status: 200,
        url: url.href,
        text: async () => route.body,
        headers: new Headers({ 'content-type': type }),
      }
    }
    if (route.status === 301 || route.status === 302) {
      return {
        ok: false,
        status: route.status,
        url: url.href,
        text: async () => '',
        headers: new Headers({ location: route.location }),
      }
    }
    return {
      ok: false,
      status: route.status,
      url: url.href,
      text: async () => '',
      headers: new Headers(),
    }
  })
  return {
    requested,
    peak: () => peak,
    pagePeak: () => pagePeak,
    resetPagePeak: () => {
      pagePeak = 0
    },
  }
}

async function crawl(
  maxPages = 20,
  extra: Record<string, unknown> = {}
): Promise<SEOReport> {
  let session = await startCrawl(ORIGIN, {
    maxPages,
    fetchRetries: 0,
    politenessDelayMs: 0,
    ...extra,
  })
  let guard = 0
  while (!crawlIsDone(session) && guard++ < 50)
    session = await crawlTick(session, 10)
  return finalizeReport(session, {})
}

function sitemap(paths: string[]) {
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths
    .map((path) => `<url><loc>${ORIGIN}${path}</loc></url>`)
    .join('')}</urlset>`
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('crawl: link graph from a small site', () => {
  const routes: Record<string, Route> = {
    '/': { status: 200, body: html({ links: ['/about', '/gone', '/old'] }) },
    '/about': {
      status: 200,
      body: html({ title: 'About the fixture company', links: ['/'] }),
    },
    '/old': { status: 301, location: `${ORIGIN}/about` },
    '/gone': { status: 404 },
    '/island': {
      status: 200,
      body: html({ title: 'A page nothing links to' }),
    },
    '/robots.txt': {
      status: 200,
      body: `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml`,
    },
    '/sitemap.xml': { status: 200, body: sitemap(['/', '/about', '/island']) },
  }

  it('names the page a broken link sits on', async () => {
    serve(routes)
    const report = await crawl()
    expect(report.links?.brokenTotal).toBe(1)
    expect(report.links?.broken[0]).toMatchObject({
      from: `${ORIGIN}/`,
      to: `${ORIGIN}/gone`,
      status: 404,
    })
    const check = report.aggregatedChecks.find(
      (c) => c.id === 'broken-internal-links'
    )
    expect(check?.status).not.toBe('good')
  })

  it('reports an internal link that goes through a redirect, with where it ends up', async () => {
    serve(routes)
    const report = await crawl()
    expect(report.links?.redirected).toEqual([
      expect.objectContaining({
        from: `${ORIGIN}/`,
        to: `${ORIGIN}/old`,
        finalUrl: `${ORIGIN}/about`,
      }),
    ])
  })

  it('finds a page that is in the sitemap but has no internal links', async () => {
    serve(routes)
    const report = await crawl()
    expect(report.links?.orphans).toEqual([`${ORIGIN}/island`])
  })

  it('records redirects and errors as crawled URLs instead of dropping them', async () => {
    serve(routes)
    const report = await crawl()
    const byPath = new Map(report.pageAnalysis.map((page) => [page.path, page]))
    expect(byPath.get('/old')?.facts?.indexability).toBe('redirect')
    expect(byPath.get('/gone')?.facts?.status).toBe(404)
    expect(report.indexability?.indexable).toBe(3)
    expect(report.version).toBe(3)
  })

  it('measures click depth from the homepage', async () => {
    serve(routes)
    const report = await crawl()
    const byPath = new Map(report.pageAnalysis.map((page) => [page.path, page]))
    expect(byPath.get('/')?.facts?.depth).toBe(0)
    expect(byPath.get('/about')?.facts?.depth).toBe(1)
    // Reached only through the sitemap, so there is no click path to it.
    expect(byPath.get('/island')?.facts?.depth ?? null).toBeNull()
  })
})

describe('crawl: robots.txt', () => {
  it('never fetches a disallowed URL and reports it as skipped', async () => {
    const site = serve({
      '/': { status: 200, body: html({ links: ['/private/report', '/open'] }) },
      '/open': {
        status: 200,
        body: html({ title: 'An open page in the fixture' }),
      },
      '/private/report': {
        status: 200,
        body: html({ title: 'Should never be read' }),
      },
      '/robots.txt': {
        status: 200,
        body: 'User-agent: *\nDisallow: /private/',
      },
    })
    const report = await crawl()
    expect(site.requested).not.toContain('/private/report')
    expect(report.coverage?.blockedByRobots).toBe(1)
    expect(report.pageAnalysis.some((page) => page.path === '/open')).toBe(true)
  })

  it('obeys rules addressed to SeoBoostBot over the wildcard group', async () => {
    const site = serve({
      '/': { status: 200, body: html({ links: ['/members', '/open'] }) },
      '/open': {
        status: 200,
        body: html({ title: 'An open page in the fixture' }),
      },
      '/members': {
        status: 200,
        body: html({ title: 'Members only fixture page' }),
      },
      '/robots.txt': {
        status: 200,
        body: 'User-agent: *\nAllow: /\n\nUser-agent: SeoBoostBot\nDisallow: /members',
      },
    })
    await crawl()
    expect(site.requested).not.toContain('/members')
    expect(site.requested).toContain('/open')
  })
})

describe('crawl: politeness', () => {
  it('never has more than four requests in flight, from the first request to the last', async () => {
    const links = Array.from({ length: 14 }, (_, index) => `/p${index}`)
    const routes: Record<string, Route> = {
      '/': { status: 200, body: html({ links }) },
    }
    for (const link of links) {
      routes[link] = {
        status: 200,
        body: html({ title: `Fixture page number ${link.slice(2)}` }),
      }
    }
    const site = serve(routes, 8)
    const report = await crawl(20)
    expect(report.pagesScanned).toBe(15)
    expect(site.peak()).toBeGreaterThan(1)
    expect(site.peak()).toBeLessThanOrEqual(4)
  })

  it('stops at the page limit and says so', async () => {
    const links = Array.from({ length: 12 }, (_, index) => `/p${index}`)
    const routes: Record<string, Route> = {
      '/': { status: 200, body: html({ links }) },
    }
    for (const link of links) routes[link] = { status: 200, body: html({}) }
    serve(routes)
    const report = await crawl(5)
    expect(report.pagesScanned).toBe(5)
    expect(report.coverage?.stopReason).toBe('cap')
    expect(report.coverage?.discovered).toBeGreaterThan(5)
  })
})

describe('crawl: Crawl-delay', () => {
  const pages: Record<string, Route> = {
    '/': { status: 200, body: html({ links: ['/a', '/b'] }) },
    '/a': {
      status: 200,
      body: html({ title: 'Fixture page A for the delay test' }),
    },
    '/b': {
      status: 200,
      body: html({ title: 'Fixture page B for the delay test' }),
    },
  }
  const quick = { maxPages: 3, fetchRetries: 0, politenessDelayMs: 0 }

  it('fetches one page at a time when robots.txt sets a Crawl-delay', async () => {
    const site = serve(
      {
        ...pages,
        '/robots.txt': { status: 200, body: 'User-agent: *\nCrawl-delay: 10' },
      },
      5
    )
    let session = await startCrawl(ORIGIN, quick)
    expect(session.throttled).toBe(true)
    const before = site.requested.length
    site.resetPagePeak()
    while (!crawlIsDone(session)) session = await crawlTick(session, 10)
    expect(finalizeReport(session, {}).pagesScanned).toBe(3)
    // The three pages were requested one after another, never overlapping.
    expect(site.requested.slice(before)).toEqual(['/', '/a', '/b'])
    expect(site.pagePeak()).toBe(1)
  }, 15_000)

  it('obeys a Crawl-delay addressed to SeoBoostBot, not one addressed to another bot', async () => {
    serve({
      ...pages,
      '/robots.txt': {
        status: 200,
        body: 'User-agent: *\nAllow: /\n\nUser-agent: SeoBoostBot\nCrawl-delay: 2',
      },
    })
    expect((await startCrawl(ORIGIN, quick)).throttled).toBe(true)

    serve({
      ...pages,
      '/robots.txt': {
        status: 200,
        body: 'User-agent: *\nAllow: /\n\nUser-agent: bingbot\nCrawl-delay: 2',
      },
    })
    expect((await startCrawl(ORIGIN, quick)).throttled).toBeUndefined()
  })

  it('crawls at full speed when no Crawl-delay is set', async () => {
    serve({
      ...pages,
      '/robots.txt': { status: 200, body: 'User-agent: *\nAllow: /' },
    })
    expect((await startCrawl(ORIGIN, quick)).throttled).toBeUndefined()
  })
})

describe('crawl: noindex is judged in context', () => {
  it('treats noindex on a utility page as intentional and does not grade its search appearance', async () => {
    serve({
      '/': {
        status: 200,
        body: html({
          links: ['/thank-you'],
          description:
            'A description that is long enough to pass the length check comfortably.',
        }),
      },
      '/thank-you': {
        status: 200,
        body: html({ title: 'Thanks for your order', robots: 'noindex' }),
      },
    })
    const report = await crawl()
    const robots = report.aggregatedChecks.find((c) => c.id === 'meta-robots')
    expect(robots?.status).toBe('good')
    // /thank-you has no meta description, but a noindex page is never a search result.
    const description = report.aggregatedChecks.find(
      (c) => c.id === 'description'
    )
    expect(
      description?.pageBreakdown?.some((row) => row.path === '/thank-you') ??
        false
    ).toBe(false)
    expect(report.indexability?.noindex).toBe(1)
  })

  it('treats a noindex homepage as an error and caps the score', async () => {
    serve({
      '/': {
        status: 200,
        body: html({ robots: 'noindex', links: ['/about'] }),
      },
      '/about': {
        status: 200,
        body: html({ title: 'About the fixture company' }),
      },
    })
    const report = await crawl()
    const robots = report.aggregatedChecks.find((c) => c.id === 'meta-robots')
    expect(robots?.status).toBe('critical')
    expect(report.summary.score).toBeLessThanOrEqual(40)
    expect(report.summary.scoreCap).toBeDefined()
  })

  it('flags noindex on a page the sitemap asks search engines to index', async () => {
    serve({
      '/': { status: 200, body: html({ links: ['/pricing'] }) },
      '/pricing': {
        status: 200,
        body: html({ title: 'Pricing for the fixture', robots: 'noindex' }),
      },
      '/robots.txt': {
        status: 200,
        body: `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml`,
      },
      '/sitemap.xml': { status: 200, body: sitemap(['/', '/pricing']) },
    })
    const report = await crawl()
    const robots = report.aggregatedChecks.find((c) => c.id === 'meta-robots')
    expect(robots?.status).toBe('critical')
    const inSitemap = report.aggregatedChecks.find(
      (c) => c.id === 'sitemap-errors'
    )
    expect(inSitemap?.status).not.toBe('good')
  })
})

describe('crawl: titles', () => {
  it('scores a present-but-long title as a minor length note, not a missing title', async () => {
    serve({
      '/': {
        status: 200,
        body: html({
          title:
            'An extremely long page title that keeps going well past the point where a search result would cut it off',
        }),
      },
    })
    const report = await crawl()
    expect(report.aggregatedChecks.find((c) => c.id === 'title')?.status).toBe(
      'good'
    )
    const length = report.aggregatedChecks.find((c) => c.id === 'title-length')
    expect(length?.status).toBe('warning')
    expect(length?.tier).toBe('notice')
  })
})

describe('crawl: refuses internal targets', () => {
  it.each([
    'http://127.0.0.1',
    'http://localhost:3000',
    'http://169.254.169.254/latest/meta-data',
    'http://10.0.0.5',
  ])('will not start a crawl of %s', async (target) => {
    const site = serve({})
    await expect(startCrawl(target, { maxPages: 5 })).rejects.toMatchObject({
      name: 'ScanError',
      code: 'INVALID_URL',
    })
    await expect(startCrawl(target, { maxPages: 5 })).rejects.toBeInstanceOf(
      ScanError
    )
    expect(site.requested).toEqual([])
  })

  it('does not follow a redirect from a public page to an internal address', async () => {
    const site = serve({
      '/': { status: 200, body: html({ links: ['/hop'] }) },
      '/hop': {
        status: 302,
        location: 'http://169.254.169.254/latest/meta-data',
      },
    })
    await crawl()
    expect(
      site.requested.some((entry) => entry.includes('169.254.169.254'))
    ).toBe(false)
  })
})
