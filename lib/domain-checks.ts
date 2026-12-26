import { evaluateLlmsTxt, evaluateRobotsTxt } from '@/lib/ai-search'
import {
  MAX_DECLARED_SITEMAPS,
  MAX_SITEMAP_CHILD_FILES,
  MAX_SITEMAP_SEED_LOCS,
  SITEMAP_DISCOVERY_BUDGET_MS,
} from '@/lib/crawl-limits'
import {
  fetchPage,
  isRedirectStatus,
  type FetchPageResult,
} from '@/lib/fetch-page'
import type {
  CheckCategory,
  CheckResult,
  CheckStatus,
  Level,
  ScanOptions,
} from '@/lib/report-types'
import { parseRobots, type ParsedRobots } from '@/lib/robots'
import { parseSitemapLocs } from '@/lib/sitemap-locs'

export interface SitemapDiscovery {
  found: boolean
  /** Sitemap files that were fetched and parsed. */
  files: string[]
  /** Same-site page URLs listed, in document order, capped. */
  locs: string[]
  /** True when more URLs were listed than kept. */
  truncated: boolean
  /** Raw <lastmod> values from page entries. */
  lastmods: string[]
}

export interface DomainCheckResult {
  checks: CheckResult[]
  /** Parsed robots.txt, or null when the file is missing. */
  robots: ParsedRobots | null
  sitemap: SitemapDiscovery
  /** @deprecated Prefix list for `*`; use `robots` with the matcher instead. */
  robotsDisallowed: string[]
  /** @deprecated First sitemap body; use `sitemap.locs`. */
  sitemapHtml: string | null
}

interface CheckExtra {
  snippet?: string
  reference?: string
  wcag?: string
  effort?: Level
  impact?: Level
}

function check(
  id: string,
  label: string,
  category: CheckCategory,
  status: CheckStatus,
  value: string,
  message: string,
  whyItMatters: string,
  howToFix: string,
  extra: CheckExtra = {}
): CheckResult {
  return {
    id,
    label,
    category,
    status,
    value,
    message,
    whyItMatters,
    howToFix,
    ...extra,
  }
}

async function fetchOk(
  url: string,
  opts: Required<ScanOptions>,
  acceptXml = false
): Promise<FetchPageResult | null> {
  const result = await fetchPage(url, opts, { acceptXml })
  if (result.error) return null
  if (result.status < 200 || result.status >= 300) return null
  return result
}

const LASTMOD_RE = /<lastmod>\s*([^<]+?)\s*<\/lastmod>/gi

async function discoverSitemaps(
  origin: string,
  robots: ParsedRobots | null,
  opts: Required<ScanOptions>
): Promise<SitemapDiscovery & { firstBody: string | null }> {
  const candidates = [
    ...(robots?.sitemaps ?? []),
    `${origin}/sitemap.xml`,
    `${origin}/sitemap_index.xml`,
    `${origin}/sitemap-index.xml`,
  ]
  const declared = new Set(robots?.sitemaps ?? [])
  const files: string[] = []
  const locs: string[] = []
  const seenLocs = new Set<string>()
  const lastmods: string[] = []
  const tried = new Set<string>()
  let truncated = false
  let firstBody: string | null = null
  let childBudget = MAX_SITEMAP_CHILD_FILES
  let declaredRead = 0

  // robots.txt belongs to the site being scanned, and this runs before the
  // scan exists: the number of files, the URLs kept and the time spent are
  // all bounded.
  const startedAt = Date.now()
  const timeLeft = () => SITEMAP_DISCOVERY_BUDGET_MS - (Date.now() - startedAt)
  const full = () => locs.length >= MAX_SITEMAP_SEED_LOCS

  const read = async (url: string, depth: number): Promise<boolean> => {
    if (tried.has(url)) return false
    if (full() || timeLeft() <= 0) {
      truncated = true
      return false
    }
    tried.add(url)
    const res = await fetchOk(
      url,
      { ...opts, fetchTimeoutMs: Math.min(opts.fetchTimeoutMs, timeLeft()) },
      true
    )
    if (!res || !/<(urlset|sitemapindex)[\s>]/i.test(res.html)) return false
    firstBody ??= res.html
    files.push(url)

    const parsed = parseSitemapLocs(res.html, origin)
    if (parsed.kind === 'index') {
      if (depth >= 2) return true
      for (const child of parsed.locs) {
        if (childBudget <= 0) {
          truncated = true
          break
        }
        childBudget--
        await read(child, depth + 1)
      }
      return true
    }

    for (const match of res.html.matchAll(LASTMOD_RE)) lastmods.push(match[1])
    for (const loc of parsed.locs) {
      if (seenLocs.has(loc)) continue
      if (locs.length >= MAX_SITEMAP_SEED_LOCS) {
        truncated = true
        break
      }
      seenLocs.add(loc)
      locs.push(loc)
    }
    return true
  }

  for (const candidate of candidates) {
    let url: string
    try {
      url = new URL(candidate, origin).href
    } catch {
      continue
    }
    if (declared.has(candidate) && !tried.has(url)) {
      if (declaredRead >= MAX_DECLARED_SITEMAPS) {
        truncated = true
        continue
      }
      declaredRead++
    }
    const ok = await read(url, 0)
    // Sitemaps named in robots.txt are read up to the limit; the well-known
    // paths are fallbacks, so stop at the first one that exists.
    if (ok && !declared.has(candidate)) break
    if (files.length > 0 && !declared.has(candidate)) break
  }

  return {
    found: files.length > 0,
    files,
    locs,
    truncated,
    lastmods,
    firstBody,
  }
}

