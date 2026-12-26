import { afterEach, describe, expect, it, vi } from 'vitest'
import { finalizeReport, type CrawlSession } from '@/lib/scanner'
import {
  cwvChecks,
  fetchPageSpeed,
  formatMetric,
  pageSpeedApiKey,
  parsePageSpeedResponse,
  rateMetric,
  type CwvMetricId,
  type CwvRating,
  type PageSpeedResult,
} from '@/lib/cwv'

// ── Fixtures (hand-built, mirroring the PSI v5 response shape) ───────────────

const PAGE_URL = 'https://example.com/pricing?plan=pro&ref=a b'

function cruxMetric(percentile: number, category = 'FAST') {
  return {
    percentile,
    distributions: [
      { min: 0, max: 2500, proportion: 0.81 },
      { min: 2500, max: 4000, proportion: 0.12 },
      { min: 4000, proportion: 0.07 },
    ],
    category,
  }
}

function loadingExperience(
  metrics: Record<string, unknown> | undefined,
  extra: Record<string, unknown> = {}
) {
  return {
    id: 'https://example.com/pricing',
    ...(metrics ? { metrics } : {}),
    overall_category: 'FAST',
    initial_url: 'https://example.com/pricing',
    ...extra,
  }
}

const urlFieldMetrics = {
  CUMULATIVE_LAYOUT_SHIFT_SCORE: cruxMetric(8),
  EXPERIMENTAL_TIME_TO_FIRST_BYTE: cruxMetric(650),
  FIRST_CONTENTFUL_PAINT_MS: cruxMetric(1500),
  INTERACTION_TO_NEXT_PAINT: cruxMetric(180),
  LARGEST_CONTENTFUL_PAINT_MS: cruxMetric(2300),
}

const originFieldMetrics = {
  CUMULATIVE_LAYOUT_SHIFT_SCORE: cruxMetric(31, 'SLOW'),
  EXPERIMENTAL_TIME_TO_FIRST_BYTE: cruxMetric(1900, 'SLOW'),
  FIRST_CONTENTFUL_PAINT_MS: cruxMetric(2600, 'AVERAGE'),
  INTERACTION_TO_NEXT_PAINT: cruxMetric(340, 'AVERAGE'),
  LARGEST_CONTENTFUL_PAINT_MS: cruxMetric(4600, 'SLOW'),
}

function metricAudit(id: string, title: string, numericValue: number) {
  return {
    id,
    title,
    description: 'Learn more.',
    score: 0.5,
    scoreDisplayMode: 'numeric',
    displayValue: 'n/a',
    numericValue,
    numericUnit: id === 'cumulative-layout-shift' ? 'unitless' : 'millisecond',
  }
}

/** Legacy opportunity shape: details.type === 'opportunity' + overallSavingsMs. */
function legacyOpportunity(
  id: string,
  title: string,
  overallSavingsMs: number,
  score = 0
) {
  return {
    id,
    title,
    score,
    scoreDisplayMode: 'metricSavings',
    displayValue: `Est savings of ${overallSavingsMs} ms`,
    details: { type: 'opportunity', items: [], overallSavingsMs },
  }
}

/** Lighthouse 12+ shape: metricSavings on the audit, details is a plain table. */
function savingsAudit(
  id: string,
  title: string,
  metricSavings: Record<string, number>,
  score: number | null = 0.5,
  displayValue?: string
) {
  return {
    id,
    title,
    score,
    scoreDisplayMode: 'metricSavings',
    ...(displayValue === undefined ? {} : { displayValue }),
    metricSavings,
    details: { type: 'table', headings: [], items: [] },
  }
}

const labAudits = {
  'largest-contentful-paint': metricAudit(
    'largest-contentful-paint',
    'Largest Contentful Paint',
    3120.4
  ),
  'cumulative-layout-shift': metricAudit(
    'cumulative-layout-shift',
    'Cumulative Layout Shift',
    0.0214
  ),
  'total-blocking-time': metricAudit(
    'total-blocking-time',
    'Total Blocking Time',
    420.3
  ),
  'first-contentful-paint': metricAudit(
    'first-contentful-paint',
    'First Contentful Paint',
    1650.2
  ),
  'speed-index': metricAudit('speed-index', 'Speed Index', 3900.9),
  'render-blocking-resources': legacyOpportunity(
    'render-blocking-resources',
    'Eliminate render-blocking resources',
    450
  ),
  'image-delivery-insight': savingsAudit(
    'image-delivery-insight',
    'Improve image delivery',
    { FCP: 0, LCP: 800 },
    0.5,
    'Est savings of 120 KiB'
  ),
  'font-display-insight': savingsAudit(
    'font-display-insight',
    'Font display',
    { FCP: 60, LCP: 0 },
    0,
    ''
  ),
  // Passing, not applicable, and zero-savings audits must all be ignored.
  'uses-text-compression': legacyOpportunity(
    'uses-text-compression',
    'Enable text compression',
    300,
    1
  ),
  'modern-http-insight': savingsAudit(
    'modern-http-insight',
    'Modern HTTP',
    { FCP: 500, LCP: 500 },
    null
  ),
  'dom-size-insight': savingsAudit(
    'dom-size-insight',
    'Optimize DOM size',
    { INP: 0, TBT: 150 },
    0.5
  ),
  'unused-javascript': legacyOpportunity(
    'unused-javascript',
    'Reduce unused JavaScript',
    0
  ),
}

