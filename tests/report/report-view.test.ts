import { describe, expect, it } from 'vitest'
import type {
  Indexability,
  PageAnalysis,
  PageFacts,
  SEOReport,
} from '@/lib/report-types'
import {
  affectedLabel,
  formatBytes,
  formatDate,
  formatDuration,
  hostOf,
  indexGroup,
  indexGroups,
  matchesPageFilter,
  pathOf,
  plural,
  reportVerdict,
  serpBreadcrumb,
  sortPages,
  tierOfCheck,
  truncateForSerp,
  type PageFilter,
} from '@/lib/report-view'
import { aggregated, facts, seoReport, SITE } from '@/tests/helpers/crawl'

const u = (path: string) => `${SITE}${path}`

function row(
  path: string,
  pageFacts: Partial<PageFacts> | null = {},
  overrides: Partial<PageAnalysis> = {}
): PageAnalysis {
  return {
    url: u(path),
    path,
    score: 80,
    issuesCount: 0,
    checks: [],
    ...(pageFacts ? { facts: facts(pageFacts) } : {}),
    ...overrides,
  }
}

const paths = (pages: PageAnalysis[]) => pages.map((page) => page.path)

describe('plural', () => {
  it('picks the singular only for exactly one', () => {
    expect(plural(1, 'page')).toBe('1 page')
    expect(plural(0, 'page')).toBe('0 pages')
    expect(plural(2, 'page')).toBe('2 pages')
  })

  it('accepts an irregular plural and groups thousands', () => {
    expect(plural(3, 'category', 'categories')).toBe('3 categories')
    expect(plural(1, 'category', 'categories')).toBe('1 category')
    expect(plural(12345, 'URL')).toBe('12,345 URLs')
  })
})

describe('formatDuration', () => {
  it('is empty for a missing, zero or negative duration', () => {
    expect(formatDuration(undefined)).toBe('')
    expect(formatDuration(0)).toBe('')
    expect(formatDuration(-500)).toBe('')
  })

  it('shows seconds under a minute, never less than 1s', () => {
    expect(formatDuration(200)).toBe('1s')
    expect(formatDuration(1_400)).toBe('1s')
    expect(formatDuration(42_000)).toBe('42s')
    expect(formatDuration(59_400)).toBe('59s')
  })

  it('shows minutes, with seconds only when there are some', () => {
    expect(formatDuration(60_000)).toBe('1m')
    expect(formatDuration(59_600)).toBe('1m')
    expect(formatDuration(90_000)).toBe('1m 30s')
    expect(formatDuration(600_000)).toBe('10m')
    expect(formatDuration(3_723_000)).toBe('62m 3s')
  })
})

describe('formatBytes', () => {
  it('shows a dash when the size is unknown', () => {
    expect(formatBytes(undefined)).toBe('—')
    expect(formatBytes(0)).toBe('—')
  })

  it('uses bytes, then KB, then MB', () => {
    expect(formatBytes(1)).toBe('1 B')
    expect(formatBytes(1023)).toBe('1023 B')
    expect(formatBytes(1024)).toBe('1.0 KB')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(10 * 1024)).toBe('10 KB')
    expect(formatBytes(250_000)).toBe('244 KB')
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB')
    expect(formatBytes(3_500_000)).toBe('3.3 MB')
  })

  it('never shows 1024 KB', () => {
    expect(formatBytes(1024 * 1024 - 1)).toBe('1.0 MB')
  })
})

describe('formatDate', () => {
  it('formats in UTC so the day does not depend on the server timezone', () => {
    expect(formatDate('2026-03-04T23:30:00Z')).toBe('Mar 4, 2026')
    expect(formatDate('2026-03-04T00:10:00Z')).toBe('Mar 4, 2026')
    expect(formatDate('2026-03-04T15:30:00Z', true)).toMatch(
      /^Mar 4, 2026, 3:30\sPM$/
    )
  })

  it('returns unparseable input unchanged', () => {
    expect(formatDate('yesterday')).toBe('yesterday')
  })
})

