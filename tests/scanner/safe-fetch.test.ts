import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  createPublicOnlyLookup,
  isUnsafeFetchError,
  UnsafeUrlError,
} from '@/lib/url-safety'

// tests/setup.ts routes the crawler's fetch to the stubbed global one. This
// file is about the real thing.
vi.unmock('@/lib/safe-fetch')
const { publicFetch } = await import('@/lib/safe-fetch')

type Address = { address: string; family: number }

function resolvesTo(...addresses: Address[]) {
  return vi.fn(async () => addresses)
}

function lookupOnce(
  lookup: ReturnType<typeof createPublicOnlyLookup>,
  all: boolean
): Promise<{ err: Error | null; address?: unknown; family?: number }> {
  return new Promise((resolve) => {
    lookup('site.example', { all }, (err, address, family) =>
      resolve({ err, address, family })
    )
  })
}

const PUBLIC: Address = { address: '93.184.216.34', family: 4 }
const PUBLIC_V6: Address = { address: '2606:2800:220:1::1', family: 6 }

describe('createPublicOnlyLookup', () => {
  it.each([
    ['loopback', '127.0.0.1', 4],
    ['a private network', '10.0.0.8', 4],
    ['the cloud metadata address', '169.254.169.254', 4],
    ['IPv6 loopback', '::1', 6],
    ['a unique local IPv6 address', 'fd00::1', 6],
  ])('refuses a name that resolves to %s', async (_label, address, family) => {
    const lookup = createPublicOnlyLookup(resolvesTo({ address, family }))

    for (const all of [true, false]) {
      const { err, address: answered } = await lookupOnce(lookup, all)
      expect(err).toBeInstanceOf(UnsafeUrlError)
      expect((err as UnsafeUrlError).reason).toBe('private-address')
      expect(answered).toBeUndefined()
    }
  })

  it('refuses a name with one internal address among public ones', async () => {
    const lookup = createPublicOnlyLookup(
      resolvesTo(PUBLIC, { address: '10.0.0.8', family: 4 })
    )

    expect((await lookupOnce(lookup, true)).err).toBeInstanceOf(UnsafeUrlError)
    expect((await lookupOnce(lookup, false)).err).toBeInstanceOf(UnsafeUrlError)
  })

  it('refuses a name that resolves to nothing', async () => {
    const lookup = createPublicOnlyLookup(resolvesTo())

    expect((await lookupOnce(lookup, true)).err).toBeInstanceOf(UnsafeUrlError)
  })

  it('hands back every address when the socket asks for all of them', async () => {
    const lookup = createPublicOnlyLookup(resolvesTo(PUBLIC, PUBLIC_V6))

    const { err, address } = await lookupOnce(lookup, true)

    expect(err).toBeNull()
    expect(address).toEqual([PUBLIC, PUBLIC_V6])
  })

  it('hands back the first address and its family otherwise', async () => {
    const lookup = createPublicOnlyLookup(resolvesTo(PUBLIC_V6, PUBLIC))

    const { err, address, family } = await lookupOnce(lookup, false)

    expect(err).toBeNull()
    expect(address).toBe(PUBLIC_V6.address)
    expect(family).toBe(6)
  })

  it('passes a resolver failure through as it is', async () => {
    const failure = Object.assign(new Error('getaddrinfo ENOTFOUND'), {
      code: 'ENOTFOUND',
    })
    const lookup = createPublicOnlyLookup(async () => {
      throw failure
    })

    const { err } = await lookupOnce(lookup, true)

    expect(err).toBe(failure)
    expect(isUnsafeFetchError(err)).toBe(false)
  })
})

describe('isUnsafeFetchError', () => {
  it('finds the guard error behind the wrapper fetch throws', () => {
    const refused = new UnsafeUrlError('private-address', 'site.example')
    const wrapped = new TypeError('fetch failed', { cause: refused })

    expect(isUnsafeFetchError(refused)).toBe(true)
    expect(isUnsafeFetchError(wrapped)).toBe(true)
    expect(isUnsafeFetchError(new TypeError('fetch failed'))).toBe(false)
    expect(isUnsafeFetchError(null)).toBe(false)
  })
})

describe('publicFetch', () => {
  let server: Server
  let port = 0
  let hits = 0

  beforeAll(async () => {
    server = createServer((_req, res) => {
      hits++
      res.end('internal')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve))
  })

  it('will not connect to a name that resolves to this machine', async () => {
    // `localhost` is resolved by the operating system, with no network. The
    // connection-level lookup is the only thing standing in the way here:
    // nothing ran assertPublicUrl first.
    const error = await publicFetch(`http://localhost:${port}/`).then(
      () => null,
      (reason: unknown) => reason
    )

    expect(error).not.toBeNull()
    expect(isUnsafeFetchError(error)).toBe(true)
    expect(hits).toBe(0)
  })
})
