import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_DECLARED_SITEMAPS } from '@/lib/crawl-limits'
import { runDomainChecks } from '@/lib/domain-checks'
import { analysePage } from '@/lib/page-analysis'
import type { ScanOptions } from '@/lib/report-types'
import {
  crawlIsDone,
  crawlTick,
  finalizeReport,
  startCrawl,
  type CrawlSession,
  type SEOReport,
} from '@/lib/scanner'

// One page in these tests makes the analyser throw, the way a hostile
// document can; every other page goes through the real analyser.
vi.mock('@/lib/page-analysis', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/page-analysis')>()
  return {
    ...actual,
    analysePage: (...args: Parameters<typeof actual.analysePage>) => {
      if (args[1].includes('ANALYSER-BOOM')) {
        throw new RangeError('Maximum call stack size exceeded')
      }
      return actual.analysePage(...args)
    },
  }
})

const ORIGIN = 'https://example.com'

function html(title: string, body = '') {
  return `<!DOCTYPE html><html lang="en"><head>
<meta charset="utf-8">
<title>${title}</title>
</head><body>
<h1>${title}</h1>
<p>Fixture body copy with enough words for the page to count as a real document in the crawl.</p>
${body}
</body></html>`
}

function links(...hrefs: string[]) {
  return hrefs.map((href) => `<a href="${href}">Go to ${href}</a>`).join('\n')
}

type Reply =
  | { status: 200; body: string; type?: string }
  | { status: 301; location: string }
  | { status: 404 | 429 | 503 }

type Route = Reply | ((hit: number) => Reply)

/** An in-memory site keyed by path. Records every request in order. */
function serve(routes: Record<string, Route>) {
  const requested: string[] = []
  const hits = new Map<string, number>()
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    const path = url.pathname
    requested.push(path)
    const hit = (hits.get(path) ?? 0) + 1
    hits.set(path, hit)
    const route = routes[path] ?? { status: 404 }
    const reply = typeof route === 'function' ? route(hit) : route
    if (reply.status === 200) {
      const type =
        reply.type ??
        (path.endsWith('.xml')
          ? 'application/xml'
          : path.endsWith('.txt')
            ? 'text/plain'
            : 'text/html')
      return {
        ok: true,
        status: 200,
        url: url.href,
        text: async () => reply.body,
        headers: new Headers({ 'content-type': type }),
      }
    }
    return {
      ok: false,
      status: reply.status,
      url: url.href,
      text: async () => '',
      headers: new Headers(
        reply.status === 301 ? { location: reply.location } : {}
      ),
    }
  })
  return {
    requested,
    count: (path: string) => requested.filter((p) => p === path).length,
  }
}

async function crawl(
  pagesPerTick = 10
): Promise<{ report: SEOReport; session: CrawlSession }> {
  let session = await startCrawl(ORIGIN, {
    maxPages: 30,
    fetchRetries: 0,
    politenessDelayMs: 0,
  })
  let guard = 0
  while (!crawlIsDone(session) && guard++ < 60) {
    // A scan is stored between ticks, so only what survives JSON carries over.
    session = JSON.parse(JSON.stringify(session)) as CrawlSession
    session = await crawlTick(session, pagesPerTick)
  }
  return { report: finalizeReport(session, {}), session }
}