describe('hostOf and pathOf', () => {
  it('extracts the hostname, or returns the input when it is not a URL', () => {
    expect(hostOf('https://www.example.com/pricing?x=1')).toBe(
      'www.example.com'
    )
    expect(hostOf('example.com')).toBe('example.com')
  })

  it('extracts path and query, or returns the input when it is not a URL', () => {
    expect(pathOf('https://example.com/blog/post?page=2#comments')).toBe(
      '/blog/post?page=2'
    )
    expect(pathOf('https://example.com')).toBe('/')
    expect(pathOf('https://example.com/docs/')).toBe('/docs/')
    expect(pathOf('/already/a/path')).toBe('/already/a/path')
  })
})

describe('indexGroup', () => {
  it.each<[Indexability, string]>([
    ['indexable', 'indexable'],
    ['noindex', 'excluded'],
    ['canonicalised', 'excluded'],
    ['blocked', 'excluded'],
    ['redirect', 'redirect'],
    ['client-error', 'error'],
    ['server-error', 'error'],
    ['fetch-error', 'error'],
    ['non-html', 'other'],
  ])('puts %s pages in the %s group', (kind, group) => {
    expect(indexGroup(kind)).toBe(group)
  })
})

describe('indexGroups', () => {
  it('rolls indexability counts up into groups, in display order, keeping the parts', () => {
    expect(
      indexGroups({
        'client-error': 3,
        noindex: 4,
        indexable: 120,
        'fetch-error': 1,
        canonicalised: 6,
        redirect: 9,
        'non-html': 2,
      })
    ).toEqual([
      {
        group: 'indexable',
        count: 120,
        parts: [{ kind: 'indexable', count: 120 }],
      },
      {
        group: 'excluded',
        count: 10,
        parts: [
          { kind: 'noindex', count: 4 },
          { kind: 'canonicalised', count: 6 },
        ],
      },
      { group: 'redirect', count: 9, parts: [{ kind: 'redirect', count: 9 }] },
      {
        group: 'error',
        count: 4,
        parts: [
          { kind: 'client-error', count: 3 },
          { kind: 'fetch-error', count: 1 },
        ],
      },
      { group: 'other', count: 2, parts: [{ kind: 'non-html', count: 2 }] },
    ])
  })

  it('leaves out kinds and groups with a zero count', () => {
    expect(
      indexGroups({ indexable: 5, redirect: 0, 'server-error': 0 })
    ).toEqual([
      {
        group: 'indexable',
        count: 5,
        parts: [{ kind: 'indexable', count: 5 }],
      },
    ])
  })

  it('is empty for an older report without indexability counts', () => {
    expect(indexGroups(undefined)).toEqual([])
    expect(indexGroups({})).toEqual([])
  })
})

describe('tierOfCheck and affectedLabel', () => {
  it('uses the stored tier, else maps the status', () => {
    expect(tierOfCheck({ tier: 'notice', status: 'warning' })).toBe('notice')
    expect(tierOfCheck({ status: 'critical' })).toBe('error')
    expect(tierOfCheck({ status: 'warning' })).toBe('warning')
    expect(tierOfCheck({ status: 'good' })).toBe('pass')
  })

  it('describes how much of the site an issue touches', () => {
    expect(
      affectedLabel(
        aggregated({
          id: 'title',
          scope: 'page',
          issueCount: 1,
          totalScanned: 1200,
        })
      )
    ).toBe('1 page of 1,200')
    expect(
      affectedLabel(
        aggregated({
          id: 'title',
          scope: 'page',
          issueCount: 37,
          totalScanned: 50,
        })
      )
    ).toBe('37 pages of 50')
    expect(
      affectedLabel(
        aggregated({
          id: 'broken-internal-links',
          scope: 'site',
          issueCount: 240,
          pageBreakdown: [
            { path: '/a', status: 'critical', value: '', message: '' },
            { path: '/b', status: 'critical', value: '', message: '' },
          ],
        })
      )
    ).toBe('240 URLs')
    expect(
      affectedLabel(
        aggregated({ id: 'robots-txt', scope: 'site', issueCount: 1 })
      )
    ).toBe('Site-wide')
  })
})