function twinHost(hostname: string): string | null {
  if (hostname.startsWith('www.')) return hostname.slice(4)
  // Only apex-style hosts get a www twin; sub.example.com usually has none.
  return hostname.split('.').length === 2 ? `www.${hostname}` : null
}

async function hostRedirectCheck(
  origin: string,
  opts: Required<ScanOptions>
): Promise<CheckResult | null> {
  const target = new URL(origin)
  if (target.protocol !== 'https:') return null

  const probeOpts = {
    ...opts,
    fetchRetries: 0,
    fetchTimeoutMs: Math.min(opts.fetchTimeoutMs, 8000),
  }
  const twin = twinHost(target.hostname)
  const [insecure, alternate] = await Promise.all([
    fetchPage(`http://${target.host}/`, probeOpts),
    twin ? fetchPage(`https://${twin}/`, probeOpts) : Promise.resolve(null),
  ])

  const problems: string[] = []
  const notes: string[] = []
  let status: CheckStatus = 'good'
  const landsOnOrigin = (result: FetchPageResult) => {
    try {
      return new URL(result.finalUrl).origin === target.origin
    } catch {
      return false
    }
  }

  if (!insecure.error && insecure.status > 0) {
    if (
      insecure.redirectHops === 0 &&
      insecure.status >= 200 &&
      insecure.status < 300
    ) {
      status = 'critical'
      problems.push(
        `http://${target.host}/ serves a page instead of redirecting to HTTPS`
      )
    } else if (insecure.redirectHops > 0 && landsOnOrigin(insecure)) {
      const temporary = insecure.redirectStatuses.some(
        (s) => s === 302 || s === 303 || s === 307
      )
      if (temporary) {
        status = 'warning'
        problems.push(
          `http:// redirects to HTTPS with a temporary ${insecure.redirectStatuses.join(' → ')}`
        )
      } else if (insecure.redirectHops > 1) {
        status = 'warning'
        problems.push(
          `http:// takes ${insecure.redirectHops} hops to reach the HTTPS site`
        )
      } else {
        notes.push('http:// → https:// in one permanent redirect')
      }
    }
  }

  if (twin && alternate && !alternate.error && alternate.status > 0) {
    if (
      alternate.redirectHops === 0 &&
      alternate.status >= 200 &&
      alternate.status < 300
    ) {
      if (status === 'good') status = 'warning'
      problems.push(
        `${twin} serves the site too instead of redirecting to ${target.hostname}`
      )
    } else if (alternate.redirectHops > 0 && landsOnOrigin(alternate)) {
      const temporary = alternate.redirectStatuses.some(
        (s) => isRedirectStatus(s) && s !== 301 && s !== 308
      )
      if (temporary) {
        if (status === 'good') status = 'warning'
        problems.push(
          `${twin} redirects with a temporary ${alternate.redirectStatuses.join(' → ')}`
        )
      } else {
        notes.push(`${twin} → ${target.hostname}`)
      }
    }
  }

  if (problems.length === 0) {
    return check(
      'host-redirects',
      'HTTP and www redirects',
      'domain',
      'good',
      notes.length > 0 ? notes.join(' · ') : 'One host answers',
      'Alternate versions of the homepage redirect to the main one',
      'A single reachable version of each URL keeps links and ranking signals on one address.',
      'Re-check after DNS or hosting changes.'
    )
  }

  return check(
    'host-redirects',
    'HTTP and www redirects',
    'domain',
    status,
    problems.length === 1 ? problems[0] : `${problems.length} issues`,
    problems.join('; '),
    'When the http:// or www/non-www version of a site answers on its own, the same content lives at several addresses. Links and ranking signals split between them, and visitors can land on an insecure page.',
    `Redirect every alternate version to ${target.origin} with a single 301 or 308.`,
    {
      snippet:
        '// next.config.ts\nasync redirects() {\n  return [{\n    source: "/:path*",\n    has: [{ type: "host", value: "www.example.com" }],\n    destination: "https://example.com/:path*",\n    permanent: true,\n  }]\n}',
      reference:
        'https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls',
      effort: 'low',
      impact: status === 'critical' ? 'high' : 'medium',
    }
  )
}

