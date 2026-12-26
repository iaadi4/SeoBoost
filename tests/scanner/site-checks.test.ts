import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  CheckResult,
  CrawledPage,
  HreflangEntry,
} from '@/lib/report-types'
import {
  canonicalTargetCheck,
  duplicateContentCheck,
  hreflangReciprocityCheck,
  sitemapChecks,
  type SitemapContext,
} from '@/lib/site-checks'
import {
  errorPage,
  htmlPage,
  nonHtmlPage,
  redirectPage,
  SITE,
} from '@/tests/helpers/crawl'

const HOME = `${SITE}/`
const u = (path: string) => `${SITE}${path}`

function sitemap(
  urls: string[],
  overrides: Partial<SitemapContext> = {}
): SitemapContext {
  return {
    found: true,
    urls: new Set(urls),
    truncated: false,
    lastmods: [],
    crawlComplete: true,
    ...overrides,
  }
}

function byId(checks: CheckResult[], id: string): CheckResult | undefined {
  return checks.find((check) => check.id === id)
}

describe('sitemapChecks: when there is nothing to compare', () => {
  const pages = [htmlPage(HOME)]

  it('emits nothing without a sitemap', () => {
    expect(sitemapChecks(pages, sitemap([HOME], { found: false }))).toEqual([])
  })

  it('emits nothing for a sitemap that lists no URLs', () => {
    expect(sitemapChecks(pages, sitemap([]))).toEqual([])
  })
})

describe('sitemapChecks: non-indexable sitemap entries', () => {
  it('flags listed URLs that redirect, error, are noindex or canonicalise elsewhere', () => {
    const pages = [
      htmlPage(HOME),
      redirectPage(u('/old'), u('/new/'), 301),
      errorPage(u('/gone'), 404),
      errorPage(u('/down'), 0),
      htmlPage(u('/thanks'), {
        facts: { indexability: 'noindex', noindex: true },
      }),
      htmlPage(u('/shoes?sort=price'), {
        facts: { indexability: 'canonicalised', canonical: u('/shoes') },
      }),
      nonHtmlPage(u('/brochure.pdf')),
    ]
    const check = byId(
      sitemapChecks(pages, sitemap(pages.map((p) => p.url))),
      'sitemap-errors'
    )

    expect(check).toMatchObject({
      label: 'Non-indexable URLs in sitemap',
      category: 'domain',
      status: 'critical',
      value: '5 of 7 checked',
      message:
        '5 sitemap URLs cannot be indexed as listed (errors, redirects, noindex, or a canonical pointing elsewhere)',
      impact: 'high',
    })
    expect(check?.affected).toEqual([
      {
        path: '/old',
        url: u('/old'),
        status: 'warning',
        value: 'redirects',
        message: 'Listed in the sitemap but redirects to /new',
      },
      {
        path: '/gone',
        url: u('/gone'),
        status: 'critical',
        value: '4xx error',
        message: 'Listed in the sitemap but returns a 4xx error (HTTP 404)',
      },
      {
        path: '/down',
        url: u('/down'),
        status: 'critical',
        value: 'did not respond',
        message: 'Listed in the sitemap but did not respond',
      },
      {
        path: '/thanks',
        url: u('/thanks'),
        status: 'warning',
        value: 'noindex',
        message: 'Listed in the sitemap but is noindex (HTTP 200)',
      },
      {
        path: '/shoes?sort=price',
        url: u('/shoes?sort=price'),
        status: 'warning',
        value: 'canonical points elsewhere',
        message: 'Listed in the sitemap but its canonical is /shoes',
      },
    ])
  })

  it('is only a warning when no listed URL actually errors', () => {
    const pages = [
      htmlPage(HOME),
      redirectPage(u('/old'), u('/new')),
      htmlPage(u('/thanks'), {
        facts: { indexability: 'noindex', noindex: true },
      }),
    ]
    const check = byId(
      sitemapChecks(pages, sitemap(pages.map((p) => p.url))),
      'sitemap-errors'
    )
    expect(check).toMatchObject({
      status: 'warning',
      value: '2 of 3 checked',
      impact: 'medium',
    })
  })

  it('treats a 5xx sitemap entry as critical', () => {
    const pages = [htmlPage(HOME), errorPage(u('/crash'), 502)]
    const check = byId(
      sitemapChecks(pages, sitemap(pages.map((p) => p.url))),
      'sitemap-errors'
    )
    expect(check?.status).toBe('critical')
    expect(check?.affected?.[0]).toMatchObject({
      status: 'critical',
      value: '5xx error',
      message: 'Listed in the sitemap but returns a 5xx error (HTTP 502)',
    })
  })

  it('ignores broken pages the sitemap does not list', () => {
    const pages = [
      htmlPage(HOME),
      htmlPage(u('/a')),
      errorPage(u('/gone'), 404),
    ]
    const check = byId(
      sitemapChecks(pages, sitemap([HOME, u('/a')])),
      'sitemap-errors'
    )
    expect(check).toMatchObject({
      status: 'good',
      value: '2 checked, all indexable',
      message: 'All 2 crawled sitemap URLs return 200 and are indexable',
    })
  })

  it('says nothing about sitemap entries when none of them were crawled', () => {
    const pages = [htmlPage(HOME)]
    const checks = sitemapChecks(pages, sitemap([u('/never-crawled')]))
    expect(byId(checks, 'sitemap-errors')).toBeUndefined()
  })
})