function lighthouseResult(
  audits: Record<string, unknown> = labAudits,
  score: number | null = 0.72
) {
  return {
    requestedUrl: 'https://example.com/pricing',
    finalUrl: 'https://example.com/pricing',
    lighthouseVersion: '13.0.1',
    fetchTime: '2026-12-26T10:00:03.120Z',
    runWarnings: [],
    configSettings: { formFactor: 'mobile', onlyCategories: ['performance'] },
    audits,
    categories: {
      performance: {
        id: 'performance',
        title: 'Performance',
        score,
        auditRefs: [{ id: 'largest-contentful-paint', weight: 25 }],
      },
    },
    timing: { total: 9123.4 },
  }
}

function fullResponse(overrides: Record<string, unknown> = {}) {
  return {
    captchaResult: 'CAPTCHA_NOT_NEEDED',
    kind: 'pagespeedonline#result',
    id: 'https://example.com/pricing',
    loadingExperience: loadingExperience(urlFieldMetrics),
    originLoadingExperience: loadingExperience(originFieldMetrics, {
      id: 'https://example.com',
    }),
    lighthouseResult: lighthouseResult(),
    analysisUTCTimestamp: '2026-12-26T10:00:05.000Z',
    ...overrides,
  }
}

const rateLimitBody = {
  error: {
    code: 429,
    message:
      "Quota exceeded for quota metric 'Queries' and limit 'Queries per day' of service 'pagespeedonline.googleapis.com' for consumer 'project_number:1'.",
    errors: [{ domain: 'global', reason: 'rateLimitExceeded' }],
    status: 'RESOURCE_EXHAUSTED',
  },
}

const invalidKeyBody = {
  error: {
    code: 400,
    message: 'API key not valid. Please pass a valid API key.',
    status: 'INVALID_ARGUMENT',
  },
}

function parse(json: unknown, strategy: 'mobile' | 'desktop' = 'mobile') {
  return parsePageSpeedResponse(json, PAGE_URL, strategy)
}

function fieldValue(result: PageSpeedResult, id: CwvMetricId) {
  return result.field?.metrics.find((m) => m.id === id)
}

/** A fetch stand-in that records the requested URLs. No network involved. */
function stubFetch(status: number, body: unknown) {
  const calls: string[] = []
  const inits: Array<RequestInit | undefined> = []
  const impl: typeof fetch = async (input, init) => {
    calls.push(String(input))
    inits.push(init)
    return new Response(
      typeof body === 'string' ? body : JSON.stringify(body),
      { status, headers: { 'content-type': 'application/json' } }
    )
  }
  return { impl, calls, inits }
}

function throwingFetch(error: unknown): typeof fetch {
  return async () => {
    throw error
  }
}

// ── rateMetric ───────────────────────────────────────────────────────────────

describe('rateMetric', () => {
  const boundaries: Array<[CwvMetricId, number, number, number]> = [
    // id, good limit, poor limit, smallest step above a limit
    ['lcp', 2500, 4000, 1],
    ['inp', 200, 500, 1],
    ['cls', 0.1, 0.25, 0.01],
    ['fcp', 1800, 3000, 1],
    ['ttfb', 800, 1800, 1],
    ['tbt', 200, 600, 1],
    ['si', 3400, 5800, 1],
  ]

  it.each(boundaries)(
    '%s: ≤ %d is good, ≤ %d needs improvement, above is poor',
    (id, good, poor, step) => {
      const rate = (value: number): CwvRating => rateMetric(id, value)
      expect(rate(0)).toBe('good')
      expect(rate(good)).toBe('good')
      expect(rate(good + step)).toBe('needs-improvement')
      expect(rate(poor)).toBe('needs-improvement')
      expect(rate(poor + step)).toBe('poor')
    }
  )

  it('uses the exact LCP boundaries from web.dev', () => {
    expect(rateMetric('lcp', 2500)).toBe('good')
    expect(rateMetric('lcp', 2501)).toBe('needs-improvement')
    expect(rateMetric('lcp', 4000)).toBe('needs-improvement')
    expect(rateMetric('lcp', 4001)).toBe('poor')
  })
})

