import { parseRobotsGroups, type RobotsGroup } from '@/lib/ai-search'

/**
 * robots.txt matching per RFC 9309: pick the most specific user-agent group,
 * then the longest matching Allow/Disallow pattern wins (Allow on a tie).
 * Patterns support `*` (any run of characters) and a trailing `$` anchor.
 */

export interface ParsedRobots {
  groups: Map<string, RobotsGroup>
  sitemaps: string[]
  /** Crawl-delay in seconds for `*`, when declared. */
  crawlDelay: number | null
  /** Crawl-delay in seconds per user-agent group that declares one. */
  crawlDelays: Record<string, number>
}

export interface RobotsVerdict {
  allowed: boolean
  /** The rule that decided it, e.g. "Disallow: /admin". */
  rule: string | null
  /** The user-agent group the rule came from. */
  group: string | null
}

export function parseRobots(body: string): ParsedRobots {
  const sitemaps: string[] = []
  const crawlDelays: Record<string, number> = {}
  // Consecutive User-agent lines share one group, so a delay under
  // "User-agent: *" + "User-agent: bingbot" applies to both.
  let agents: string[] = []
  let readingAgents = false

  for (const raw of body.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    const colon = line.indexOf(':')
    if (colon === -1) continue
    const field = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (field === 'sitemap' && value) {
      sitemaps.push(value)
    } else if (field === 'user-agent') {
      if (!readingAgents) agents = []
      readingAgents = true
      agents.push(value.toLowerCase())
    } else if (field === 'allow' || field === 'disallow') {
      readingAgents = false
    } else if (field === 'crawl-delay') {
      readingAgents = false
      const n = Number(value)
      if (value !== '' && Number.isFinite(n) && n >= 0) {
        for (const agent of agents) crawlDelays[agent] = n
      }
    }
  }

  return {
    groups: parseRobotsGroups(stripComments(body)),
    sitemaps: [...new Set(sitemaps)],
    crawlDelay: crawlDelays['*'] ?? null,
    crawlDelays,
  }
}

/**
 * The Crawl-delay that applies to this crawler: the one in its own group
 * when that group exists, otherwise the one under `*`. Null when none is set.
 */
export function crawlDelayFor(
  parsed: Pick<ParsedRobots, 'groups' | 'crawlDelays'>,
  userAgent: string
): number | null {
  const group = selectGroup(parsed.groups, userAgent)
  if (!group) return null
  return parsed.crawlDelays[group.name] ?? null
}

function stripComments(body: string): string {
  return body
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, ''))
    .join('\n')
}

/** `Googlebot-Image/1.0` → `googlebot-image`. */
export function userAgentToken(userAgent: string): string {
  const first = userAgent.trim().split(/[\s/]/)[0] ?? ''
  return first.toLowerCase()
}

/**
 * The group a crawler obeys: an exact product-token match, else the longest
 * group name that is a prefix of the token (googlebot-image → googlebot),
 * else `*`. Returns null when no group applies (everything allowed).
 */
export function selectGroup(
  groups: Map<string, RobotsGroup>,
  userAgent: string
): { name: string; rules: RobotsGroup } | null {
  const token = userAgentToken(userAgent)
  if (token && groups.has(token)) {
    return { name: token, rules: groups.get(token)! }
  }
  let best: string | null = null
  for (const name of groups.keys()) {
    if (name === '*' || !token.startsWith(name)) continue
    if (!best || name.length > best.length) best = name
  }
  if (best) return { name: best, rules: groups.get(best)! }
  const star = groups.get('*')
  return star ? { name: '*', rules: star } : null
}

const UNRESERVED = /[A-Za-z0-9\-._~]/

/**
 * One spelling for every path (RFC 9309 section 2.2.2): non-ASCII characters
 * become percent-encoded UTF-8, escapes are upper-cased, and escapes of
 * unreserved characters are decoded. "/café", "/caf%c3%a9" and "/caf%C3%A9"
 * then compare equal, as do "/%7Euser" and "/~user".
 */