describe('sitemapChecks: coverage', () => {
  it('warns about indexable pages the sitemap leaves out', () => {
    const pages = [
      htmlPage(HOME),
      htmlPage(u('/pricing')),
      htmlPage(u('/blog/launch/')),
      htmlPage(u('/thanks'), {
        facts: { indexability: 'noindex', noindex: true },
      }),
      redirectPage(u('/old'), u('/pricing')),
    ]
    const check = byId(
      sitemapChecks(pages, sitemap([HOME, u('/pricing')])),
      'sitemap-coverage'
    )

    expect(check).toMatchObject({
      label: 'Pages missing from sitemap',
      category: 'domain',
      status: 'warning',
      value: '1 of 3 indexable pages',
      message: '1 indexable page found by crawling is not in the XML sitemap',
    })
    expect(check?.affected).toEqual([
      {
        path: '/blog/launch',
        url: u('/blog/launch/'),
        status: 'warning',
        value: 'Not in sitemap',
        message:
          'Indexable page found by following links, but not listed in the XML sitemap',
      },
    ])
  })

  it('uses plural wording for several missing pages', () => {
    const pages = [htmlPage(HOME), htmlPage(u('/a')), htmlPage(u('/b'))]
    const check = byId(
      sitemapChecks(pages, sitemap([HOME])),
      'sitemap-coverage'
    )
    expect(check?.value).toBe('2 of 3 indexable pages')
    expect(check?.message).toBe(
      '2 indexable pages found by crawling are not in the XML sitemap'
    )
  })

  it('passes when every indexable page is listed', () => {
    const pages = [htmlPage(HOME), htmlPage(u('/pricing'))]
    const check = byId(
      sitemapChecks(pages, sitemap([HOME, u('/pricing')])),
      'sitemap-coverage'
    )
    expect(check).toMatchObject({
      status: 'good',
      value: 'All crawled pages listed',
      message: 'All 2 crawled indexable pages appear in the XML sitemap',
    })
  })

  it('does not judge coverage from a truncated sitemap', () => {
    const pages = [htmlPage(HOME), htmlPage(u('/not-listed'))]
    const checks = sitemapChecks(pages, sitemap([HOME], { truncated: true }))
    expect(checks.map((c) => c.id)).toEqual(['sitemap-errors'])
  })
})

