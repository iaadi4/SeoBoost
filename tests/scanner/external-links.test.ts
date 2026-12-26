import { beforeEach, describe, expect, it } from 'vitest'
import {
  checkExternalLinks,
  externalLinkCheck,
  pickExternalSample,
  type ExternalCheckOptions,
} from '@/lib/external-links'
import { clearUrlSafetyCache } from '@/lib/url-safety'
import { htmlPage, SITE } from '@/tests/helpers/crawl'

const u = (path: string) => `${SITE}${path}`

/** What a stubbed server does: one status, a thrown error, or HEAD/GET separately. */
type Route = number | Error | { head: number | Error; get: number | Error }

function networkError(code: string): Error {
  return Object.assign(new TypeError('fetch failed'), { cause: { code } })
}

function timeoutError(): Error {
  return new DOMException(
    'The operation was aborted due to timeout',
    'TimeoutError'
  )
}

/** A `fetch` that never touches the network and records every request. */
function stubNetwork(routes: Record<string, Route>) {
  const calls: Array<{
    url: string
    method: string
    userAgent: string | null
  }> = []
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    calls.push({
      url,
      method,
      userAgent: new Headers(init?.headers).get('user-agent'),
    })
    const route = routes[url] ?? 200
    const outcome =
      typeof route === 'object' && !(route instanceof Error)
        ? method === 'HEAD'
          ? route.head
          : route.get
        : route
    if (outcome instanceof Error) throw outcome
    return new Response(null, { status: outcome })
  }) as typeof fetch
  return { fetchImpl, calls }
}

function options(
  fetchImpl: typeof fetch,
  overrides: Partial<ExternalCheckOptions> = {}
): ExternalCheckOptions {
  return {
    userAgent: 'TestBot/1.0',
    sample: 50,
    concurrency: 1,
    fetchImpl,
    ...overrides,
  }
}

beforeEach(() => {
  clearUrlSafetyCache()
})

describe('pickExternalSample', () => {
  it('returns every URL when there are no more than the sample size', () => {
    const urls = ['https://a.example/1', 'https://b.example/1']
    expect(pickExternalSample(urls, 2)).toEqual(urls)
    expect(pickExternalSample(urls, 10)).toEqual(urls)
  })

  it('takes one URL per host before taking a second from any host', () => {
    const urls = [
      'https://a.example/1',
      'https://a.example/2',
      'https://a.example/3',
      'https://b.example/1',
      'https://c.example/1',
    ]
    expect(pickExternalSample(urls, 3)).toEqual([
      'https://a.example/1',
      'https://b.example/1',
      'https://c.example/1',
    ])
    expect(pickExternalSample(urls, 4)).toEqual([
      'https://a.example/1',
      'https://b.example/1',
      'https://c.example/1',
      'https://a.example/2',
    ])
  })

  it('skips unparseable URLs when it has to choose', () => {
    expect(
      pickExternalSample(
        ['::not a url::', 'https://a.example/1', 'https://b.example/1'],
        2
      )
    ).toEqual(['https://a.example/1', 'https://b.example/1'])
  })
})

