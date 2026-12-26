import { lookup as lookupWithCallback, type LookupAddress } from 'node:dns'
import { lookup } from 'node:dns/promises'
import { isIP, type LookupFunction } from 'node:net'

/**
 * SSRF guard for the crawler. Scans fetch user-supplied URLs server-side, so
 * every request target (including redirect hops) must be a public http(s)
 * host. Literal checks are synchronous; hostnames are also resolved so a
 * public name pointing at a private address is rejected.
 *
 * Two layers: `assertPublicUrl` runs before each request and gives a clear
 * verdict early, and `createPublicOnlyLookup` runs inside the connection, so
 * the address that is dialled is always one that was checked.
 */

export type UnsafeUrlReason =
  | 'invalid-url'
  | 'protocol'
  | 'credentials'
  | 'port'
  | 'private-host'
  | 'private-address'

export class UnsafeUrlError extends Error {
  constructor(
    public readonly reason: UnsafeUrlReason,
    public readonly url: string
  ) {
    super(`Refusing to fetch ${url}: ${reason}`)
    this.name = 'UnsafeUrlError'
  }
}

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.intranet',
  '.lan',
  '.home',
  '.corp',
  '.home.arpa',
]

const BLOCKED_HOSTS = new Set([
  'localhost',
  'metadata',
  'metadata.google.internal',
  'instance-data',
])

/** Ports a public website is realistically served on. */
const ALLOWED_PORTS = new Set(['', '80', '443', '8080', '8443'])

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let out = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const n = Number(part)
    if (n > 255) return null
    out = out * 256 + n
  }
  return out
}

function inRange(ip: number, base: string, bits: number): boolean {
  const baseInt = ipv4ToInt(base)
  if (baseInt == null) return false
  const size = 2 ** (32 - bits)
  return ip >= baseInt && ip < baseInt + size
}

const PRIVATE_V4_RANGES: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // RFC 1918
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12], // RFC 1918
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.168.0.0', 16], // RFC 1918
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
]

export function isPrivateIPv4(ip: string): boolean {
  const n = ipv4ToInt(ip)
  if (n == null) return true
  return PRIVATE_V4_RANGES.some(([base, bits]) => inRange(n, base, bits))
}

/**
 * Expands an IPv6 address to its eight 16-bit groups, whatever the spelling
 * ("::1", "0:0:0:0:0:0:0:1", a dotted IPv4 tail). Null when it is not IPv6.
 */
function ipv6Groups(raw: string): number[] | null {
  let ip = raw
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .split('%')[0]
  if (!ip.includes(':')) return null

  // A dotted IPv4 tail stands for the last two groups.
  const lastColon = ip.lastIndexOf(':')
  const tail = ip.slice(lastColon + 1)
  if (tail.includes('.')) {
    const v4 = ipv4ToInt(tail)
    if (v4 == null) return null
    ip = `${ip.slice(0, lastColon + 1)}${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`
  }

  const halves = ip.split('::')
  if (halves.length > 2) return null
  const parse = (part: string): number[] | null => {
    if (part === '') return []
    const groups: number[] = []
    for (const group of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) return null
      groups.push(parseInt(group, 16))
    }
    return groups
  }
  const head = parse(halves[0])
  const rest = halves.length === 2 ? parse(halves[1]) : []
  if (!head || !rest) return null
  if (halves.length === 1) return head.length === 8 ? head : null
  const missing = 8 - head.length - rest.length
  if (missing < 1) return null
  return [...head, ...new Array<number>(missing).fill(0), ...rest]
}