describe('sitemapChecks: lastmod', () => {
  const pages = [htmlPage(HOME)]
  const lastmodCheck = (lastmods: string[]) =>
    byId(sitemapChecks(pages, sitemap([HOME], { lastmods })), 'sitemap-lastmod')

  afterEach(() => {
    vi.useRealTimers()
  })

  it('warns when every entry shares one date, whatever the time of day', () => {
    const check = lastmodCheck([
      '2026-03-01',
      '2026-03-01T08:00:00Z',
      '2026-03-01T09:30:00+00:00',
      ' 2026-03-01 ',
      '2026-03-01T23:59:59Z',
    ])
    expect(check).toMatchObject({
      label: 'Sitemap lastmod',
      category: 'domain',
      status: 'warning',
      value: 'All 5 entries: 2026-03-01',
      message: 'Every sitemap entry shares the same lastmod (2026-03-01)',
    })
  })

  it('calls out a sitemap stamped with today’s date', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
    const check = lastmodCheck(
      Array.from({ length: 6 }, () => '2026-06-15T12:00:00.000Z')
    )
    expect(check?.status).toBe('warning')
    expect(check?.value).toBe('All 6 entries: 2026-06-15')
    expect(check?.message).toBe(
      "Every sitemap entry has today's date as lastmod — it is probably generated at request time"
    )
  })

  it('passes when lastmod varies', () => {
    const check = lastmodCheck([
      '2026-01-10',
      '2026-01-10',
      '2026-02-02',
      '2026-02-28T10:00:00Z',
      '2026-02-28T18:00:00Z',
    ])
    expect(check).toMatchObject({
      status: 'good',
      value: '3 distinct dates',
      message: 'lastmod varies across 5 sitemap entries',
    })
  })

  it('needs at least five dated entries before judging', () => {
    expect(
      lastmodCheck(['2026-03-01', '2026-03-01', '2026-03-01', '2026-03-01'])
    ).toBeUndefined()
    expect(
      lastmodCheck([
        '2026-03-01',
        '2026-03-01',
        '2026-03-01',
        '2026-03-01',
        '',
        '   ',
      ])
    ).toBeUndefined()
    expect(lastmodCheck([])).toBeUndefined()
  })
})

