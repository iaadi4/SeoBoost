import { lookup } from 'node:dns/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  assertPublicUrl,
  clearUrlSafetyCache,
  isPrivateAddress,
  isPrivateIPv4,
  isPrivateIPv6,
  UnsafeUrlError,
  unsafeUrlReason,
} from '@/lib/url-safety'

// tests/setup.ts replaces node:dns/promises; this is that mock, typed loosely
// enough to queue per-test answers.
type DnsAnswer = Array<{ address: string; family: number }>
const dns = vi.mocked(
  lookup as unknown as (
    hostname: string,
    options: unknown
  ) => Promise<DnsAnswer>
)

beforeEach(() => {
  clearUrlSafetyCache()
  dns.mockClear()
})

describe('unsafeUrlReason', () => {
  it.each([
    'https://example.com/',
    'http://example.com/pricing?plan=pro',
    'https://shop.example.co.uk/',
    'http://8.8.8.8/',
    'http://[2606:4700:4700::1111]/',
    'http://[::ffff:8.8.8.8]/',
  ])('lets a public address through: %s', (url) => {
    expect(unsafeUrlReason(url)).toBeNull()
  })

  it.each([
    'ftp://example.com/file.txt',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,<p>hi</p>',
    'gopher://example.com/',
  ])('rejects the non-http scheme in %s', (url) => {
    expect(unsafeUrlReason(url)).toBe('protocol')
  })

  it.each([
    '',
    'not a url',
    'example.com',
    'http://',
    'http://256.1.1.1/',
    'http://1.2.3.4.5/',
  ])('rejects %j as unparseable', (url) => {
    expect(unsafeUrlReason(url)).toBe('invalid-url')
  })

  it('rejects credentials embedded in the URL', () => {
    expect(unsafeUrlReason('https://admin@example.com/')).toBe('credentials')
    expect(unsafeUrlReason('https://admin:hunter2@example.com/')).toBe(
      'credentials'
    )
  })

  it('only allows ports a public website is served on', () => {
    for (const port of ['80', '443', '8080', '8443']) {
      expect(unsafeUrlReason(`https://example.com:${port}/`)).toBeNull()
    }
    for (const port of ['22', '25', '3000', '5432', '6379', '9200']) {
      expect(unsafeUrlReason(`http://example.com:${port}/`)).toBe('port')
    }
  })

  it.each([
    'http://localhost/',
    'http://LOCALHOST/',
    'http://localhost./',
    'http://app.localhost/',
    'http://printer.local/',
    'http://db.internal/',
    'http://wiki.intranet/',
    'http://nas.lan/',
    'http://router.home/',
    'http://jira.corp/',
    'http://gateway.home.arpa/',
    'http://metadata/',
    'http://metadata.google.internal/',
    'http://instance-data/',
  ])('rejects the internal hostname in %s', (url) => {
    expect(unsafeUrlReason(url)).toBe('private-host')
  })

  it('rejects single-label hostnames, which only resolve on a private network', () => {
    expect(unsafeUrlReason('http://intranet/')).toBe('private-host')
    expect(unsafeUrlReason('https://fileserver/share')).toBe('private-host')
  })

  it.each([
    ['loopback', 'http://127.0.0.1/'],
    ['loopback range', 'http://127.255.255.254/'],
    ['RFC 1918 10/8', 'http://10.1.2.3/'],
    ['RFC 1918 172.16/12 start', 'http://172.16.0.0/'],
    ['RFC 1918 172.16/12 end', 'http://172.31.255.255/'],
    ['RFC 1918 192.168/16', 'http://192.168.1.1/'],
    ['link-local cloud metadata', 'http://169.254.169.254/latest/meta-data/'],
    ['"this" network', 'http://0.0.0.0/'],
    ['carrier-grade NAT', 'http://100.64.0.1/'],
    ['multicast', 'http://224.0.0.1/'],
    ['broadcast', 'http://255.255.255.255/'],
  ])('rejects %s IPv4 literal', (_label, url) => {
    expect(unsafeUrlReason(url)).toBe('private-address')
  })

  it.each([
    'http://9.255.255.255/',
    'http://11.0.0.0/',
    'http://100.63.255.255/',
    'http://100.128.0.1/',
    'http://172.15.255.255/',
    'http://172.32.0.0/',
    'http://192.167.255.255/',
    'http://192.169.0.0/',
    'http://169.253.255.255/',
    'http://223.255.255.255/',
  ])('does not over-block the public neighbour %s', (url) => {
    expect(unsafeUrlReason(url)).toBeNull()
  })

  it.each([
    ['decimal', 'http://2130706433/'],
    ['hex', 'http://0x7f.1/'],
    ['octal', 'http://017700000001/'],
    ['short dotted', 'http://127.1/'],
    ['zero', 'http://0/'],
  ])('sees through the %s spelling of a loopback address', (_label, url) => {
    expect(unsafeUrlReason(url)).toBe('private-address')
  })

  it.each([
    ['loopback', 'http://[::1]/'],
    ['unspecified', 'http://[::]/'],
    ['link-local', 'http://[fe80::1]/'],
    ['unique local fc00::/7', 'http://[fc00::1]/'],
    ['unique local fd00::/8', 'http://[fd12:3456:789a::1]/'],
    ['multicast', 'http://[ff02::1]/'],
    ['documentation', 'http://[2001:db8::1]/'],
    ['IPv4-mapped loopback', 'http://[::ffff:127.0.0.1]/'],
    ['IPv4-mapped private', 'http://[::ffff:10.0.0.1]/'],
    ['IPv4-mapped metadata', 'http://[::ffff:a9fe:a9fe]/'],
    ['NAT64', 'http://[64:ff9b::7f00:1]/'],
  ])('rejects %s IPv6 literal', (_label, url) => {
    expect(unsafeUrlReason(url)).toBe('private-address')
  })

  it('rejects IPv4-compatible and 6to4 literals that embed a loopback address', () => {
    expect(unsafeUrlReason('http://[::127.0.0.1]/')).toBe('private-address')
    expect(unsafeUrlReason('http://[2002:7f00:1::]/')).toBe('private-address')
  })
})