describe('checkExternalLinks', () => {
  it('is switched off by a sample of zero', async () => {
    const { fetchImpl, calls } = stubNetwork({})
    const pages = [htmlPage(u('/'), { externalLinks: ['https://a.example/'] })]
    expect(
      await checkExternalLinks(pages, options(fetchImpl, { sample: 0 }))
    ).toBeNull()
    expect(calls).toEqual([])
  })

  it('reports an empty result when no page links out', async () => {
    const { fetchImpl, calls } = stubNetwork({})
    expect(
      await checkExternalLinks([htmlPage(u('/'))], options(fetchImpl))
    ).toEqual({
      total: 0,
      checked: 0,
      broken: [],
    })
    expect(calls).toEqual([])
  })

  it('counts only 404 and 410 responses as broken', async () => {
    const { fetchImpl } = stubNetwork({
      'https://ok.example/': 200,
      'https://missing.example/page': 404,
      'https://gone.example/page': 410,
      'https://forbidden.example/': 403,
      'https://ratelimited.example/': 429,
      'https://error.example/': 500,
      'https://unavailable.example/': 503,
      'https://unauthorised.example/': 401,
    })
    const pages = [
      htmlPage(u('/blog/post'), {
        externalLinks: [
          'https://ok.example/',
          'https://missing.example/page',
          'https://gone.example/page',
          'https://forbidden.example/',
          'https://ratelimited.example/',
          'https://error.example/',
          'https://unavailable.example/',
          'https://unauthorised.example/',
        ],
      }),
    ]
    const report = await checkExternalLinks(pages, options(fetchImpl))

    expect(report).toEqual({
      total: 8,
      checked: 8,
      broken: [
        {
          from: u('/blog/post'),
          to: 'https://missing.example/page',
          anchor: '',
          status: 404,
        },
        {
          from: u('/blog/post'),
          to: 'https://gone.example/page',
          anchor: '',
          status: 410,
        },
      ],
    })
  })

  it('confirms a 404 on HEAD with a GET before calling the link broken', async () => {
    const { fetchImpl, calls } = stubNetwork({
      'https://head-hostile.example/page': { head: 404, get: 200 },
      'https://no-head.example/page': { head: 405, get: 404 },
    })
    const pages = [
      htmlPage(u('/'), {
        externalLinks: [
          'https://head-hostile.example/page',
          'https://no-head.example/page',
        ],
      }),
    ]
    const report = await checkExternalLinks(pages, options(fetchImpl))

    expect(report?.broken).toEqual([
      {
        from: u('/'),
        to: 'https://no-head.example/page',
        anchor: '',
        status: 404,
      },
    ])
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'HEAD https://head-hostile.example/page',
      'GET https://head-hostile.example/page',
      'HEAD https://no-head.example/page',
      'GET https://no-head.example/page',
    ])
  })

  it('makes a single HEAD request for a link that answers normally', async () => {
    const { fetchImpl, calls } = stubNetwork({ 'https://ok.example/': 200 })
    const pages = [htmlPage(u('/'), { externalLinks: ['https://ok.example/'] })]
    await checkExternalLinks(pages, options(fetchImpl))
    expect(calls).toEqual([
      { url: 'https://ok.example/', method: 'HEAD', userAgent: 'TestBot/1.0' },
    ])
  })

  it('counts a domain that no longer resolves as broken, with no status', async () => {
    const { fetchImpl } = stubNetwork({
      'https://expired-domain.example/': networkError('ENOTFOUND'),
    })
    const pages = [
      htmlPage(u('/links'), {
        externalLinks: ['https://expired-domain.example/'],
      }),
    ]
    const report = await checkExternalLinks(pages, options(fetchImpl))
    expect(report?.broken).toEqual([
      {
        from: u('/links'),
        to: 'https://expired-domain.example/',
        anchor: '',
        status: 0,
      },
    ])
  })

  it('does not count timeouts, refused connections or resets as broken', async () => {
    const { fetchImpl } = stubNetwork({
      'https://slow.example/': timeoutError(),
      'https://aborted.example/': new DOMException('Aborted', 'AbortError'),
      'https://refused.example/': networkError('ECONNREFUSED'),
      'https://reset.example/': networkError('ECONNRESET'),
      'https://tls.example/': networkError('CERT_HAS_EXPIRED'),
      'https://flaky-get.example/': { head: 404, get: timeoutError() },
    })
    const pages = [
      htmlPage(u('/'), {
        externalLinks: [
          'https://slow.example/',
          'https://aborted.example/',
          'https://refused.example/',
          'https://reset.example/',
          'https://tls.example/',
          'https://flaky-get.example/',
        ],
      }),
    ]
    expect(await checkExternalLinks(pages, options(fetchImpl))).toEqual({
      total: 6,
      checked: 6,
      broken: [],
    })
  })

  it('checks no more links than the sample size', async () => {
    const { fetchImpl, calls } = stubNetwork({})
    const links = Array.from(
      { length: 10 },
      (_, i) => `https://site-${i}.example/`
    )
    const pages = [htmlPage(u('/'), { externalLinks: links })]
    const report = await checkExternalLinks(
      pages,
      options(fetchImpl, { sample: 4, concurrency: 8 })
    )

    expect(report).toEqual({ total: 10, checked: 4, broken: [] })
    expect(calls.map((call) => call.url).sort()).toEqual(links.slice(0, 4))
  })

  it('spreads a small sample across the linked hosts', async () => {
    const { fetchImpl, calls } = stubNetwork({
      'https://small.example/only': 404,
    })
    const pages = [
      htmlPage(u('/'), {
        externalLinks: [
          'https://big.example/1',
          'https://big.example/2',
          'https://big.example/3',
          'https://small.example/only',
        ],
      }),
    ]
    const report = await checkExternalLinks(
      pages,
      options(fetchImpl, { sample: 2 })
    )
    expect(calls.map((call) => call.url)).toEqual([
      'https://big.example/1',
      'https://small.example/only',
      'https://small.example/only',
    ])
    expect(report).toMatchObject({ total: 4, checked: 2 })
    expect(report?.broken.map((l) => l.to)).toEqual([
      'https://small.example/only',
    ])
  })

  it('checks a URL linked from several pages once and blames the first page', async () => {
    const { fetchImpl, calls } = stubNetwork({ 'https://gone.example/x': 410 })
    const pages = [
      htmlPage(u('/first'), { externalLinks: ['https://gone.example/x'] }),
      htmlPage(u('/second'), {
        externalLinks: ['https://gone.example/x', 'https://ok.example/'],
      }),
    ]
    const report = await checkExternalLinks(pages, options(fetchImpl))

    expect(report).toEqual({
      total: 2,
      checked: 2,
      broken: [
        {
          from: u('/first'),
          to: 'https://gone.example/x',
          anchor: '',
          status: 410,
        },
      ],
    })
    expect(
      calls.filter((call) => call.url === 'https://gone.example/x')
    ).toHaveLength(1)
  })

  it('never requests a private or non-http target, and does not call it broken', async () => {
    const { fetchImpl, calls } = stubNetwork({})
    const pages = [
      htmlPage(u('/'), {
        externalLinks: [
          'http://localhost:3000/admin',
          'http://192.168.1.1/',
          'http://169.254.169.254/latest/meta-data/',
          'ftp://files.example/readme.txt',
        ],
      }),
    ]
    const report = await checkExternalLinks(pages, options(fetchImpl))
    expect(calls).toEqual([])
    // Refused before any request was made, so none of them counts as checked.
    expect(report).toEqual({ total: 4, checked: 0, broken: [] })
  })

  it('starts no requests once the deadline has passed', async () => {
    const { fetchImpl, calls } = stubNetwork({})
    const pages = [
      htmlPage(u('/'), {
        externalLinks: ['https://a.example/', 'https://b.example/'],
      }),
    ]
    const report = await checkExternalLinks(
      pages,
      options(fetchImpl, { deadlineMs: 0 })
    )
    expect(calls).toEqual([])
    expect(report).toEqual({ total: 2, checked: 0, broken: [] })
  })
})