function sitemap(paths: string[]) {
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths
    .map((path) => `<url><loc>${ORIGIN}${path}</loc></url>`)
    .join('')}</urlset>`
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('crawl: a page reached through a redirect', () => {
  it('is fetched and recorded once, even when a later tick finds a direct link to it', async () => {
    const site = serve({
      '/': {
        status: 200,
        body: html('Home', links('/old', '/a1', '/a2', '/a3')),
      },
      '/old': { status: 301, location: `${ORIGIN}/new` },
      '/new': { status: 200, body: html('The new page') },
      '/a1': { status: 200, body: html('First article') },
      '/a2': { status: 200, body: html('Second article') },
      '/a3': { status: 200, body: html('Third article', links('/new')) },
    })

    // Two pages a tick: /old (and so /new) is handled several ticks before
    // /a3, the page that links to /new directly.
    const { report } = await crawl(2)

    expect(site.count('/new')).toBe(1)
    expect(report.pageAnalysis.filter((p) => p.path === '/new')).toHaveLength(1)
    expect(report.pagesScanned).toBe(6)
  })
})

describe('crawl: relative links on a trailing-slash page', () => {
  const pages: Record<string, Route> = {
    '/blog/': { status: 200, body: html('The blog', links('post-1')) },
    '/blog/post-1': { status: 200, body: html('The first post') },
  }

  it('resolves them against the address the page was served from, not its record key', () => {
    const page = analysePage(
      `${ORIGIN}/blog`,
      html('The blog', links('post-1', '../about')),
      { 'content-type': 'text/html' },
      new URL(ORIGIN),
      `${ORIGIN}/blog/`
    )

    expect(page.url).toBe(`${ORIGIN}/blog`)
    expect(page.links.map((link) => link.to)).toEqual([
      `${ORIGIN}/blog/post-1`,
      `${ORIGIN}/about`,
    ])
  })

  it('resolves a relative canonical the same way', () => {
    const page = analysePage(
      `${ORIGIN}/blog`,
      html('The blog').replace(
        '</head>',
        '<link rel="canonical" href="./"></head>'
      ),
      { 'content-type': 'text/html' },
      new URL(ORIGIN),
      `${ORIGIN}/blog/`
    )

    expect(page.facts.canonical).toBe(`${ORIGIN}/blog/`)
  })

  it('resolves them against the directory when the server redirects to the slash URL', async () => {
    const site = serve({
      '/': { status: 200, body: html('Home', links('/blog/')) },
      '/blog': { status: 301, location: `${ORIGIN}/blog/` },
      ...pages,
    })

    const { report } = await crawl()

    expect(site.requested).toContain('/blog/post-1')
    expect(site.requested).not.toContain('/post-1')
    expect(report.links?.brokenTotal).toBe(0)
  })
})

describe('crawl: a site that rate-limits the crawler', () => {
  it('tries a throttled page again later instead of recording it as broken', async () => {
    const site = serve({
      '/': { status: 200, body: html('Home', links('/busy')) },
      '/busy': (hit) =>
        hit <= 2
          ? { status: 429 }
          : { status: 200, body: html('A page behind a rate limiter') },
    })

    const { report } = await crawl()

    expect(site.count('/busy')).toBe(3)
    const busy = report.pageAnalysis.filter((p) => p.path === '/busy')
    expect(busy).toHaveLength(1)
    expect(busy[0]?.facts?.status).toBe(200)
    expect(busy[0]?.facts?.indexability).toBe('indexable')
    expect(report.links?.brokenTotal).toBe(0)
  }, 15_000)

  it('gives up after a few tries and says the page was not audited, without calling links to it broken', async () => {
    const site = serve({
      '/': { status: 200, body: html('Home', links('/always')) },
      '/always': { status: 429 },
    })

    const { report, session } = await crawl()

    // First attempt plus two retries, then the crawl finishes.
    expect(site.count('/always')).toBe(3)
    expect(crawlIsDone(session)).toBe(true)

    const page = report.pageAnalysis.find((p) => p.path === '/always')
    expect(page?.facts?.status).toBe(429)
    expect(report.links?.brokenTotal).toBe(0)
    const broken = report.aggregatedChecks.find(
      (c) => c.id === 'broken-internal-links'
    )
    expect(broken?.status ?? 'good').toBe('good')

    const status = report.aggregatedChecks.find((c) => c.id === 'http-status')
    const row = status?.pageBreakdown?.find((p) => p.path === '/always')
    expect(row?.status).toBe('warning')
    expect(row?.message).toMatch(/rate-limited/i)
  }, 15_000)
})

describe('crawl: a page the analyser cannot handle', () => {
  it('becomes one flagged record and the rest of the scan carries on', async () => {
    serve({
      '/': { status: 200, body: html('Home', links('/boom', '/fine')) },
      '/boom': { status: 200, body: html('Hostile page', 'ANALYSER-BOOM') },
      '/fine': { status: 200, body: html('An ordinary page') },
    })

    const { report, session } = await crawl()

    expect(crawlIsDone(session)).toBe(true)
    expect(report.pageAnalysis.map((p) => p.path).sort()).toEqual([
      '/',
      '/boom',
      '/fine',
    ])
    const failed = report.aggregatedChecks.find((c) => c.id === 'fetch-error')
    expect(failed?.pageBreakdown).toEqual([
      expect.objectContaining({
        path: '/boom',
        value: 'Could not be analysed',
        message: expect.stringContaining('Maximum call stack size exceeded'),
      }),
    ])
    // It is not a dead link: the page answered 200.
    expect(report.links?.brokenTotal).toBe(0)
    expect(
      report.pageAnalysis.find((p) => p.path === '/fine')?.facts?.indexability
    ).toBe('indexable')
  })
})

describe('sitemap discovery is bounded', () => {
  const opts: Required<ScanOptions> = {
    maxPages: 50,
    fetchTimeoutMs: 2_000,
    stripTrackingParams: true,
    userAgent: 'SeoBoostBot-test',
    politenessDelayMs: 0,
    fetchRetries: 0,
    concurrency: 4,
    externalLinkSample: 0,
  }

  function robotsWith(count: number) {
    const lines = Array.from(
      { length: count },
      (_, i) => `Sitemap: ${ORIGIN}/sm-${i}.xml`
    )
    return `User-agent: *\nAllow: /\n${lines.join('\n')}`
  }

  function sitemapFiles(count: number, locsEach: number) {
    const routes: Record<string, Route> = {}
    for (let i = 0; i < count; i++) {
      routes[`/sm-${i}.xml`] = {
        status: 200,
        body: sitemap(
          Array.from({ length: locsEach }, (_, n) => `/s${i}/page-${n}`)
        ),
      }
    }
    return routes
  }

  const sitemapRequests = (requested: string[]) =>
    requested.filter((path) => /^\/sm-\d+\.xml$/.test(path))

  it('reads a limited number of the sitemaps robots.txt declares', async () => {
    const site = serve({
      '/': { status: 200, body: html('Home') },
      '/robots.txt': { status: 200, body: robotsWith(200) },
      ...sitemapFiles(200, 3),
    })

    const { sitemap: found } = await runDomainChecks(ORIGIN, opts)

    expect(sitemapRequests(site.requested)).toHaveLength(MAX_DECLARED_SITEMAPS)
    expect(found.files).toHaveLength(MAX_DECLARED_SITEMAPS)
    expect(found.truncated).toBe(true)
  })

  it('stops fetching sitemaps once it has all the URLs it will keep', async () => {
    const site = serve({
      '/': { status: 200, body: html('Home') },
      '/robots.txt': { status: 200, body: robotsWith(8) },
      ...sitemapFiles(8, 2000),
    })

    const { sitemap: found } = await runDomainChecks(ORIGIN, opts)

    expect(sitemapRequests(site.requested)).toEqual(['/sm-0.xml'])
    expect(found.locs).toHaveLength(2000)
    expect(found.truncated).toBe(true)
  })

  it('stops when discovery has used its time allowance', async () => {
    // Every sitemap request "takes" 20 seconds on this clock.
    let now = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const site = serve({
      '/': { status: 200, body: html('Home') },
      '/robots.txt': { status: 200, body: robotsWith(8) },
      ...Object.fromEntries(
        Object.entries(sitemapFiles(8, 3)).map(([path, route]) => [
          path,
          () => {
            now += 20_000
            return route as Reply
          },
        ])
      ),
    })

    const { sitemap: found } = await runDomainChecks(ORIGIN, opts)

    expect(sitemapRequests(site.requested)).toEqual(['/sm-0.xml', '/sm-1.xml'])
    expect(found.truncated).toBe(true)
  })
})