// ── formatMetric ─────────────────────────────────────────────────────────────

describe('formatMetric', () => {
  it('shows seconds with one decimal from 1000 ms up', () => {
    expect(formatMetric('lcp', 2400)).toBe('2.4 s')
    expect(formatMetric('lcp', 1000)).toBe('1.0 s')
    expect(formatMetric('si', 12345)).toBe('12.3 s')
  })

  it('shows rounded milliseconds under 1000 ms', () => {
    expect(formatMetric('inp', 180)).toBe('180 ms')
    expect(formatMetric('tbt', 179.6)).toBe('180 ms')
    expect(formatMetric('ttfb', 0)).toBe('0 ms')
  })

  it('never prints "1000 ms" when rounding crosses the second boundary', () => {
    expect(formatMetric('fcp', 999.6)).toBe('1.0 s')
  })

  it('rounds half up instead of inheriting toFixed float artefacts', () => {
    expect(formatMetric('fcp', 1650)).toBe('1.7 s')
    expect(formatMetric('lcp', 2450)).toBe('2.5 s')
    expect(formatMetric('cls', 0.045)).toBe('0.05')
  })

  it('shows CLS to two decimals, and a bare 0 for zero', () => {
    expect(formatMetric('cls', 0.08)).toBe('0.08')
    expect(formatMetric('cls', 0.1)).toBe('0.10')
    expect(formatMetric('cls', 0.257)).toBe('0.26')
    expect(formatMetric('cls', 0)).toBe('0')
    expect(formatMetric('cls', 0.001)).toBe('0')
  })
})

// ── parsePageSpeedResponse ───────────────────────────────────────────────────

describe('parsePageSpeedResponse: field data', () => {
  it('parses URL-level field data from a full response', () => {
    const result = parse(fullResponse())

    expect(result.url).toBe(PAGE_URL)
    expect(result.strategy).toBe('mobile')
    expect(result.fetchedAt).toBe('2026-12-26T10:00:05.000Z')
    expect(result.error).toBeUndefined()
    expect(result.field?.scope).toBe('url')
    expect(result.field?.metrics.map((m) => m.id)).toEqual([
      'lcp',
      'inp',
      'cls',
      'fcp',
      'ttfb',
    ])
    expect(fieldValue(result, 'lcp')).toEqual({
      id: 'lcp',
      label: 'Largest Contentful Paint',
      value: 2300,
      display: '2.3 s',
      rating: 'good',
    })
    expect(fieldValue(result, 'inp')?.display).toBe('180 ms')
    expect(fieldValue(result, 'ttfb')?.value).toBe(650)
    expect(result.field?.passesCoreWebVitals).toBe(true)
  })

  it('divides the CLS percentile by 100', () => {
    const cls = fieldValue(parse(fullResponse()), 'cls')
    expect(cls?.value).toBe(0.08)
    expect(cls?.display).toBe('0.08')
    expect(cls?.rating).toBe('good')
  })

  it('rates from the percentile, not from the category string', () => {
    const result = parse(
      fullResponse({
        loadingExperience: loadingExperience({
          ...urlFieldMetrics,
          LARGEST_CONTENTFUL_PAINT_MS: cruxMetric(4200, 'FAST'),
        }),
      })
    )
    expect(fieldValue(result, 'lcp')?.rating).toBe('poor')
    expect(result.field?.passesCoreWebVitals).toBe(false)
  })

  it('reports origin scope when loadingExperience is an origin fallback', () => {
    const result = parse(
      fullResponse({
        loadingExperience: loadingExperience(originFieldMetrics, {
          origin_fallback: true,
        }),
        originLoadingExperience: undefined,
      })
    )
    expect(result.field?.scope).toBe('origin')
    expect(fieldValue(result, 'lcp')?.value).toBe(4600)
    expect(fieldValue(result, 'cls')?.value).toBe(0.31)
    expect(result.field?.passesCoreWebVitals).toBe(false)
  })

  it('falls back to originLoadingExperience when the URL has no metrics', () => {
    const result = parse(
      fullResponse({ loadingExperience: loadingExperience(undefined) })
    )
    expect(result.field?.scope).toBe('origin')
    expect(fieldValue(result, 'inp')).toMatchObject({
      value: 340,
      rating: 'needs-improvement',
    })
  })

  it('returns field: null when neither URL nor origin has data', () => {
    const result = parse(
      fullResponse({
        loadingExperience: loadingExperience(undefined),
        originLoadingExperience: loadingExperience(undefined),
      })
    )
    expect(result.field).toBeNull()
    expect(result.lab).not.toBeNull()
  })

  it('judges the assessment on LCP + CLS when INP is missing', () => {
    const withoutInp: Record<string, unknown> = { ...urlFieldMetrics }
    delete withoutInp.INTERACTION_TO_NEXT_PAINT

    const passing = parse(
      fullResponse({ loadingExperience: loadingExperience(withoutInp) })
    )
    expect(fieldValue(passing, 'inp')).toBeUndefined()
    expect(passing.field?.passesCoreWebVitals).toBe(true)

    const failing = parse(
      fullResponse({
        loadingExperience: loadingExperience({
          ...withoutInp,
          CUMULATIVE_LAYOUT_SHIFT_SCORE: cruxMetric(26, 'SLOW'),
        }),
      })
    )
    expect(failing.field?.passesCoreWebVitals).toBe(false)
  })

  it('fails the assessment when only INP is not good', () => {
    const result = parse(
      fullResponse({
        loadingExperience: loadingExperience({
          ...urlFieldMetrics,
          INTERACTION_TO_NEXT_PAINT: cruxMetric(201, 'AVERAGE'),
        }),
      })
    )
    expect(result.field?.passesCoreWebVitals).toBe(false)
  })

  it('leaves the assessment null when LCP or CLS is missing', () => {
    const result = parse(
      fullResponse({
        loadingExperience: loadingExperience({
          INTERACTION_TO_NEXT_PAINT: cruxMetric(120),
          FIRST_CONTENTFUL_PAINT_MS: cruxMetric(1200),
        }),
      })
    )
    expect(result.field?.metrics.map((m) => m.id)).toEqual(['inp', 'fcp'])
    expect(result.field?.passesCoreWebVitals).toBeNull()
  })
})