export function normaliseRobotsPath(text: string): string {
  if (!/[%\u0080-\uffff]/.test(text)) return text
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const hex = text.slice(i + 1, i + 3)
    if (ch === '%' && /^[0-9a-fA-F]{2}$/.test(hex)) {
      const decoded = String.fromCharCode(parseInt(hex, 16))
      out += UNRESERVED.test(decoded) ? decoded : `%${hex.toUpperCase()}`
      i += 2
    } else if (ch.charCodeAt(0) > 127) {
      const char = String.fromCodePoint(text.codePointAt(i)!)
      try {
        out += encodeURIComponent(char)
      } catch {
        out += char // a lone surrogate cannot be encoded; leave it as it is
      }
      i += char.length - 1
    } else {
      out += ch
    }
  }
  return out
}

/** Length of the pattern when it matches `path`, else -1. */
export function matchLength(rawPattern: string, rawPath: string): number {
  if (!rawPattern) return -1
  const pattern = normaliseRobotsPath(rawPattern)
  const path = normaliseRobotsPath(rawPath)
  const anchored = pattern.endsWith('$')
  const core = anchored ? pattern.slice(0, -1) : pattern
  if (!core.includes('*')) {
    const hit = anchored ? path === core : path.startsWith(core)
    return hit ? pattern.length : -1
  }
  return wildcardMatch(core.split('*'), path, anchored) ? pattern.length : -1
}

/**
 * Match a path against the literal pieces between `*`s, left to right. Each
 * piece is found with one forward search, so the work grows with the length
 * of the path and never backtracks, whatever the rule looks like. (Rules and
 * paths both come from the site being scanned.)
 */
function wildcardMatch(parts: string[], path: string, anchored: boolean): boolean {
  if (!path.startsWith(parts[0])) return false
  let pos = parts[0].length
  const last = parts.length - 1
  for (let i = 1; i <= last; i++) {
    const part = parts[i]
    if (i === last && anchored) {
      return path.length - part.length >= pos && path.endsWith(part)
    }
    const at = path.indexOf(part, pos)
    if (at === -1) return false
    pos = at + part.length
  }
  return true
}

function normalisePath(pathWithQuery: string): string {
  if (!pathWithQuery) return '/'
  return pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`
}

export function robotsVerdict(
  groups: Map<string, RobotsGroup>,
  userAgent: string,
  pathWithQuery: string
): RobotsVerdict {
  const group = selectGroup(groups, userAgent)
  if (!group) return { allowed: true, rule: null, group: null }

  const path = normalisePath(pathWithQuery)
  let bestLen = -1
  let allowed = true
  let rule: string | null = null

  for (const pattern of group.rules.disallow) {
    const len = matchLength(pattern, path)
    if (len > bestLen) {
      bestLen = len
      allowed = false
      rule = `Disallow: ${pattern}`
    }
  }
  for (const pattern of group.rules.allow) {
    const len = matchLength(pattern, path)
    // Allow wins a tie with an equally specific Disallow.
    if (len >= bestLen && len !== -1) {
      bestLen = len
      allowed = true
      rule = `Allow: ${pattern}`
    }
  }

  return { allowed, rule, group: group.name }
}

export function isRobotsAllowed(
  groups: Map<string, RobotsGroup>,
  userAgent: string,
  pathWithQuery: string
): boolean {
  return robotsVerdict(groups, userAgent, pathWithQuery).allowed
}

/** Plain-object form so parsed groups survive JSON round-trips. */
export type SerialisedRobotsGroups = Record<string, RobotsGroup>

export function serialiseGroups(
  groups: Map<string, RobotsGroup>
): SerialisedRobotsGroups {
  return Object.fromEntries(groups)
}

export function deserialiseGroups(
  raw: SerialisedRobotsGroups | undefined | null
): Map<string, RobotsGroup> {
  return new Map(Object.entries(raw ?? {}))
}