describe('isPrivateIPv4', () => {
  it('treats anything that is not a dotted quad as private', () => {
    expect(isPrivateIPv4('999.1.1.1')).toBe(true)
    expect(isPrivateIPv4('1.2.3')).toBe(true)
    expect(isPrivateIPv4('example.com')).toBe(true)
  })

  it('knows the reserved test and benchmarking ranges', () => {
    expect(isPrivateIPv4('192.0.2.10')).toBe(true)
    expect(isPrivateIPv4('198.18.0.1')).toBe(true)
    expect(isPrivateIPv4('198.19.255.255')).toBe(true)
    expect(isPrivateIPv4('198.20.0.0')).toBe(false)
    expect(isPrivateIPv4('198.51.100.7')).toBe(true)
    expect(isPrivateIPv4('203.0.113.7')).toBe(true)
    expect(isPrivateIPv4('93.184.216.34')).toBe(false)
  })
})

describe('isPrivateIPv6', () => {
  it('accepts brackets, upper case and a zone id', () => {
    expect(isPrivateIPv6('[::1]')).toBe(true)
    expect(isPrivateIPv6('FD12:3456::1')).toBe(true)
    expect(isPrivateIPv6('fe80::1%eth0')).toBe(true)
  })

  it('judges an IPv4-mapped address by the IPv4 inside it', () => {
    expect(isPrivateIPv6('::ffff:192.168.0.1')).toBe(true)
    expect(isPrivateIPv6('::ffff:c0a8:1')).toBe(true)
    expect(isPrivateIPv6('::ffff:8.8.8.8')).toBe(false)
    expect(isPrivateIPv6('::ffff:808:808')).toBe(false)
  })

  it('leaves global unicast addresses alone', () => {
    expect(isPrivateIPv6('2606:4700:4700::1111')).toBe(false)
    expect(isPrivateIPv6('2a00:1450:4009:80b::200e')).toBe(false)
  })

  it('recognises loopback written without :: compression', () => {
    expect(isPrivateIPv6('0:0:0:0:0:0:0:1')).toBe(true)
    expect(isPrivateIPv6('0:0:0:0:0:ffff:7f00:1')).toBe(true)
  })
})

describe('isPrivateAddress', () => {
  it('routes by address family and fails closed on non-IP input', () => {
    expect(isPrivateAddress('8.8.8.8')).toBe(false)
    expect(isPrivateAddress('10.0.0.8')).toBe(true)
    expect(isPrivateAddress('2606:4700:4700::1111')).toBe(false)
    expect(isPrivateAddress('[::1]')).toBe(true)
    expect(isPrivateAddress('example.com')).toBe(true)
    expect(isPrivateAddress('')).toBe(true)
  })
})