describe('parsePageSpeedResponse: lab data', () => {
  it('parses the performance score and lab metrics', () => {
    const lab = parse(fullResponse()).lab

    expect(lab?.performanceScore).toBe(72)
    expect(lab?.metrics.map((m) => [m.id, m.value, m.display])).toEqual([
      ['lcp', 3120, '3.1 s'],
      ['cls', 0.021, '0.02'],
      ['tbt', 420, '420 ms'],
      ['fcp', 1650, '1.7 s'],
      ['si', 3901, '3.9 s'],
    ])
    expect(lab?.metrics.map((m) => m.rating)).toEqual([
      'needs-improvement',
      'good',
      'needs-improvement',
      'good',
      'needs-improvement',
    ])
  })

  it('supports both the legacy opportunity shape and metricSavings', () => {
    expect(parse(fullResponse()).lab?.opportunities).toEqual([
      {
        id: 'image-delivery-insight',
        title: 'Improve image delivery',
        displayValue: 'Est savings of 120 KiB',
        savingsMs: 800,
      },
      {
        id: 'render-blocking-resources',
        title: 'Eliminate render-blocking resources',
        displayValue: 'Est savings of 450 ms',
        savingsMs: 450,
      },
      {
        id: 'font-display-insight',
        title: 'Font display',
        displayValue: '',
        savingsMs: 60,
      },
    ])
  })

  it('ignores passing, unscored, zero-savings and metric audits', () => {
    const audits = {
      ...labAudits,
      // A metric audit must never be listed, even if it carries savings.
      'largest-contentful-paint': {
        ...labAudits['largest-contentful-paint'],
        score: 0.2,
        metricSavings: { LCP: 5000 },
      },
    }
    const ids = parse(
      fullResponse({ lighthouseResult: lighthouseResult(audits) })
    ).lab?.opportunities.map((o) => o.id)

    expect(ids).toEqual([
      'image-delivery-insight',
      'render-blocking-resources',
      'font-display-insight',
    ])
  })

  it('sorts opportunities by savings and caps them at six', () => {
    const audits: Record<string, unknown> = {}
    const savings = [120, 900, 40, 610, 300, 75, 1500, 220]
    savings.forEach((ms, i) => {
      audits[`audit-${i}`] =
        i % 2 === 0
          ? legacyOpportunity(`audit-${i}`, `Audit ${i}`, ms)
          : savingsAudit(`audit-${i}`, `Audit ${i}`, { LCP: ms })
    })
    const opportunities = parse(
      fullResponse({ lighthouseResult: lighthouseResult(audits) })
    ).lab?.opportunities

    expect(opportunities?.map((o) => o.savingsMs)).toEqual([
      1500, 900, 610, 300, 220, 120,
    ])
    expect(opportunities).toHaveLength(6)
  })

  it('returns a null score when Lighthouse did not produce one', () => {
    const lab = parse(
      fullResponse({ lighthouseResult: lighthouseResult(labAudits, null) })
    ).lab
    expect(lab?.performanceScore).toBeNull()
    expect(lab?.metrics).toHaveLength(5)
  })

  it('returns lab: null when lighthouseResult is missing or empty', () => {
    expect(parse(fullResponse({ lighthouseResult: undefined })).lab).toBeNull()
    expect(parse(fullResponse({ lighthouseResult: {} })).lab).toBeNull()
    expect(parse(fullResponse({ lighthouseResult: {} })).field).not.toBeNull()
  })
})