describe('duplicateContentCheck', () => {
  const A = '00000000000000a0'
  const A_NEAR = '00000000000000a1'
  const B = 'ffffffff00000000'
  const C = '0f0f0f0f0f0f0f0f'
  /** Scrambled 64-bit fingerprints, dozens of bits apart from each other. */
  const distinct = (i: number) => {
    const half = (seed: number) =>
      (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) >>> 0)
        .toString(16)
        .padStart(8, '0')
    return half(i * 7919 + 13) + half(i * 104729 + 31)
  }
  const withHash = (path: string, simhash: string) =>
    htmlPage(u(path), { facts: { simhash } })

  it('returns nothing with fewer than two comparable pages', () => {
    expect(duplicateContentCheck([])).toBeNull()
    expect(duplicateContentCheck([withHash('/a', A)])).toBeNull()
    expect(
      duplicateContentCheck([withHash('/a', A), withHash('/short', '')])
    ).toBeNull()
  })

  it('leaves non-indexable copies out of the comparison', () => {
    const pages = [
      withHash('/a', A),
      htmlPage(u('/a?print=1'), {
        facts: {
          simhash: A,
          indexability: 'canonicalised',
          canonical: u('/a'),
        },
      }),
      htmlPage(u('/a-draft'), {
        facts: { simhash: A, indexability: 'noindex', noindex: true },
      }),
    ]
    expect(duplicateContentCheck(pages)).toBeNull()
  })

  it('passes when no two pages share their main text', () => {
    const check = duplicateContentCheck([
      withHash('/a', A),
      withHash('/b', B),
      withHash('/c', C),
    ])
    expect(check).toMatchObject({
      id: 'duplicate-content',
      category: 'content',
      status: 'good',
      value: 'No duplicates found',
      message: '3 indexable pages compared; no two share the same main text',
    })
  })

  it('warns about a pair of near-identical pages and names each one’s twin', () => {
    const check = duplicateContentCheck([
      withHash('/guide', A),
      withHash('/other', B),
      withHash('/guide-copy/', A_NEAR),
    ])
    expect(check).toMatchObject({
      status: 'warning',
      value: '2 pages in 1 group',
      message:
        '2 indexable pages share almost the same main text with another page (1 group)',
      impact: 'high',
    })
    expect(check?.affected).toEqual([
      {
        path: '/guide',
        url: u('/guide'),
        status: 'warning',
        value: 'Group 1 · 2 pages',
        message: 'Main text matches /guide-copy',
      },
      {
        path: '/guide-copy',
        url: u('/guide-copy/'),
        status: 'warning',
        value: 'Group 1 · 2 pages',
        message: 'Main text matches /guide',
      },
    ])
  })

  it('lists three twins and counts the rest for a large group', () => {
    const pages = Array.from({ length: 6 }, (_, i) =>
      withHash(`/city-${i + 1}`, A)
    )
    const check = duplicateContentCheck(pages)
    expect(check?.affected?.[0]).toMatchObject({
      path: '/city-1',
      value: 'Group 1 · 6 pages',
      message: 'Main text matches /city-2, /city-3, /city-4 and 2 more',
    })
    expect(check?.affected?.[5].message).toBe(
      'Main text matches /city-1, /city-2, /city-3 and 2 more'
    )
  })

  it('numbers groups from the largest down', () => {
    const check = duplicateContentCheck([
      withHash('/pair-1', B),
      withHash('/trio-1', A),
      withHash('/pair-2', B),
      withHash('/trio-2', A),
      withHash('/trio-3', A_NEAR),
      withHash('/unique', C),
    ])
    expect(check?.value).toBe('5 pages in 2 groups')
    expect(check?.affected?.map((row) => [row.path, row.value])).toEqual([
      ['/trio-1', 'Group 1 · 3 pages'],
      ['/trio-2', 'Group 1 · 3 pages'],
      ['/trio-3', 'Group 1 · 3 pages'],
      ['/pair-1', 'Group 2 · 2 pages'],
      ['/pair-2', 'Group 2 · 2 pages'],
    ])
  })

  it('is critical once six or more pages, at least 30% of the site, are duplicated', () => {
    const duplicates = Array.from({ length: 6 }, (_, i) =>
      withHash(`/dup-${i}`, A)
    )
    const uniques = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        withHash(`/unique-${i}`, distinct(i))
      )

    // 6 of 20 = 30%
    expect(duplicateContentCheck([...duplicates, ...uniques(14)])?.status).toBe(
      'critical'
    )
    // 6 of 21 < 30%
    expect(duplicateContentCheck([...duplicates, ...uniques(15)])?.status).toBe(
      'warning'
    )
    // 100% duplicated, but only 4 pages
    expect(duplicateContentCheck(duplicates.slice(0, 4))?.status).toBe(
      'warning'
    )
  })
})