function embeddedIPv4(hi: number, lo: number): string {
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`
}

/**
 * True unless the address is ordinary global unicast. Works on the expanded
 * address, so no spelling of loopback or of an embedded IPv4 slips through,
 * and anything unrecognised counts as private.
 */
export function isPrivateIPv6(raw: string): boolean {
  const g = ipv6Groups(raw)
  if (!g) return true

  const leadingZeros = g.slice(0, 5).every((group) => group === 0)
  // IPv4-mapped (::ffff:a.b.c.d): judged by the IPv4 address it carries.
  if (leadingZeros && g[5] === 0xffff)
    return isPrivateIPv4(embeddedIPv4(g[6], g[7]))

  // Only 2000::/3 is global unicast. This one rule covers unspecified and
  // loopback (in any spelling), IPv4-compatible (::a.b.c.d), IPv4-translated,
  // NAT64 (64:ff9b::/96), discard-only (100::/64), unique local (fc00::/7),
  // link-local (fe80::/10), site-local (fec0::/10) and multicast (ff00::/8).
  if ((g[0] & 0xe000) !== 0x2000) return true

  // Inside 2000::/3, these ranges never host a public website.
  if (g[0] === 0x2001 && g[1] < 0x0200) return true // 2001::/23: Teredo, ORCHID, benchmarking
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true // 2001:db8::/32 documentation
  if (g[0] === 0x2002) return true // 2002::/16 6to4, which wraps an arbitrary IPv4
  if (g[0] === 0x3fff && g[1] < 0x1000) return true // 3fff::/20 documentation
  return false
}

export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip.replace(/^\[|\]$/g, ''))
  if (family === 4) return isPrivateIPv4(ip)
  if (family === 6) return isPrivateIPv6(ip)
  return true
}

/**
 * Synchronous checks only: scheme, credentials, port, blocked names, and
 * literal IPs. Returns the reason the URL is unsafe, or null when it passes.
 */
export function unsafeUrlReason(raw: string): UnsafeUrlReason | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return 'invalid-url'
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'protocol'
  if (url.username || url.password) return 'credentials'
  if (!ALLOWED_PORTS.has(url.port)) return 'port'

  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host) return 'invalid-url'
  if (BLOCKED_HOSTS.has(host)) return 'private-host'
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return 'private-host'
  }

  const bare = host.replace(/^\[|\]$/g, '')
  if (isIP(bare)) {
    return isPrivateAddress(bare) ? 'private-address' : null
  }
  // Decimal / hex / octal IPv4 shorthands ("2130706433", "0x7f.1") are
  // normalised to dotted form by the URL parser, so a hostname that is still
  // all digits and dots here is malformed.
  if (/^[\d.]+$/.test(bare)) return 'private-address'
  if (!bare.includes('.')) return 'private-host'
  return null
}

type Resolver = (hostname: string) => Promise<string[]>

const defaultResolver: Resolver = async (hostname) => {
  const records = await lookup(hostname, { all: true, verbatim: true })
  return records.map((r) => r.address)
}

const VERDICT_TTL_MS = 5 * 60_000
const verdicts = new Map<string, { safe: boolean; at: number }>()

/** Test hook: forget cached DNS verdicts. */
export function clearUrlSafetyCache(): void {
  verdicts.clear()
}

type SocketLookupOptions = Parameters<LookupFunction>[1]
type AllAddressesResolver = (
  hostname: string,
  options: SocketLookupOptions
) => Promise<LookupAddress[]>

const systemLookupAll: AllAddressesResolver = (hostname, options) =>
  new Promise((resolve, reject) => {
    const family = typeof options.family === 'number' ? options.family : 0
    lookupWithCallback(
      hostname,
      { family, hints: options.hints, all: true },
      (err, addresses) => (err ? reject(err) : resolve(addresses))
    )
  })

/**
 * A `lookup` function for a socket. It resolves the name and refuses the
 * connection unless every address is public. Because it runs at connect
 * time, the address that passed the check is the address that is dialled:
 * a name cannot give one answer to the guard and another to the request.
 */
export function createPublicOnlyLookup(
  resolveAll: AllAddressesResolver = systemLookupAll
): LookupFunction {
  return function publicOnlyLookup(hostname, options, callback) {
    const fail = callback as unknown as (err: Error) => void
    resolveAll(hostname, options).then(
      (addresses) => {
        if (
          addresses.length === 0 ||
          addresses.some((a) => isPrivateAddress(a.address))
        ) {
          fail(new UnsafeUrlError('private-address', hostname))
          return
        }
        if (options.all) callback(null, addresses)
        else callback(null, addresses[0].address, addresses[0].family)
      },
      (err: Error) => fail(err)
    )
  }
}

/** True when a fetch failed because the connection guard refused the address. */
export function isUnsafeFetchError(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 4; depth++) {
    if (e instanceof UnsafeUrlError) return true
    e = typeof e === 'object' && 'cause' in e ? e.cause : null
  }
  return false
}

/**
 * Throws `UnsafeUrlError` unless `raw` is a public http(s) URL whose host
 * resolves only to public addresses. A DNS failure here is not a verdict:
 * the request goes ahead and the connection-level lookup decides, so the
 * outcome is either a checked address or a network error.
 */
export async function assertPublicUrl(
  raw: string,
  resolve: Resolver = defaultResolver
): Promise<void> {
  const reason = unsafeUrlReason(raw)
  if (reason) throw new UnsafeUrlError(reason, raw)

  const host = new URL(raw).hostname.toLowerCase().replace(/\.$/, '')
  if (isIP(host.replace(/^\[|\]$/g, ''))) return

  const cached = verdicts.get(host)
  if (cached && Date.now() - cached.at < VERDICT_TTL_MS) {
    if (!cached.safe) throw new UnsafeUrlError('private-address', raw)
    return
  }

  let addresses: string[]
  try {
    addresses = await resolve(host)
  } catch {
    return
  }
  const safe = addresses.length > 0 && !addresses.some(isPrivateAddress)
  verdicts.set(host, { safe, at: Date.now() })
  if (!safe) throw new UnsafeUrlError('private-address', raw)
}