describe('parsePageSpeedResponse: malformed input', () => {
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['an empty object', {}],
    ['a string', 'Too Many Requests'],
    ['a number', 42],
    ['an array', [fullResponse()]],
    [
      'wrongly typed sections',
      {
        loadingExperience: 'nope',
        originLoadingExperience: { metrics: [1, 2, 3] },
        lighthouseResult: { audits: 'nope', categories: { performance: 7 } },
      },
    ],
    [
      'wrongly typed values',
      {
        loadingExperience: {
          metrics: {
            LARGEST_CONTENTFUL_PAINT_MS: { percentile: 'fast' },
            CUMULATIVE_LAYOUT_SHIFT_SCORE: null,
            INTERACTION_TO_NEXT_PAINT: { percentile: -5 },
          },
        },
        lighthouseResult: {
          audits: {
            'largest-contentful-paint': { numericValue: '3s' },
            'some-audit': { score: 'low', details: null, metricSavings: [] },
          },
          categories: { performance: { score: 'high' } },
        },
      },
    ],
  ])('does not throw on %s', (_name, input) => {
    const result = parse(input, 'desktop')
    expect(result).toMatchObject({
      url: PAGE_URL,
      strategy: 'desktop',
      field: null,
      lab: null,
    })
    expect(result.error).toBeUndefined()
    expect(Number.isNaN(Date.parse(result.fetchedAt))).toBe(false)
  })

  it('maps a Google error body to an error result', () => {
    const result = parse(rateLimitBody)
    expect(result).toMatchObject({
      field: null,
      lab: null,
      error: 'rate-limited',
    })
    expect(result.errorMessage).toContain('Quota exceeded')
  })
})

// ── fetchPageSpeed ───────────────────────────────────────────────────────────