describe('hreflangReciprocityCheck', () => {
  const EN = u('/en/')
  const DE = u('/de/')
  const FR = u('/fr/')
  const set = (...entries: Array<[string, string]>): HreflangEntry[] =>
    entries.map(([lang, href]) => ({ lang, href }))
  const localised = (
    url: string,
    hreflang: HreflangEntry[],
    extra: Partial<CrawledPage['facts']> = {}
  ) => htmlPage(url, { facts: { hreflang, ...extra } })

  it('returns nothing when no page uses hreflang', () => {
    expect(
      hreflangReciprocityCheck([htmlPage(HOME), htmlPage(u('/about'))])
    ).toBeNull()
  })

  it('passes a set whose pages all list each other and themselves', () => {
    const all = set(['en', EN], ['de', DE], ['x-default', EN])
    const check = hreflangReciprocityCheck([
      localised(EN, all),
      localised(DE, all),
      htmlPage(u('/untagged')),
    ])
    expect(check).toMatchObject({
      id: 'hreflang-reciprocity',
      category: 'meta',
      status: 'good',
      value: '2 pages checked',
      message:
        'hreflang annotations on 2 pages use valid codes and link back to each other',
    })
  })

  it('flags an alternate that does not link back', () => {
    const check = hreflangReciprocityCheck([
      localised(EN, set(['en', EN], ['de', DE])),
      localised(DE, set(['de', DE])),
    ])
    expect(check).toMatchObject({
      status: 'warning',
      value: '1 of 2 pages',
      message:
        '1 page with hreflang has annotations search engines will ignore',
    })
    expect(check?.affected).toEqual([
      {
        path: '/en',
        url: EN,
        status: 'warning',
        value: '2 hreflang entries',
        message: 'no return link from /de',
      },
    ])
  })

  it('flags a page that leaves itself out of its own set', () => {
    const check = hreflangReciprocityCheck([
      localised(EN, set(['de', DE], ['x-default', DE])),
      localised(DE, set(['de', DE], ['en', EN])),
    ])
    expect(check?.affected).toEqual([
      {
        path: '/en',
        url: EN,
        status: 'warning',
        value: '2 hreflang entries',
        message: 'no self-referencing entry',
      },
    ])
  })

  it('flags language codes that are not valid hreflang values', () => {
    const check = hreflangReciprocityCheck([
      localised(EN, set(['en_US', EN], ['english', EN], ['de', DE])),
      localised(DE, set(['de', DE], ['en', EN])),
    ])
    expect(check?.affected?.[0]).toMatchObject({
      path: '/en',
      message: 'invalid code "en_US", "english"',
    })
  })

  it.each([
    'en',
    'EN',
    'en-GB',
    'en-gb',
    'fil',
    'zh-Hans',
    'zh-Hant-TW',
    'es-419',
    'x-default',
  ])('accepts %s as a language code', (lang) => {
    const check = hreflangReciprocityCheck([localised(EN, set([lang, EN]))])
    expect(check?.status).toBe('good')
  })

  it('flags an alternate that is kept out of the index', () => {
    const check = hreflangReciprocityCheck([
      localised(EN, set(['en', EN], ['de', DE])),
      localised(DE, set(['de', DE], ['en', EN]), {
        indexability: 'noindex',
        noindex: true,
      }),
    ])
    expect(check?.affected?.find((row) => row.path === '/en')?.message).toBe(
      'de alternate is not indexable (noindex)'
    )
  })

  it('flags an alternate that returns 404 or redirects', () => {
    const check = hreflangReciprocityCheck([
      localised(EN, set(['en', EN], ['de', DE], ['fr', FR])),
      errorPage(DE, 404),
      redirectPage(FR, EN),
    ])
    expect(check?.status).toBe('warning')
    expect(check?.affected?.[0].message).toBe(
      'de alternate is not indexable (4xx error); fr alternate is not indexable (redirects)'
    )
  })

  it('combines every problem found on a page into one row', () => {
    const check = hreflangReciprocityCheck([
      localised(
        EN,
        set(['en-english', u('/en/other')], ['de', DE], ['fr', FR])
      ),
      localised(DE, set(['de', DE])),
      localised(FR, set(['fr', FR])),
    ])
    expect(check?.value).toBe('1 of 3 pages')
    expect(check?.affected?.[0].message).toBe(
      'invalid code "en-english"; no self-referencing entry; no return link from /de, /fr'
    )
  })

  it('matches URLs regardless of a trailing slash', () => {
    const check = hreflangReciprocityCheck([
      localised(EN, set(['en', u('/en')], ['de', u('/de')])),
      localised(DE, set(['de', DE], ['en', u('/en')])),
    ])
    expect(check?.status).toBe('good')
  })

  it('cannot judge alternates that were not crawled, so it leaves them alone', () => {
    const check = hreflangReciprocityCheck([
      localised(
        EN,
        set(['en', EN], ['ja', u('/ja/')], ['es', 'https://example.es/'])
      ),
    ])
    expect(check?.status).toBe('good')
  })

  it('uses singular wording for a single page or entry', () => {
    expect(
      hreflangReciprocityCheck([localised(EN, set(['en', EN]))])?.value
    ).toBe('1 page checked')
    expect(
      hreflangReciprocityCheck([localised(EN, set(['de', DE]))])?.affected?.[0]
        .value
    ).toBe('1 hreflang entry')
  })
})

