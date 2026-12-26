import { describe, expect, it, vi } from 'vitest'
import { checkExternalLinks } from '@/lib/external-links'
import type { CrawledPage } from '@/lib/report-types'

function pageLinkingTo(...externalLinks: string[]): CrawledPage[] {
  return [
    { url: 'https://example.com/', externalLinks } as unknown as CrawledPage,
  ]
}

type Hop = { status: number; location?: string }

/** A fetch stand-in that answers from a table and records every URL requested. */
function fakeFetch(table: Record<string, Hop>) {
  const requested: string[] = []
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    requested.push(url)
    expect(
      init?.redirect,
      'redirects must never be followed automatically'
    ).toBe('manual')
    const hop = table[url] ?? { status: 404 }
    return new Response(null, {
      status: hop.status,
      headers: hop.location ? { location: hop.location } : {},
    })
  })
  return { impl: impl as unknown as typeof fetch, requested }
}

const options = { userAgent: 'test', sample: 10, concurrency: 1 }

describe('outbound link check: redirects', () => {
  it('follows a redirect to its public destination and reports the final status', async () => {
    const net = fakeFetch({
      'https://partner.example.org/old': { status: 301, location: '/new' },
      'https://partner.example.org/new': { status: 200 },
    })
    const report = await checkExternalLinks(
      pageLinkingTo('https://partner.example.org/old'),
      {
        ...options,
        fetchImpl: net.impl,
      }
    )
    expect(net.requested).toEqual([
      'https://partner.example.org/old',
      'https://partner.example.org/new',
    ])
    expect(report).toMatchObject({ checked: 1, broken: [] })
  })

  it('reports a link whose redirect ends in a 404 as broken', async () => {
    const net = fakeFetch({
      'https://partner.example.org/moved': {
        status: 302,
        location: 'https://partner.example.org/gone',
      },
      'https://partner.example.org/gone': { status: 404 },
    })
    const report = await checkExternalLinks(
      pageLinkingTo('https://partner.example.org/moved'),
      {
        ...options,
        fetchImpl: net.impl,
      }
    )
    expect(report?.broken).toEqual([
      expect.objectContaining({
        to: 'https://partner.example.org/moved',
        status: 404,
      }),
    ])
  })

  it.each([
    'http://169.254.169.254/latest/meta-data/',
    'http://127.0.0.1/admin',
    'http://[::1]/',
    'http://localhost/',
    'http://10.0.0.5:8080/',
    'file:///etc/passwd',
  ])('never requests an internal redirect target (%s)', async (target) => {
    const net = fakeFetch({
      'https://partner.example.org/bounce': { status: 302, location: target },
    })
    const report = await checkExternalLinks(
      pageLinkingTo('https://partner.example.org/bounce'),
      {
        ...options,
        fetchImpl: net.impl,
      }
    )
    expect(net.requested).toEqual(['https://partner.example.org/bounce'])
    // Not proof the link is dead, so it is not reported as broken, and since
    // its destination was never reached it does not count as checked.
    expect(report).toMatchObject({ checked: 0, broken: [] })
  })

  it('gives up on a redirect loop without calling the link broken', async () => {
    const net = fakeFetch({
      'https://partner.example.org/a': { status: 302, location: '/b' },
      'https://partner.example.org/b': { status: 302, location: '/a' },
    })
    const report = await checkExternalLinks(
      pageLinkingTo('https://partner.example.org/a'),
      {
        ...options,
        fetchImpl: net.impl,
      }
    )
    expect(net.requested.length).toBeLessThanOrEqual(6)
    expect(report?.broken).toEqual([])
  })
})