describe('fetchPageSpeed', () => {
  it('returns parsed field and lab data on success', async () => {
    const { impl } = stubFetch(200, fullResponse())
    const result = await fetchPageSpeed(PAGE_URL, { fetchImpl: impl })

    expect(result.error).toBeUndefined()
    expect(result.url).toBe(PAGE_URL)
    expect(result.strategy).toBe('mobile')
    expect(result.field?.scope).toBe('url')
    expect(result.lab?.performanceScore).toBe(72)
  })

  it('requests mobile performance data for the encoded URL, without a key', async () => {
    const { impl, calls, inits } = stubFetch(200, fullResponse())
    await fetchPageSpeed(PAGE_URL, { fetchImpl: impl })

    expect(calls).toHaveLength(1)
    const requested = new URL(calls[0])
    expect(requested.origin + requested.pathname).toBe(
      'https://www.googleapis.com/pagespeedonline/v5/runPagespeed'
    )
    expect(calls[0]).toContain('strategy=mobile')
    expect(calls[0]).toContain('category=performance')
    expect(calls[0]).toContain(
      'url=https%3A%2F%2Fexample.com%2Fpricing%3Fplan%3Dpro%26ref%3Da+b'
    )
    expect(requested.searchParams.get('url')).toBe(PAGE_URL)
    expect(requested.searchParams.getAll('category')).toEqual(['performance'])
    expect(requested.searchParams.has('key')).toBe(false)
    expect(calls[0]).not.toContain('key=')
    expect(inits[0]?.signal).toBeInstanceOf(AbortSignal)
  })

  it('appends key= and honours the strategy option', async () => {
    const { impl, calls } = stubFetch(200, fullResponse())
    const result = await fetchPageSpeed(PAGE_URL, {
      fetchImpl: impl,
      apiKey: 'AIzaTestKey123',
      strategy: 'desktop',
    })

    expect(calls[0]).toContain('key=AIzaTestKey123')
    expect(calls[0]).toContain('strategy=desktop')
    expect(result.strategy).toBe('desktop')
  })

  it('maps HTTP 429 to rate-limited', async () => {
    const { impl } = stubFetch(429, rateLimitBody)
    const result = await fetchPageSpeed(PAGE_URL, { fetchImpl: impl })

    expect(result).toMatchObject({
      field: null,
      lab: null,
      error: 'rate-limited',
    })
    expect(result.errorMessage).toContain('Quota exceeded')
    expect(result.errorMessage?.length).toBeLessThanOrEqual(200)
  })

  it('maps HTTP 400 "API key not valid" to invalid-key', async () => {
    const { impl } = stubFetch(400, invalidKeyBody)
    const result = await fetchPageSpeed(PAGE_URL, {
      fetchImpl: impl,
      apiKey: 'bad-key',
    })

    expect(result.error).toBe('invalid-key')
    expect(result.errorMessage).toBe(
      'API key not valid. Please pass a valid API key.'
    )
  })

  it('maps any other HTTP 400 to api-error', async () => {
    const { impl } = stubFetch(400, {
      error: {
        code: 400,
        message: 'Invalid value at url',
        status: 'INVALID_ARGUMENT',
      },
    })
    const result = await fetchPageSpeed('not a url', { fetchImpl: impl })
    expect(result.error).toBe('api-error')
    expect(result.errorMessage).toBe('Invalid value at url')
  })

  it('maps HTTP 500 to api-error with a truncated API message', async () => {
    const longMessage = `Lighthouse returned error: NO_FCP. ${'x'.repeat(400)}`
    const { impl } = stubFetch(500, {
      error: { code: 500, message: longMessage, status: 'INTERNAL' },
    })
    const result = await fetchPageSpeed(PAGE_URL, { fetchImpl: impl })

    expect(result.error).toBe('api-error')
    expect(result.errorMessage).toContain('Lighthouse returned error: NO_FCP')
    expect(result.errorMessage).toHaveLength(200)
    expect(result.field).toBeNull()
    expect(result.lab).toBeNull()
  })

  it('maps a non-JSON error page to api-error', async () => {
    const { impl } = stubFetch(502, '<html><body>Bad Gateway</body></html>')
    const result = await fetchPageSpeed(PAGE_URL, { fetchImpl: impl })
    expect(result.error).toBe('api-error')
    expect(result.errorMessage).toContain('502')
  })

  it('maps a 200 response that is not JSON to api-error', async () => {
    const { impl } = stubFetch(200, 'OK')
    const result = await fetchPageSpeed(PAGE_URL, { fetchImpl: impl })
    expect(result.error).toBe('api-error')
  })

  it('maps a thrown TimeoutError to timeout', async () => {
    const result = await fetchPageSpeed(PAGE_URL, {
      fetchImpl: throwingFetch(
        new DOMException('The operation timed out.', 'TimeoutError')
      ),
    })
    expect(result).toMatchObject({ field: null, lab: null, error: 'timeout' })
    expect(result.errorMessage).toContain('45 s')
  })

  it('maps a thrown AbortError to timeout', async () => {
    const result = await fetchPageSpeed(PAGE_URL, {
      fetchImpl: throwingFetch(
        new DOMException('This operation was aborted', 'AbortError')
      ),
    })
    expect(result.error).toBe('timeout')
  })

  it('aborts a request that outlives timeoutMs', async () => {
    const hanging: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal
        signal?.addEventListener('abort', () => reject(signal.reason))
      })
    const result = await fetchPageSpeed(PAGE_URL, {
      fetchImpl: hanging,
      timeoutMs: 20,
    })
    expect(result.error).toBe('timeout')
  })

  it('maps a thrown TypeError to unreachable, without leaking the key', async () => {
    const result = await fetchPageSpeed(PAGE_URL, {
      apiKey: 'AIzaSecretKey',
      fetchImpl: throwingFetch(
        new TypeError('fetch failed for ...&key=AIzaSecretKey')
      ),
    })
    expect(result).toMatchObject({
      field: null,
      lab: null,
      error: 'unreachable',
    })
    expect(result.errorMessage).toContain('fetch failed')
    expect(result.errorMessage).not.toContain('AIzaSecretKey')
  })
})

