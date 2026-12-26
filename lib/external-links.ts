import type { CheckResult, CrawledPage, LinkIssue } from '@/lib/report-types'
import { publicFetch } from '@/lib/safe-fetch'
import { assertPublicUrl } from '@/lib/url-safety'

/**
 * Status-checks a sample of outbound links. Only definite failures count as
 * broken (404, 410, or a host that does not resolve): many sites answer bots
 * with 403 or 429, which says nothing about what a visitor would see.
 */

export interface ExternalLinkResult {
  url: string
  /** HTTP status, or 0 when no response arrived. */
  status: number
  broken: boolean
  /** True when the link was refused before any request, so nothing was checked. */
  skipped?: boolean
}

export interface ExternalLinkReport {
  /** Unique external URLs found across crawled pages. */
  total: number
  checked: number
  broken: LinkIssue[]
}

export interface ExternalCheckOptions {
  userAgent: string
  sample: number
  timeoutMs?: number
  concurrency?: number
  /** Stop starting new requests after this many ms. */
  deadlineMs?: number
  fetchImpl?: typeof fetch
}

const MAX_REDIRECT_HOPS = 5

function isDefinitelyBroken(status: number): boolean {
  return status === 404 || status === 410
}

async function probe(
  url: string,
  opts: Required<Pick<ExternalCheckOptions, 'userAgent' | 'timeoutMs'>> & {
    fetchImpl: typeof fetch
  }
): Promise<ExternalLinkResult> {
  // Redirects are followed by hand so that every hop is checked: a link on a
  // scanned page must not be able to bounce this request to an internal host.
  const request = async (method: 'HEAD' | 'GET'): Promise<Response> => {
    let current = url
    for (let hop = 0; ; hop++) {
      await assertPublicUrl(current)
      const res = await opts.fetchImpl(current, {
        method,
        redirect: 'manual',
        headers: {
          'User-Agent': opts.userAgent,
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(opts.timeoutMs),
      })
      const location =
        res.status >= 300 && res.status < 400
          ? res.headers.get('location')
          : null
      if (!location || hop >= MAX_REDIRECT_HOPS) return res
      await res.body?.cancel().catch(() => undefined)
      try {
        current = new URL(location, current).href
      } catch {
        return res
      }
    }
  }

  try {
    let res = await request('HEAD')
    // Some servers reject HEAD outright; a 404 on HEAD is confirmed with GET.
    if ([400, 403, 404, 405, 501].includes(res.status)) {
      res = await request('GET')
      await res.body?.cancel().catch(() => undefined)
    }
    return { url, status: res.status, broken: isDefinitelyBroken(res.status) }
  } catch (error) {
    const name = error instanceof Error ? error.name : ''
    if (name === 'UnsafeUrlError') {
      return { url, status: 0, broken: false, skipped: true }
    }
    const cause =
      error instanceof Error && error.cause && typeof error.cause === 'object'
        ? String((error.cause as { code?: unknown }).code ?? '')
        : ''
    // A domain that no longer resolves is a dead link; a timeout is not proof.
    const dead =
      name !== 'TimeoutError' && name !== 'AbortError' && cause === 'ENOTFOUND'
    return { url, status: 0, broken: dead }
  }
}

/** Spread the sample across hosts so one linked site cannot fill it. */
export function pickExternalSample(urls: string[], sample: number): string[] {
  if (urls.length <= sample) return urls
  const byHost = new Map<string, string[]>()
  for (const url of urls) {
    let host = ''
    try {
      host = new URL(url).hostname
    } catch {
      continue
    }
    const list = byHost.get(host) ?? []
    list.push(url)
    byHost.set(host, list)
  }
  const picked: string[] = []
  const queues = [...byHost.values()]
  for (let round = 0; picked.length < sample; round++) {
    let took = false
    for (const queue of queues) {
      if (round < queue.length && picked.length < sample) {
        picked.push(queue[round])
        took = true
      }
    }
    if (!took) break
  }
  return picked
}

export async function checkExternalLinks(
  pages: CrawledPage[],
  options: ExternalCheckOptions
): Promise<ExternalLinkReport | null> {
  if (options.sample <= 0) return null

  const sources = new Map<string, string>()
  for (const page of pages) {
    for (const url of page.externalLinks ?? []) {
      if (!sources.has(url)) sources.set(url, page.url)
    }
  }
  const all = [...sources.keys()]
  if (all.length === 0) return { total: 0, checked: 0, broken: [] }

  const targets = pickExternalSample(all, options.sample)
  const concurrency = options.concurrency ?? 8
  const deadline = Date.now() + (options.deadlineMs ?? 30_000)
  const probeOpts = {
    userAgent: options.userAgent,
    timeoutMs: options.timeoutMs ?? 6000,
    fetchImpl: options.fetchImpl ?? publicFetch,
  }

  const results: ExternalLinkResult[] = []
  let cursor = 0
  const worker = async () => {
    while (cursor < targets.length && Date.now() < deadline) {
      const url = targets[cursor++]
      results.push(await probe(url, probeOpts))
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))

  const broken: LinkIssue[] = results
    .filter((r) => r.broken)
    .map((r) => ({
      from: sources.get(r.url) ?? '',
      to: r.url,
      anchor: '',
      status: r.status,
    }))

  // Links refused as unsafe were never requested, so they are not "checked".
  const checked = results.filter((r) => !r.skipped).length
  return { total: all.length, checked, broken }
}

function pathOf(url: string): string {
  try {
    const u = new URL(url)
    return u.pathname + u.search || '/'
  } catch {
    return url
  }
}

export function externalLinkCheck(
  report: ExternalLinkReport | null
): CheckResult | null {
  if (!report || report.checked === 0) return null
  const scope =
    report.checked < report.total
      ? `${report.checked} of ${report.total} external links sampled`
      : `${report.checked} external ${report.checked === 1 ? 'link' : 'links'} checked`

  if (report.broken.length === 0) {
    return {
      id: 'broken-external-links',
      label: 'Broken external links',
      category: 'links',
      status: 'good',
      value: 'None found',
      message: `${scope}; none return 404/410 or point at a dead domain`,
      whyItMatters:
        'Working outbound links keep citations and references useful to readers.',
      howToFix: 'Re-check outbound links when you update older content.',
    }
  }

  return {
    id: 'broken-external-links',
    label: 'Broken external links',
    category: 'links',
    status: 'warning',
    value: `${report.broken.length} broken`,
    message: `${report.broken.length} outbound link${report.broken.length === 1 ? ' leads' : 's lead'} to a missing page or dead domain (${scope})`,
    whyItMatters:
      'A dead outbound link sends readers nowhere and makes the page look unmaintained. It is a quality and trust issue rather than a direct ranking factor.',
    howToFix:
      'Replace each link with a current source, link to an archived copy, or remove it.',
    effort: 'low',
    impact: 'low',
    affected: report.broken.map((link) => ({
      path: pathOf(link.from),
      url: link.from,
      status: 'warning' as const,
      value: `→ ${link.to}`,
      message: link.status
        ? `Outbound link returns HTTP ${link.status}`
        : 'Outbound link points at a domain that no longer resolves',
    })),
  }
}