describe('externalLinkCheck', () => {
  it('has no verdict when nothing was checked', () => {
    expect(externalLinkCheck(null)).toBeNull()
    expect(externalLinkCheck({ total: 0, checked: 0, broken: [] })).toBeNull()
    expect(externalLinkCheck({ total: 12, checked: 0, broken: [] })).toBeNull()
  })

  it('passes when every checked link works', () => {
    expect(
      externalLinkCheck({ total: 3, checked: 3, broken: [] })
    ).toMatchObject({
      id: 'broken-external-links',
      label: 'Broken external links',
      category: 'links',
      status: 'good',
      value: 'None found',
      message:
        '3 external links checked; none return 404/410 or point at a dead domain',
    })
  })

  it('says when only a sample was checked', () => {
    expect(
      externalLinkCheck({ total: 120, checked: 25, broken: [] })?.message
    ).toBe(
      '25 of 120 external links sampled; none return 404/410 or point at a dead domain'
    )
  })

  it('warns with one evidence row per broken link', () => {
    const check = externalLinkCheck({
      total: 5,
      checked: 2,
      broken: [
        {
          from: u('/blog/post?ref=home'),
          to: 'https://gone.example/x',
          anchor: '',
          status: 404,
        },
        {
          from: u('/'),
          to: 'https://expired-domain.example/',
          anchor: '',
          status: 0,
        },
      ],
    })

    expect(check).toMatchObject({
      id: 'broken-external-links',
      category: 'links',
      status: 'warning',
      value: '2 broken',
      message:
        '2 outbound links lead to a missing page or dead domain (2 of 5 external links sampled)',
      effort: 'low',
      impact: 'low',
    })
    expect(check?.affected).toEqual([
      {
        path: '/blog/post?ref=home',
        url: u('/blog/post?ref=home'),
        status: 'warning',
        value: '→ https://gone.example/x',
        message: 'Outbound link returns HTTP 404',
      },
      {
        path: '/',
        url: u('/'),
        status: 'warning',
        value: '→ https://expired-domain.example/',
        message: 'Outbound link points at a domain that no longer resolves',
      },
    ])
  })

  it('uses singular wording for a single broken link', () => {
    const check = externalLinkCheck({
      total: 1,
      checked: 1,
      broken: [
        { from: u('/'), to: 'https://gone.example/x', anchor: '', status: 410 },
      ],
    })
    expect(check?.message).toBe(
      '1 outbound link leads to a missing page or dead domain (1 external link checked)'
    )
  })
})