// ── pageSpeedApiKey ──────────────────────────────────────────────────────────

describe('pageSpeedApiKey', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('returns the trimmed key', () => {
    vi.stubEnv('PAGESPEED_API_KEY', '  AIzaTestKey123 \n')
    expect(pageSpeedApiKey()).toBe('AIzaTestKey123')
  })

  it('returns undefined when the variable is empty or blank', () => {
    vi.stubEnv('PAGESPEED_API_KEY', '')
    expect(pageSpeedApiKey()).toBeUndefined()
    vi.stubEnv('PAGESPEED_API_KEY', '   ')
    expect(pageSpeedApiKey()).toBeUndefined()
  })
})

// ── cwvChecks ────────────────────────────────────────────────────────────────

describe('cwvChecks', () => {
  const originResponse = () =>
    fullResponse({ loadingExperience: loadingExperience(undefined) })

  it('emits one check per core field metric plus the lab check', () => {
    const checks = cwvChecks(parse(fullResponse()))

    expect(checks.map((c) => c.id)).toEqual([
      'cwv-lcp',
      'cwv-inp',
      'cwv-cls',
      'lab-performance',
    ])
    expect(checks.map((c) => c.label)).toEqual([
      'Largest Contentful Paint (field)',
      'Interaction to Next Paint (field)',
      'Cumulative Layout Shift (field)',
      'Lighthouse performance (lab)',
    ])
    expect(new Set(checks.map((c) => c.category))).toEqual(
      new Set(['performance'])
    )
  })

  it('describes good URL-level field data', () => {
    const [lcp, inp, cls] = cwvChecks(parse(fullResponse()))

    expect(lcp).toMatchObject({
      status: 'good',
      value: '2.3 s (p75, mobile)',
      message:
        'p75 LCP of real Chrome users on this URL is 2.3 s — good (≤ 2.5 s)',
      reference: 'https://web.dev/articles/lcp',
      effort: 'high',
    })
    expect(lcp.impact).toBeUndefined()
    expect(inp).toMatchObject({
      status: 'good',
      value: '180 ms (p75, mobile)',
      reference: 'https://web.dev/articles/inp',
      effort: 'high',
    })
    expect(inp.message).toContain('good (≤ 200 ms)')
    expect(cls).toMatchObject({
      status: 'good',
      value: '0.08 (p75, mobile)',
      reference: 'https://web.dev/articles/cls',
      effort: 'medium',
    })
    expect(cls.message).toContain('good (≤ 0.1)')
  })

  it('maps needs-improvement to warning and poor to critical, at origin scope', () => {
    const [lcp, inp, cls] = cwvChecks(parse(originResponse(), 'desktop'))

    expect(lcp).toMatchObject({
      id: 'cwv-lcp',
      status: 'critical',
      value: '4.6 s (p75, desktop)',
      impact: 'high',
    })
    expect(lcp.message).toContain('across this origin is 4.6 s — poor')
    expect(lcp.message).toContain('origin-level')
    expect(lcp.message).not.toContain('on this URL')
    // Field TTFB is poor too, so the fix advice leads with it.
    expect(lcp.howToFix).toContain('TTFB (p75) is 1.9 s')
    expect(lcp.howToFix).toContain('fetchpriority')

    expect(inp).toMatchObject({ status: 'warning', impact: 'high' })
    expect(inp.message).toContain(
      'across this origin is 340 ms — needs improvement (good is ≤ 200 ms)'
    )
    expect(inp.howToFix).toContain('long tasks')

    expect(cls).toMatchObject({
      status: 'critical',
      value: '0.31 (p75, desktop)',
      impact: 'high',
      effort: 'medium',
    })
    expect(cls.howToFix).toContain('width and height')
  })

  it('keeps the ranking claim restrained and names the data source', () => {
    const checks = cwvChecks(parse(fullResponse()))
    for (const check of checks.filter((c) => c.id.startsWith('cwv-'))) {
      expect(check.whyItMatters).toContain('page experience')
      expect(check.whyItMatters).toContain('tiebreaker')
      expect(check.whyItMatters).toContain('28-day')
      expect(check.whyItMatters).not.toMatch(/major ranking factor/i)
    }
  })

  it('skips the INP check when INP was not measured', () => {
    const withoutInp: Record<string, unknown> = { ...urlFieldMetrics }
    delete withoutInp.INTERACTION_TO_NEXT_PAINT
    const checks = cwvChecks(
      parse(fullResponse({ loadingExperience: loadingExperience(withoutInp) }))
    )
    expect(checks.map((c) => c.id)).toEqual([
      'cwv-lcp',
      'cwv-cls',
      'lab-performance',
    ])
  })

  it('summarises the lab run and lists opportunities in the fix text', () => {
    const lab = cwvChecks(parse(fullResponse())).find(
      (c) => c.id === 'lab-performance'
    )

    expect(lab).toMatchObject({
      status: 'warning',
      value: '72 / 100 (mobile lab)',
      message: 'Lab run (mobile): LCP 3.1 s, TBT 420 ms, CLS 0.02',
    })
    // `evidence` is a list of URLs; audit names do not belong in it.
    expect(lab?.evidence).toBeUndefined()
    expect(lab?.affected).toBeUndefined()
    expect(lab?.howToFix).toContain(
      '3. Font display — est. savings of 60 ms'
    )
    expect(lab?.howToFix).toContain(
      '1. Improve image delivery — Est savings of 120 KiB'
    )
    expect(lab?.howToFix).toContain('Eliminate render-blocking resources')
    expect(lab?.whyItMatters).toContain('single simulated')
    expect(lab?.whyItMatters).toContain('does not use Lighthouse scores')
    expect(lab?.whyItMatters).toContain('field data')
  })

  it.each([
    [1, 'good'],
    [0.9, 'good'],
    [0.89, 'warning'],
    [0.5, 'warning'],
    [0.49, 'critical'],
    [0, 'critical'],
  ])('rates a lab score of %d as %s', (score, status) => {
    const lab = cwvChecks(
      parse(
        fullResponse({ lighthouseResult: lighthouseResult(labAudits, score) })
      )
    ).find((c) => c.id === 'lab-performance')
    expect(lab?.status).toBe(status)
  })

  it('omits the lab check when the score is null', () => {
    const checks = cwvChecks(
      parse(
        fullResponse({ lighthouseResult: lighthouseResult(labAudits, null) })
      )
    )
    expect(checks.map((c) => c.id)).toEqual(['cwv-lcp', 'cwv-inp', 'cwv-cls'])
  })

  it('adds an informational check when only lab data exists', () => {
    const checks = cwvChecks(
      parse(
        fullResponse({
          loadingExperience: loadingExperience(undefined),
          originLoadingExperience: undefined,
        })
      )
    )

    expect(checks.map((c) => c.id)).toEqual([
      'cwv-field-data',
      'lab-performance',
    ])
    expect(checks[0]).toMatchObject({
      label: 'Core Web Vitals field data',
      category: 'performance',
      status: 'good',
      value: 'Not enough real-user data',
    })
    expect(checks[0].message).toContain('only lab numbers are available')
  })

  it('does not add the informational check when field data exists', () => {
    const ids = cwvChecks(parse(originResponse())).map((c) => c.id)
    expect(ids).not.toContain('cwv-field-data')
  })

  it('emits nothing when the call failed', async () => {
    const { impl } = stubFetch(429, rateLimitBody)
    const failed = await fetchPageSpeed(PAGE_URL, { fetchImpl: impl })
    expect(cwvChecks(failed)).toEqual([])

    // Even if a caller hands over data alongside an error, the error wins.
    expect(cwvChecks({ ...parse(fullResponse()), error: 'api-error' })).toEqual(
      []
    )
  })

  it('emits nothing when there is neither field nor lab data', () => {
    expect(cwvChecks(parse({}))).toEqual([])
  })
})

describe('Lighthouse check in a finished report', () => {
  it('is one site-level finding with no affected-URL rows', () => {
    const session: CrawlSession = {
      origin: 'https://example.com',
      opts: {
        maxPages: 50,
        fetchTimeoutMs: 10_000,
        stripTrackingParams: true,
        userAgent: 'cwv-test',
        politenessDelayMs: 0,
        fetchRetries: 0,
        concurrency: 1,
        externalLinkSample: 0,
      },
      queue: [],
      queued: [],
      visited: [],
      discovered: [],
      rawPages: [],
      domainChecks: [],
      robotsDisallowed: [],
      lastFetchAt: 0,
      startedAt: Date.now(),
    }

    const report = finalizeReport(session, { cwv: [parse(fullResponse())] })
    const lab = report.aggregatedChecks.find((c) => c.id === 'lab-performance')

    expect(lab?.status).toBe('warning')
    expect(lab?.issueCount).toBe(1)
    expect(lab?.pageBreakdown).toBeUndefined()
    expect(lab?.worstPage).toBeUndefined()
  })
})