describe('matchesPageFilter', () => {
  const HOME = u('/')
  const context = { hasSitemap: true, homeUrl: HOME }

  const home = row('/', { inlinks: 0, depth: 0, inSitemap: true })
  const healthy = row(
    '/pricing',
    { inlinks: 5, depth: 1, inSitemap: true },
    { errors: 0, warnings: 2 }
  )
  const withErrors = row(
    '/blog',
    { inlinks: 2, depth: 2, inSitemap: true },
    { errors: 3 }
  )
  const orphan = row('/landing', { inlinks: 0, depth: null, inSitemap: true })
  const deep = row('/archive/2019/05/post', {
    inlinks: 1,
    depth: 4,
    inSitemap: false,
  })
  const atLimit = row('/archive/2019', {
    inlinks: 1,
    depth: 3,
    inSitemap: true,
  })
  const noindex = row('/thanks', {
    indexability: 'noindex',
    noindex: true,
    inlinks: 0,
    depth: 5,
  })
  const blocked = row('/admin', { indexability: 'blocked', inlinks: 1 })
  const redirect = row('/old', {
    indexability: 'redirect',
    isHtml: false,
    status: 301,
  })
  const broken = row('/gone', {
    indexability: 'client-error',
    isHtml: false,
    status: 404,
  })
  const pdf = row('/brochure.pdf', { indexability: 'non-html', isHtml: false })
  const legacy = row('/legacy', null, { errors: 1 })

  const all = [
    home,
    healthy,
    withErrors,
    orphan,
    deep,
    atLimit,
    noindex,
    blocked,
    redirect,
    broken,
    pdf,
    legacy,
  ]
  const matching = (filter: PageFilter, ctx = context) =>
    paths(all.filter((page) => matchesPageFilter(page, filter, ctx)))

  it('"all" keeps every URL, including ones without facts', () => {
    expect(matching('all')).toHaveLength(all.length)
  })

  it('"issues" keeps pages with at least one error', () => {
    expect(matching('issues')).toEqual(['/blog', '/legacy'])
  })

  it('filters by index status group', () => {
    expect(matching('indexable')).toEqual([
      '/',
      '/pricing',
      '/blog',
      '/landing',
      '/archive/2019/05/post',
      '/archive/2019',
    ])
    expect(matching('excluded')).toEqual(['/thanks', '/admin'])
    expect(matching('redirect')).toEqual(['/old'])
    expect(matching('error')).toEqual(['/gone'])
  })

  it('"orphan" keeps indexable pages with no inlinks, except the homepage', () => {
    expect(matching('orphan')).toEqual(['/landing'])
    expect(
      matching('orphan', {
        hasSitemap: true,
        homeUrl: undefined as unknown as string,
      })
    ).toEqual(['/', '/landing'])
  })

  it('"deep" keeps indexable pages four or more clicks from the homepage', () => {
    expect(matching('deep')).toEqual(['/archive/2019/05/post'])
  })

  it('"not-in-sitemap" keeps indexable pages the sitemap omits, when there is a sitemap', () => {
    expect(matching('not-in-sitemap')).toEqual(['/archive/2019/05/post'])
    expect(
      matching('not-in-sitemap', { hasSitemap: false, homeUrl: HOME })
    ).toEqual([])
  })
})