export async function runDomainChecks(
  origin: string,
  opts: Required<ScanOptions>
): Promise<DomainCheckResult> {
  const checks: CheckResult[] = []

  // ── SSL ────────────────────────────────────────────────────────────────────
  if (origin.startsWith('https://')) {
    checks.push(
      check(
        'ssl',
        'SSL / HTTPS',
        'security',
        'good',
        'Enabled',
        'Site is served over HTTPS',
        'HTTPS is a confirmed Google ranking signal and browser trust requirement. HTTP sites are labelled "Not Secure" in Chrome.',
        'Ensure all pages enforce HTTPS. Redirect all HTTP traffic to HTTPS with 301.'
      )
    )
  } else {
    checks.push(
      check(
        'ssl',
        'SSL / HTTPS',
        'security',
        'critical',
        'HTTP (insecure)',
        'Site is not using HTTPS',
        'HTTP sites are marked "Not Secure" in all modern browsers, destroying user trust instantly. Google uses HTTPS as a ranking signal — HTTP sites are systematically disadvantaged.',
        "Install a free SSL certificate (Let's Encrypt via Certbot or your hosting provider) and add 301 redirects from HTTP to HTTPS.",
        {
          snippet:
            '# Apache .htaccess\nRewriteEngine On\nRewriteCond %{HTTPS} off\nRewriteRule ^(.*)$ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]\n\n# Nginx\nserver {\n  listen 80;\n  return 301 https://$host$request_uri;\n}',
          impact: 'high',
          effort: 'medium',
        }
      )
    )
  }

  const [robotsRes, homeRes, llmsRes] = await Promise.all([
    fetchOk(`${origin}/robots.txt`, opts),
    fetchOk(`${origin}/`, opts),
    fetchOk(`${origin}/llms.txt`, opts),
  ])
  // Run after the three above, not alongside them: the crawler promises site
  // owners it never has more than four requests open at once.
  const hostCheck = await hostRedirectCheck(origin, opts).catch(() => null)

  // ── Robots.txt ─────────────────────────────────────────────────────────────
  let robotsDisallowed: string[] = []
  let robots: ParsedRobots | null = null
  // A robots.txt URL that answers with an HTML page is a soft 404, not a file.
  const robotsBody =
    robotsRes && !/^\s*<(!doctype|html)/i.test(robotsRes.html)
      ? robotsRes.html
      : null

  if (robotsBody == null) {
    checks.push(
      check(
        'robots-txt',
        'Robots.txt',
        'domain',
        'warning',
        'Missing',
        'No robots.txt at /robots.txt',
        'robots.txt is optional. Without it, crawlers that honor the file have no path guidance. Missing the file is not a ranking penalty.',
        'Create a robots.txt at your domain root with Allow/Disallow rules and a Sitemap reference if you want crawl hints.',
        {
          snippet:
            'User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /api/private/\nSitemap: https://example.com/sitemap.xml',
          effort: 'low',
          impact: 'low',
        }
      )
    )
    checks.push(
      check(
        'ai-bots-robots',
        'AI / search bot access',
        'ai-search',
        'good',
        'No robots.txt',
        'No robots.txt — named training vs search bot rules cannot be classified; default is allow-all for bots that honor the file',
        'GPTBot ≠ OAI-SearchBot; ClaudeBot ≠ Claude-SearchBot; Google-Extended ≠ Googlebot. This is not a GEO score.',
        'Do not Disallow Googlebot to opt out of AI. Add a robots.txt only if you need path or training-bot rules.'
      )
    )
  } else {
    const evaluated = evaluateRobotsTxt(robotsBody)
    robotsDisallowed = evaluated.robotsDisallowed
    robots = parseRobots(robotsBody)
    checks.push(evaluated.check)
    checks.push(evaluated.aiBotsCheck)
  }

  checks.push(
    evaluateLlmsTxt(!!llmsRes && !/^\s*<(!doctype|html)/i.test(llmsRes.html))
  )

  // ── XML Sitemap ────────────────────────────────────────────────────────────
  const { firstBody, ...sitemap } = await discoverSitemaps(origin, robots, opts)
  if (!sitemap.found) {
    checks.push(
      check(
        'sitemap',
        'XML sitemap',
        'domain',
        'warning',
        'Missing',
        'No XML sitemap found in robots.txt or at /sitemap.xml, /sitemap_index.xml, /sitemap-index.xml',
        'A sitemap lists the URLs you want indexed. Without one, search engines rely on links alone, so new and poorly linked pages are found more slowly.',
        'Generate an XML sitemap, reference it from robots.txt, and submit it in Google Search Console.',
        {
          snippet:
            '// Next.js App Router — app/sitemap.ts\nimport type { MetadataRoute } from "next"\n\nexport default function sitemap(): MetadataRoute.Sitemap {\n  return [\n    { url: "https://example.com", lastModified: "2026-01-15" },\n  ]\n}',
          reference:
            'https://developers.google.com/search/docs/crawling-indexing/sitemaps/overview',
          effort: 'medium',
          impact: 'medium',
        }
      )
    )
  } else if (sitemap.locs.length === 0) {
    checks.push(
      check(
        'sitemap',
        'XML sitemap',
        'domain',
        'warning',
        'No page URLs',
        `Sitemap found (${sitemap.files.length} file${sitemap.files.length === 1 ? '' : 's'}) but it lists no URLs on this host`,
        'A sitemap with no same-site URLs gives crawlers nothing to work with. This usually means the generator is misconfigured or points at another domain.',
        'Check the generator output: every <loc> should be an absolute URL on this site.'
      )
    )
  } else {
    const detail = [
      `${sitemap.locs.length}${sitemap.truncated ? '+' : ''} URLs`,
      sitemap.files.length > 1 && `${sitemap.files.length} files`,
      sitemap.lastmods.length > 0 && 'lastmod ✓',
    ]
      .filter(Boolean)
      .join(', ')
    checks.push(
      check(
        'sitemap',
        'XML sitemap',
        'domain',
        'good',
        detail,
        `Sitemap found with ${sitemap.locs.length}${sitemap.truncated ? '+' : ''} page URL(s) across ${sitemap.files.length} file(s)`,
        'A maintained sitemap helps search engines discover every page you want indexed.',
        'Submit the sitemap in Google Search Console and keep it limited to indexable, canonical URLs.'
      )
    )
  }

  // ── Security Headers (fetched from homepage) ──────────────────────────────
  if (homeRes) {
    const h = homeRes.headers

    // HSTS
    const hsts = h['strict-transport-security'] ?? ''
    if (origin.startsWith('https://')) {
      if (!hsts) {
        checks.push(
          check(
            'hsts',
            'HSTS',
            'security',
            'warning',
            'Missing',
            'HTTPS enabled but no Strict-Transport-Security header',
            'Without HSTS, users can still access your site via HTTP on their first visit, making them vulnerable to SSL stripping attacks. HSTS forces HTTPS for all future visits.',
            'Add the HSTS header. Start with a short max-age, test, then increase to 1 year.',
            {
              snippet:
                '# Next.js next.config.js\nheaders: [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }]',
              reference: 'https://hstspreload.org/',
              effort: 'low',
              impact: 'medium',
            }
          )
        )
      } else {
        const maxAge = parseInt(hsts.match(/max-age=(\d+)/)?.[1] ?? '0', 10)
        checks.push(
          check(
            'hsts',
            'HSTS',
            'security',
            maxAge >= 31_536_000 ? 'good' : 'warning',
            hsts.substring(0, 60),
            maxAge >= 31_536_000
              ? 'HSTS configured with long max-age'
              : `HSTS max-age is low (${maxAge}s)`,
            'HSTS forces HTTPS for all future visits.',
            maxAge >= 31_536_000
              ? 'Consider submitting to the HSTS preload list for maximum protection.'
              : 'Increase max-age to at least 31 536 000 (1 year) for preload eligibility.',
            { effort: 'low', impact: 'medium' }
          )
        )
      }
    }

    // Security headers checklist
    interface SecurityHeaderDef {
      header: string
      expected?: string
      label: string
      description: string
      fix: string
      snippet: string
    }
    const securityHeaders: SecurityHeaderDef[] = [
      {
        header: 'x-content-type-options',
        expected: 'nosniff',
        label: 'X-Content-Type-Options',
        description:
          'Without nosniff, browsers may execute MIME-sniffed content as a different type (e.g. a text file as JavaScript), enabling XSS attacks.',
        fix: 'Set X-Content-Type-Options: nosniff on all responses.',
        snippet: '{ key: "X-Content-Type-Options", value: "nosniff" }',
      },
      {
        header: 'x-frame-options',
        label: 'X-Frame-Options',
        description:
          'Without X-Frame-Options or a frame-ancestors CSP, your site can be embedded in iframes on malicious sites (clickjacking).',
        fix: "Set X-Frame-Options: SAMEORIGIN or use Content-Security-Policy: frame-ancestors 'self'.",
        snippet: '{ key: "X-Frame-Options", value: "SAMEORIGIN" }',
      },
      {
        header: 'referrer-policy',
        label: 'Referrer-Policy',
        description:
          'Without Referrer-Policy, the full URL (including sensitive paths) is sent as the Referer header to external sites.',
        fix: 'Set Referrer-Policy: strict-origin-when-cross-origin.',
        snippet:
          '{ key: "Referrer-Policy", value: "strict-origin-when-cross-origin" }',
      },
      {
        header: 'permissions-policy',
        label: 'Permissions-Policy',
        description:
          'Without Permissions-Policy, third-party scripts can request powerful browser features (camera, geolocation, microphone) without your explicit consent.',
        fix: 'Add Permissions-Policy restricting unused browser features.',
        snippet:
          '{ key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }',
      },
    ]

    const missingHeaders: string[] = []
    for (const def of securityHeaders) {
      const val = h[def.header] ?? ''
      if (def.header === 'x-frame-options') {
        const csp = h['content-security-policy'] ?? ''
        if (!val && !csp.includes('frame-ancestors'))
          missingHeaders.push(def.label)
      } else if (!val) {
        missingHeaders.push(def.label)
      }
    }

    if (missingHeaders.length >= 3) {
      checks.push(
        check(
          'security-headers',
          'Security headers',
          'security',
          'warning',
          `${missingHeaders.length} missing`,
          `Missing: ${missingHeaders.slice(0, 3).join(', ')}${missingHeaders.length > 3 ? '…' : ''}`,
          'Security headers protect users from XSS, clickjacking, MIME sniffing, and data leakage. Their absence signals poor server security hygiene.',
          'Add all recommended security headers in your Next.js next.config.js headers() function.',
          {
            snippet:
              '// next.config.js\nconst securityHeaders = [\n  { key: "X-Content-Type-Options", value: "nosniff" },\n  { key: "X-Frame-Options", value: "SAMEORIGIN" },\n  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },\n  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },\n  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },\n]\n\nmodule.exports = {\n  async headers() {\n    return [{ source: "/(.*)", headers: securityHeaders }]\n  },\n}',
            reference:
              'https://nextjs.org/docs/app/api-reference/next-config-js/headers',
            effort: 'low',
            impact: 'medium',
          }
        )
      )
    } else if (missingHeaders.length > 0) {
      checks.push(
        check(
          'security-headers',
          'Security headers',
          'security',
          'warning',
          `Missing: ${missingHeaders.join(', ')}`,
          `${missingHeaders.length} security header(s) missing`,
          'Missing security headers leave users exposed to browser-based attacks.',
          `Add missing headers: ${missingHeaders.join(', ')}.`,
          {
            snippet: `// next.config.js headers entry\n${missingHeaders.map((hdr) => `{ key: "${hdr}", value: "…" }`).join('\n')}`,
            effort: 'low',
            impact: 'low',
          }
        )
      )
    } else {
      checks.push(
        check(
          'security-headers',
          'Security headers',
          'security',
          'good',
          'All key headers present',
          'Security headers properly configured',
          'Strong security headers protect users and demonstrate professional server hygiene.',
          'Scan regularly at securityheaders.com. Consider adding Content-Security-Policy for maximum protection.'
        )
      )
    }
  }

  if (hostCheck) checks.push(hostCheck)

  return { checks, robots, sitemap, robotsDisallowed, sitemapHtml: firstBody }
}