describe('assertPublicUrl', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('passes a public hostname after resolving every address for it', async () => {
    await expect(
      assertPublicUrl('https://example.com/pricing')
    ).resolves.toBeUndefined()
    expect(dns).toHaveBeenCalledTimes(1)
    expect(dns).toHaveBeenCalledWith('example.com', {
      all: true,
      verbatim: true,
    })
  })

  it('throws UnsafeUrlError for a literal failure without touching DNS', async () => {
    const attempt = assertPublicUrl('http://localhost/admin')
    await expect(attempt).rejects.toBeInstanceOf(UnsafeUrlError)
    await expect(attempt).rejects.toMatchObject({
      name: 'UnsafeUrlError',
      reason: 'private-host',
      url: 'http://localhost/admin',
      message: 'Refusing to fetch http://localhost/admin: private-host',
    })
    await expect(assertPublicUrl('http://192.168.1.1/')).rejects.toMatchObject({
      reason: 'private-address',
    })
    await expect(assertPublicUrl('ftp://example.com/')).rejects.toMatchObject({
      reason: 'protocol',
    })
    expect(dns).not.toHaveBeenCalled()
  })

  it('does not resolve public IP literals', async () => {
    await expect(assertPublicUrl('http://8.8.8.8/')).resolves.toBeUndefined()
    await expect(
      assertPublicUrl('http://[2606:4700:4700::1111]/')
    ).resolves.toBeUndefined()
    expect(dns).not.toHaveBeenCalled()
  })

  it('rejects a public-looking hostname that resolves to a private IPv4 address', async () => {
    dns.mockResolvedValueOnce([{ address: '10.0.0.5', family: 4 }])
    await expect(
      assertPublicUrl('https://rebind.example.net/')
    ).rejects.toMatchObject({
      reason: 'private-address',
      url: 'https://rebind.example.net/',
    })
  })

  it('rejects a hostname that resolves to loopback or link-local IPv6', async () => {
    dns.mockResolvedValueOnce([{ address: '::1', family: 6 }])
    await expect(
      assertPublicUrl('https://six.example.net/')
    ).rejects.toMatchObject({
      reason: 'private-address',
    })
    dns.mockResolvedValueOnce([{ address: 'fe80::1', family: 6 }])
    await expect(
      assertPublicUrl('https://six-local.example.net/')
    ).rejects.toMatchObject({
      reason: 'private-address',
    })
  })

  it('rejects when any one of several addresses is private', async () => {
    dns.mockResolvedValueOnce([
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ])
    await expect(
      assertPublicUrl('https://mixed.example.net/')
    ).rejects.toMatchObject({
      reason: 'private-address',
    })
  })

  it('rejects a hostname that resolves to no addresses', async () => {
    dns.mockResolvedValueOnce([])
    await expect(
      assertPublicUrl('https://empty.example.net/')
    ).rejects.toMatchObject({
      reason: 'private-address',
    })
  })

  it('leaves a DNS failure for the fetch itself to report', async () => {
    dns.mockRejectedValueOnce(
      Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })
    )
    await expect(
      assertPublicUrl('https://no-such-host.example.net/')
    ).resolves.toBeUndefined()
  })

  it('uses the resolver it is given instead of system DNS', async () => {
    const resolver = vi.fn(async () => ['192.168.0.10'])
    await expect(
      assertPublicUrl('https://custom.example.net/', resolver)
    ).rejects.toMatchObject({
      reason: 'private-address',
    })
    expect(resolver).toHaveBeenCalledWith('custom.example.net')
    expect(dns).not.toHaveBeenCalled()
  })

  it('remembers a private verdict for the host until the cache is cleared', async () => {
    dns.mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }])
    await expect(
      assertPublicUrl('https://sticky.example.net/a')
    ).rejects.toMatchObject({
      reason: 'private-address',
    })
    // The default mock answer is public, but the cached verdict still applies.
    await expect(
      assertPublicUrl('https://sticky.example.net/b')
    ).rejects.toMatchObject({
      reason: 'private-address',
      url: 'https://sticky.example.net/b',
    })
    expect(dns).toHaveBeenCalledTimes(1)

    clearUrlSafetyCache()
    await expect(
      assertPublicUrl('https://sticky.example.net/b')
    ).resolves.toBeUndefined()
    expect(dns).toHaveBeenCalledTimes(2)
  })

  it('resolves each host once across URLs, ignoring case and a trailing dot', async () => {
    await assertPublicUrl('https://example.com/')
    await assertPublicUrl('https://EXAMPLE.com/about')
    await assertPublicUrl('https://example.com./contact')
    await assertPublicUrl('https://other.example.com/')
    expect(dns.mock.calls.map(([host]) => host)).toEqual([
      'example.com',
      'other.example.com',
    ])
  })

  it('resolves again once a verdict is older than five minutes', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-04T10:00:00Z'))
    await assertPublicUrl('https://example.com/')

    vi.setSystemTime(new Date('2026-03-04T10:04:59Z'))
    await assertPublicUrl('https://example.com/')
    expect(dns).toHaveBeenCalledTimes(1)

    vi.setSystemTime(new Date('2026-03-04T10:05:01Z'))
    dns.mockResolvedValueOnce([{ address: '10.0.0.1', family: 4 }])
    await expect(assertPublicUrl('https://example.com/')).rejects.toMatchObject(
      {
        reason: 'private-address',
      }
    )
    expect(dns).toHaveBeenCalledTimes(2)
  })
})