describe('sortPages', () => {
  it('sorts by issues with errors outranking any number of warnings or notices', () => {
    const pages = [
      row('/notices', {}, { errors: 0, warnings: 0, notices: 30 }),
      row('/one-error', {}, { errors: 1, warnings: 0, notices: 0 }),
      row('/warnings', {}, { errors: 0, warnings: 9, notices: 0 }),
      row('/clean', {}),
      row('/two-errors', {}, { errors: 2, warnings: 1, notices: 0 }),
    ]
    expect(paths(sortPages(pages, 'issues', 'desc'))).toEqual([
      '/two-errors',
      '/one-error',
      '/warnings',
      '/notices',
      '/clean',
    ])
    expect(paths(sortPages(pages, 'issues', 'asc'))).toEqual([
      '/clean',
      '/notices',
      '/warnings',
      '/one-error',
      '/two-errors',
    ])
  })

  it('sorts by score, status, inlinks, words and response time numerically', () => {
    const pages = [
      row(
        '/b',
        { status: 404, inlinks: 10, wordCount: 90, responseMs: 1200 },
        { score: 9 }
      ),
      row(
        '/a',
        { status: 200, inlinks: 2, wordCount: 1500, responseMs: 80 },
        { score: 100 }
      ),
      row(
        '/c',
        { status: 301, inlinks: 0, wordCount: 300, responseMs: 300 },
        { score: 55 }
      ),
    ]
    expect(paths(sortPages(pages, 'score', 'asc'))).toEqual(['/b', '/c', '/a'])
    expect(paths(sortPages(pages, 'status', 'asc'))).toEqual(['/a', '/c', '/b'])
    expect(paths(sortPages(pages, 'inlinks', 'desc'))).toEqual([
      '/b',
      '/a',
      '/c',
    ])
    expect(paths(sortPages(pages, 'words', 'desc'))).toEqual(['/a', '/c', '/b'])
    expect(paths(sortPages(pages, 'response', 'asc'))).toEqual([
      '/a',
      '/c',
      '/b',
    ])
  })

  it('sorts by URL path alphabetically in either direction', () => {
    const pages = [row('/pricing'), row('/'), row('/about'), row('/blog/post')]
    expect(paths(sortPages(pages, 'url', 'asc'))).toEqual([
      '/',
      '/about',
      '/blog/post',
      '/pricing',
    ])
    expect(paths(sortPages(pages, 'url', 'desc'))).toEqual([
      '/pricing',
      '/blog/post',
      '/about',
      '/',
    ])
  })

  it('puts pages with no click path after every reachable page when sorting by depth', () => {
    const pages = [
      row('/unreachable', { depth: null }),
      row('/deep', { depth: 4 }),
      row('/', { depth: 0 }),
      row('/no-facts', null),
      row('/shallow', { depth: 1 }),
    ]
    expect(paths(sortPages(pages, 'depth', 'asc'))).toEqual([
      '/',
      '/shallow',
      '/deep',
      '/no-facts',
      '/unreachable',
    ])
  })

  it('breaks ties by path, A to Z, whichever way the column is sorted', () => {
    const pages = [
      row('/c', {}, { score: 70 }),
      row('/a', {}, { score: 70 }),
      row('/b', {}, { score: 90 }),
    ]
    expect(paths(sortPages(pages, 'score', 'asc'))).toEqual(['/a', '/c', '/b'])
    expect(paths(sortPages(pages, 'score', 'desc'))).toEqual(['/b', '/a', '/c'])
  })

  it('returns a new array and leaves the input order alone', () => {
    const pages = [row('/b'), row('/a')]
    const sorted = sortPages(pages, 'url', 'asc')
    expect(sorted).not.toBe(pages)
    expect(paths(pages)).toEqual(['/b', '/a'])
  })
})