describe('canonicalTargetCheck', () => {
  const canonicalised = (path: string, target: string) =>
    htmlPage(u(path), {
      facts: { indexability: 'canonicalised', canonical: target },
    })

  it('returns nothing when no HTML page declares a canonical', () => {
    expect(
      canonicalTargetCheck([
        htmlPage(HOME, { facts: { canonical: '' } }),
        errorPage(u('/gone'), 404),
      ])
    ).toBeNull()
  })

  it('passes a site where every page is its own canonical', () => {
    const check = canonicalTargetCheck([htmlPage(HOME), htmlPage(u('/a'))])
    expect(check).toMatchObject({
      id: 'canonical-target',
      category: 'meta',
      status: 'good',
      value: 'All targets indexable',
      message: 'No crawled page canonicalises to a different URL',
    })
  })

  it('passes when canonicals point at live, indexable pages', () => {
    const check = canonicalTargetCheck([
      htmlPage(u('/shoes')),
      canonicalised('/shoes?sort=price', u('/shoes')),
      canonicalised('/shoes?page=2', u('/shoes/')),
    ])
    expect(check).toMatchObject({
      status: 'good',
      message:
        '2 pages canonicalise to another URL, and every crawled target is indexable',
    })
  })

  it('is critical when a canonical points at a page that errors', () => {
    const check = canonicalTargetCheck([
      canonicalised('/shoes?sort=price', u('/shoes')),
      errorPage(u('/shoes'), 404),
    ])
    expect(check).toMatchObject({
      status: 'critical',
      value: '1 bad target',
      impact: 'high',
    })
    expect(check?.affected).toEqual([
      {
        path: '/shoes?sort=price',
        url: u('/shoes?sort=price'),
        status: 'critical',
        value: 'canonical → /shoes',
        message: 'Canonical target returns a 4xx error (HTTP 404)',
      },
    ])
  })

  it('warns when a canonical points at a redirect or a noindex page', () => {
    const check = canonicalTargetCheck([
      canonicalised('/a', u('/old')),
      redirectPage(u('/old'), u('/new'), 301),
      htmlPage(u('/new')),
      canonicalised('/b', u('/hidden')),
      htmlPage(u('/hidden'), {
        facts: { indexability: 'noindex', noindex: true },
      }),
    ])
    expect(check).toMatchObject({
      status: 'warning',
      value: '2 bad targets',
      message: '2 pages name a canonical URL that is itself not indexable',
    })
    expect(
      check?.affected?.map((row) => [row.path, row.status, row.value])
    ).toEqual([
      ['/a', 'warning', 'canonical → /old'],
      ['/b', 'warning', 'canonical → /hidden'],
    ])
    expect(check?.affected?.[0].message).toContain('(HTTP 301)')
    expect(check?.affected?.[1].message).toBe(
      'Canonical target is noindex (HTTP 200)'
    )
  })

  it('warns about a canonical chain', () => {
    const check = canonicalTargetCheck([
      canonicalised('/a', u('/b')),
      canonicalised('/b', u('/c')),
      htmlPage(u('/c')),
    ])
    expect(check?.status).toBe('warning')
    expect(check?.affected?.map((row) => row.path)).toEqual(['/a'])
  })

  it('cannot judge a canonical target that was not crawled', () => {
    const check = canonicalTargetCheck([
      htmlPage(HOME),
      canonicalised('/a', 'https://other.example.org/a'),
    ])
    expect(check).toMatchObject({
      status: 'good',
      value: 'All targets indexable',
    })
  })

  it('uses singular wording for a single page', () => {
    expect(
      canonicalTargetCheck([
        htmlPage(u('/shoes')),
        canonicalised('/shoes?sort=price', u('/shoes')),
      ])?.message
    ).toBe(
      '1 page canonicalises to another URL, and every crawled target is indexable'
    )
    expect(
      canonicalTargetCheck([
        canonicalised('/a', u('/gone')),
        errorPage(u('/gone'), 404),
      ])?.message
    ).toBe('1 page names a canonical URL that is itself not indexable')
  })
})