describe('truncateForSerp', () => {
  it('returns short text as is, with whitespace collapsed', () => {
    expect(truncateForSerp('  Pricing \n  plans   for teams ', 'title')).toBe(
      'Pricing plans for teams'
    )
  })

  it('keeps a title of exactly 60 characters whole', () => {
    const title = 'A'.repeat(60)
    expect(truncateForSerp(title, 'title')).toBe(title)
  })

  it('cuts a long title at the last whole word before 60 characters', () => {
    expect(
      truncateForSerp(
        'The complete beginner guide to baking sourdough bread at home in one weekend',
        'title'
      )
    ).toBe('The complete beginner guide to baking sourdough bread at …')
  })

  it('cuts mid-word when there is no usable word break', () => {
    const slug = 'x'.repeat(75)
    expect(truncateForSerp(slug, 'title')).toBe(`${'x'.repeat(60)} …`)
    // The only space is too early (before 60% of the limit) to cut there.
    expect(truncateForSerp(`Short ${'y'.repeat(80)}`, 'title')).toBe(
      `Short ${'y'.repeat(54)} …`
    )
  })

  it('allows a description up to 158 characters', () => {
    const fits = 'd'.repeat(158)
    expect(truncateForSerp(fits, 'description')).toBe(fits)
    expect(
      truncateForSerp(
        'Learn how to plan, shoot and edit a short documentary film with nothing more than a phone, a cheap microphone and free software, from the first idea through to the final export for the web.',
        'description'
      )
    ).toBe(
      'Learn how to plan, shoot and edit a short documentary film with nothing more than a phone, a cheap microphone and free software, from the first idea through …'
    )
  })
})

describe('serpBreadcrumb', () => {
  it('joins the host and path segments the way a search result shows them', () => {
    expect(serpBreadcrumb('https://www.example.com/blog/2026/my-post/')).toBe(
      'www.example.com › blog › 2026 › my-post'
    )
  })

  it('is just the host for the homepage, and ignores the query string', () => {
    expect(serpBreadcrumb('https://example.com/')).toBe('example.com')
    expect(serpBreadcrumb('https://example.com/search?q=shoes')).toBe(
      'example.com › search'
    )
  })

  it('decodes percent-encoded segments', () => {
    expect(serpBreadcrumb('https://example.com/caf%C3%A9/men%C3%BC')).toBe(
      'example.com › café › menü'
    )
  })

  it('returns the input when it cannot be parsed or decoded', () => {
    expect(serpBreadcrumb('not a url')).toBe('not a url')
    expect(serpBreadcrumb('https://example.com/100%/off')).toBe(
      'https://example.com/100%/off'
    )
  })
})

describe('reportVerdict', () => {
  function report(
    overrides: Partial<SEOReport>,
    summary: Partial<SEOReport['summary']> = {}
  ): SEOReport {
    const base = seoReport({ pagesScanned: 10, ...overrides })
    base.summary = { ...base.summary, ...summary }
    return base
  }

  it('says so when no page could be read', () => {
    expect(
      reportVerdict(report({ pagesScanned: 0 }, { score: 0, grade: 'F' }))
    ).toEqual({
      headline: 'No pages could be read.',
      detail:
        'The crawler did not get an HTML page back from this site, so only site-level checks ran.',
    })
  })

  it('leads with the reason when a site-blocking problem caps the score', () => {
    const verdict = reportVerdict(
      report(
        {
          pagesScanned: 5,
          indexability: { indexable: 3, noindex: 2 },
          aggregatedChecks: [
            aggregated({
              id: 'title',
              label: 'Title tag',
              status: 'critical',
              tier: 'error',
            }),
          ],
        },
        {
          score: 40,
          grade: 'F',
          scoreCap: { cap: 40, reason: 'The homepage is set to noindex.' },
        }
      )
    )
    expect(verdict).toEqual({
      headline: 'The homepage is set to noindex.',
      detail:
        'The score is held at 40 until that is fixed, whatever else passes. 3 of 5 crawled URLs can be indexed.',
    })
  })

  it('omits the coverage sentence on a capped report without indexability counts', () => {
    const verdict = reportVerdict(
      report(
        {},
        {
          score: 20,
          grade: 'F',
          scoreCap: { cap: 20, reason: 'robots.txt blocks the whole site.' },
        }
      )
    )
    expect(verdict.detail).toBe(
      'The score is held at 20 until that is fixed, whatever else passes.'
    )
  })

  it('reports a clean crawl', () => {
    const verdict = reportVerdict(
      report(
        {
          pagesScanned: 12,
          indexability: { indexable: 12 },
          aggregatedChecks: [
            aggregated({
              id: 'title',
              label: 'Title tag',
              status: 'good',
              tier: 'pass',
            }),
            aggregated({
              id: 'favicon',
              label: 'Favicon',
              status: 'warning',
              tier: 'notice',
            }),
          ],
        },
        { score: 97, grade: 'A' }
      )
    )
    expect(verdict).toEqual({
      headline: 'In good shape.',
      detail:
        'No errors or warnings in this crawl. 12 of 12 crawled URLs can be indexed.',
    })
  })

  it('names the first three errors or warnings holding the score back', () => {
    const verdict = reportVerdict(
      report(
        {
          pagesScanned: 1250,
          indexability: { indexable: 1100, redirect: 150 },
          aggregatedChecks: [
            aggregated({
              id: 'favicon',
              label: 'Favicon',
              status: 'warning',
              tier: 'notice',
            }),
            aggregated({
              id: 'title',
              label: 'Title tag',
              status: 'critical',
              tier: 'error',
              scope: 'page',
              issueCount: 31,
            }),
            aggregated({
              id: 'h1',
              label: 'H1 heading',
              status: 'warning',
              tier: 'warning',
              scope: 'page',
              issueCount: 1,
            }),
            aggregated({
              id: 'canonical',
              label: 'Canonical URL',
              status: 'good',
              tier: 'pass',
            }),
            aggregated({
              id: 'broken-internal-links',
              label: 'Broken internal links',
              status: 'critical',
              tier: 'error',
              scope: 'site',
              issueCount: 8,
            }),
            aggregated({
              id: 'og-tags',
              label: 'Open Graph tags',
              status: 'warning',
              tier: 'warning',
              scope: 'page',
              issueCount: 400,
            }),
          ],
        },
        { score: 73, grade: 'C' }
      )
    )
    expect(verdict).toEqual({
      headline: 'Working, but held back.',
      detail:
        '1,100 of 1,250 crawled URLs can be indexed. The score is held back most by title tag on 31 pages, H1 heading on 1 page, and broken internal links.',
    })
  })

  it('reads naturally with one or two problems and no indexability counts', () => {
    const one = reportVerdict(
      report(
        {
          aggregatedChecks: [
            aggregated({
              id: 'og-tags',
              label: 'Open Graph tags',
              status: 'warning',
              scope: 'page',
              issueCount: 4,
            }),
          ],
        },
        { score: 84, grade: 'B' }
      )
    )
    expect(one).toEqual({
      headline: 'Solid, with a few things to fix.',
      detail: 'The score is held back most by Open Graph tags on 4 pages.',
    })

    const two = reportVerdict(
      report(
        {
          aggregatedChecks: [
            aggregated({
              id: 'robots-txt',
              label: 'Robots.txt',
              status: 'critical',
            }),
            aggregated({
              id: 'sitemap',
              label: 'XML sitemap',
              status: 'warning',
            }),
          ],
        },
        { score: 61, grade: 'D' }
      )
    )
    expect(two).toEqual({
      headline: 'Several problems are costing visibility.',
      detail: 'The score is held back most by robots.txt and XML sitemap.',
    })
  })

  it('uses the failing-grade headline for an F', () => {
    const verdict = reportVerdict(
      report(
        {
          aggregatedChecks: [
            aggregated({
              id: 'ssl',
              label: 'HTTPS',
              status: 'critical',
              tier: 'error',
            }),
          ],
        },
        { score: 31, grade: 'F' }
      )
    )
    expect(verdict.headline).toBe(
      'Search engines are struggling with this site.'
    )
    expect(verdict.detail).toBe('The score is held back most by HTTPS.')
  })
})
