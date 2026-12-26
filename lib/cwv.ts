/**
 * Core Web Vitals via the Google PageSpeed Insights API v5.
 *
 * One PSI call returns two different kinds of data, and this module keeps them
 * apart on purpose:
 *  - field data: Chrome UX Report (CrUX) p75 values from real Chrome users over
 *    a trailing 28-day window. This is what Google's page experience signals use.
 *  - lab data: one simulated Lighthouse run. Useful for debugging, not a
 *    ranking input.
 *
 * Everything except `fetchPageSpeed` and `pageSpeedApiKey` is pure.
 */
import type { CheckResult } from '@/lib/scanner'

export type CwvRating = 'good' | 'needs-improvement' | 'poor'
export type CwvMetricId = 'lcp' | 'inp' | 'cls' | 'fcp' | 'ttfb' | 'tbt' | 'si'

export interface CwvMetric {
  id: CwvMetricId
  /** e.g. "Largest Contentful Paint" */
  label: string
  /** Milliseconds for time metrics; unitless score for CLS (e.g. 0.08) */
  value: number
  /** Formatted for display: "2.4 s", "180 ms", "0.08" */
  display: string
  rating: CwvRating
}

export interface CwvFieldData {
  /** 'url' when loadingExperience has data for this exact URL; 'origin' when we fell back to originLoadingExperience */
  scope: 'url' | 'origin'
  /** p75 values. Core set: lcp, inp, cls. Diagnostics when present: fcp, ttfb. */
  metrics: CwvMetric[]
  /**
   * true when lcp, inp and cls are all 'good'; false if any is not good.
   * INP is optional (often missing on low-traffic sites): without it the
   * assessment is made on LCP + CLS. null when LCP or CLS is missing.
   */
  passesCoreWebVitals: boolean | null
}

export interface CwvLabOpportunity {
  /** Lighthouse audit id, e.g. "render-blocking-resources" */
  id: string
  title: string
  /** e.g. "Est savings of 450 ms" / "Potential savings of 120 KiB" */
  displayValue: string
  /** Estimated ms saved when Lighthouse provides it, else null */
  savingsMs: number | null
}

export interface CwvLabData {
  /** Lighthouse performance category score 0–100, or null */
  performanceScore: number | null
  /** lab metrics: lcp, cls, tbt, fcp, si (when present) */
  metrics: CwvMetric[]
  /** Up to 6 failing audits with the largest savings, sorted desc by savingsMs (nulls last) */
  opportunities: CwvLabOpportunity[]
}

export type PageSpeedError =
  'rate-limited' | 'timeout' | 'invalid-key' | 'unreachable' | 'api-error'

export interface PageSpeedResult {
  url: string
  strategy: 'mobile' | 'desktop'
  /** ISO timestamp */
  fetchedAt: string
  /** null when CrUX has no data for URL or origin */
  field: CwvFieldData | null
  /** null when lighthouseResult is missing or carries no usable numbers */
  lab: CwvLabData | null
  /** Set when the call failed; field and lab are null in that case */
  error?: PageSpeedError
  errorMessage?: string
}

export interface FetchPageSpeedOptions {
  /** Appended as &key= when provided */
  apiKey?: string
  /** Default 'mobile' */
  strategy?: 'mobile' | 'desktop'
  /** Default 45_000 */
  timeoutMs?: number
  /** Injectable for tests; default global fetch */
  fetchImpl?: typeof fetch
}

// ── Constants ────────────────────────────────────────────────────────────────

const PSI_ENDPOINT =
  'https://www.googleapis.com/pagespeedonline/v5/runPagespeed'
const DEFAULT_TIMEOUT_MS = 45_000
const MAX_OPPORTUNITIES = 6
const MAX_ERROR_MESSAGE = 200

/** Thresholds per web.dev: value ≤ good → good; value > poor → poor. */
const THRESHOLDS: Record<CwvMetricId, { good: number; poor: number }> = {
  lcp: { good: 2500, poor: 4000 },
  inp: { good: 200, poor: 500 },
  cls: { good: 0.1, poor: 0.25 },
  fcp: { good: 1800, poor: 3000 },
  ttfb: { good: 800, poor: 1800 },
  tbt: { good: 200, poor: 600 },
  si: { good: 3400, poor: 5800 },
}

const LABELS: Record<CwvMetricId, string> = {
  lcp: 'Largest Contentful Paint',
  inp: 'Interaction to Next Paint',
  cls: 'Cumulative Layout Shift',
  fcp: 'First Contentful Paint',
  ttfb: 'Time to First Byte',
  tbt: 'Total Blocking Time',
  si: 'Speed Index',
}

/**
 * CrUX metric keys as PSI names them, in output order. INP was served under an
 * EXPERIMENTAL_ prefix before it became a Core Web Vital, so both are accepted.
 */
const FIELD_KEYS: ReadonlyArray<readonly [CwvMetricId, readonly string[]]> = [
  ['lcp', ['LARGEST_CONTENTFUL_PAINT_MS']],
  [
    'inp',
    ['INTERACTION_TO_NEXT_PAINT', 'EXPERIMENTAL_INTERACTION_TO_NEXT_PAINT'],
  ],
  ['cls', ['CUMULATIVE_LAYOUT_SHIFT_SCORE']],
  ['fcp', ['FIRST_CONTENTFUL_PAINT_MS']],
  ['ttfb', ['EXPERIMENTAL_TIME_TO_FIRST_BYTE']],
]

/** Lighthouse audit ids for the lab metrics, in output order. */
const LAB_AUDITS: ReadonlyArray<readonly [CwvMetricId, string]> = [
  ['lcp', 'largest-contentful-paint'],
  ['cls', 'cumulative-layout-shift'],
  ['tbt', 'total-blocking-time'],
  ['fcp', 'first-contentful-paint'],
  ['si', 'speed-index'],
]

/** Metric audits are measurements, not things to fix — never list them as opportunities. */
const METRIC_AUDIT_IDS: ReadonlySet<string> = new Set([
  ...LAB_AUDITS.map(([, auditId]) => auditId),
  'interactive',
  'max-potential-fid',
  'first-meaningful-paint',
])

// ── Narrowing helpers ────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Like finiteNumber, but also accepts numeric strings ("2300"). */
function looseNumber(value: unknown): number | null {
  if (typeof value === 'string' && value.trim() !== '') {
    return finiteNumber(Number(value))
  }
  return finiteNumber(value)
}

function positiveNumber(value: unknown): number | null {
  const n = finiteNumber(value)
  return n !== null && n > 0 ? n : null
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

// ── Rating and formatting ────────────────────────────────────────────────────

/**
 * Thresholds per web.dev. LCP good ≤2500ms, poor >4000; INP good ≤200, poor >500;
 * CLS good ≤0.1, poor >0.25; FCP good ≤1800, poor >3000; TTFB good ≤800, poor >1800;
 * TBT (lab) good ≤200, poor >600; SI good ≤3400, poor >5800.
 */
export function rateMetric(id: CwvMetricId, value: number): CwvRating {
  const { good, poor } = THRESHOLDS[id]
  if (value <= good) return 'good'
  if (value <= poor) return 'needs-improvement'
  return 'poor'
}

/**
 * "2.4 s" for ≥1000ms time metrics (one decimal), "180 ms" under 1000 (rounded),
 * CLS to 2 decimals ("0.08"; zero → "0").
 */
export function formatMetric(id: CwvMetricId, value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (id === 'cls') {
    // Round before toFixed: toFixed alone turns 0.045 into "0.04".
    const rounded = Math.round(value * 100) / 100
    return rounded === 0 ? '0' : rounded.toFixed(2)
  }
  const ms = Math.round(value)
  // Same reason: (1650 / 1000).toFixed(1) is "1.6", not "1.7".
  if (ms >= 1000) return `${(Math.round(ms / 100) / 10).toFixed(1)} s`
  return `${ms} ms`
}

/** Thresholds read better without padding: "2.5 s", "4 s", "200 ms", "0.1". */
function formatThreshold(id: CwvMetricId, value: number): string {
  if (id === 'cls') return String(value)
  return value >= 1000 ? `${value / 1000} s` : `${value} ms`
}

function buildMetric(id: CwvMetricId, value: number): CwvMetric {
  return {
    id,
    label: LABELS[id],
    value,
    display: formatMetric(id, value),
    rating: rateMetric(id, value),
  }
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

// ── Parsing: field data (CrUX) ───────────────────────────────────────────────

function parseFieldMetrics(experience: unknown): CwvMetric[] {
  if (!isRecord(experience) || !isRecord(experience.metrics)) return []
  const raw = experience.metrics
  const metrics: CwvMetric[] = []
  for (const [id, keys] of FIELD_KEYS) {
    for (const key of keys) {
      const entry = raw[key]
      if (!isRecord(entry)) continue
      const percentile = looseNumber(entry.percentile)
      if (percentile === null || percentile < 0) continue
      // PSI reports the CLS percentile multiplied by 100 (8 means 0.08).
      metrics.push(
        buildMetric(id, id === 'cls' ? percentile / 100 : percentile)
      )
      break
    }
  }
  return metrics
}

function assessCoreWebVitals(metrics: CwvMetric[]): boolean | null {
  const lcp = metrics.find((m) => m.id === 'lcp')
  const cls = metrics.find((m) => m.id === 'cls')
  const inp = metrics.find((m) => m.id === 'inp')
  if (!lcp || !cls) return null
  return [lcp, cls, inp].every((m) => !m || m.rating === 'good')
}

function parseField(json: Record<string, unknown>): CwvFieldData | null {
  const page = json.loadingExperience
  const pageMetrics = parseFieldMetrics(page)
  const pageIsOriginFallback = isRecord(page) && page.origin_fallback === true

  let scope: CwvFieldData['scope']
  let metrics: CwvMetric[]
  if (pageMetrics.length > 0 && !pageIsOriginFallback) {
    scope = 'url'
    metrics = pageMetrics
  } else {
    const originMetrics = parseFieldMetrics(json.originLoadingExperience)
    // With origin_fallback set, loadingExperience already holds origin-level numbers.
    metrics = originMetrics.length > 0 ? originMetrics : pageMetrics
    scope = 'origin'
  }
  if (metrics.length === 0) return null

  return { scope, metrics, passesCoreWebVitals: assessCoreWebVitals(metrics) }
}

// ── Parsing: lab data (Lighthouse) ───────────────────────────────────────────

function parseOpportunities(
  audits: Record<string, unknown>
): CwvLabOpportunity[] {
  const found: CwvLabOpportunity[] = []
  for (const [id, audit] of Object.entries(audits)) {
    if (METRIC_AUDIT_IDS.has(id) || !isRecord(audit)) continue
    const score = finiteNumber(audit.score)
    if (score === null || score >= 0.9) continue

    // Legacy shape: details.type === 'opportunity' with overallSavingsMs.
    // Lighthouse 12+ shape: metricSavings { LCP, FCP, … } on the audit itself.
    const details = isRecord(audit.details) ? audit.details : null
    const legacySavings =
      details && details.type === 'opportunity'
        ? positiveNumber(details.overallSavingsMs)
        : null
    const metricSavings = isRecord(audit.metricSavings)
      ? audit.metricSavings
      : null
    const lcpSavings = metricSavings ? positiveNumber(metricSavings.LCP) : null
    const fcpSavings = metricSavings ? positiveNumber(metricSavings.FCP) : null

    const savingsMs = legacySavings ?? lcpSavings ?? fcpSavings
    if (savingsMs === null) continue

    found.push({
      id,
      title: nonEmptyString(audit.title) ?? id,
      displayValue:
        typeof audit.displayValue === 'string' ? audit.displayValue.trim() : '',
      savingsMs: Math.round(savingsMs),
    })
  }

  return found
    .sort(
      (a, b) =>
        (b.savingsMs ?? -1) - (a.savingsMs ?? -1) || a.id.localeCompare(b.id)
    )
    .slice(0, MAX_OPPORTUNITIES)
}

function parseLab(json: Record<string, unknown>): CwvLabData | null {
  const lighthouse = json.lighthouseResult
  if (!isRecord(lighthouse)) return null

  const categories = isRecord(lighthouse.categories)
    ? lighthouse.categories
    : null
  const performance =
    categories && isRecord(categories.performance)
      ? categories.performance
      : null
  const rawScore = performance ? finiteNumber(performance.score) : null
  const performanceScore =
    rawScore !== null && rawScore >= 0 && rawScore <= 1
      ? Math.round(rawScore * 100)
      : null

  const audits = isRecord(lighthouse.audits) ? lighthouse.audits : {}
  const metrics: CwvMetric[] = []
  for (const [id, auditId] of LAB_AUDITS) {
    const audit = audits[auditId]
    if (!isRecord(audit)) continue
    const numericValue = finiteNumber(audit.numericValue)
    if (numericValue === null || numericValue < 0) continue
    // Lighthouse reports fractional ms; whole ms (and 3 decimals for CLS) is plenty.
    metrics.push(
      buildMetric(
        id,
        id === 'cls' ? roundTo(numericValue, 3) : Math.round(numericValue)
      )
    )
  }

  const opportunities = parseOpportunities(audits)

  // A lighthouseResult with nothing usable (e.g. a failed run) is not lab data.
  if (
    performanceScore === null &&
    metrics.length === 0 &&
    opportunities.length === 0
  ) {
    return null
  }
  return { performanceScore, metrics, opportunities }
}

// ── Errors ───────────────────────────────────────────────────────────────────

function truncateMessage(message: string, secret?: string): string {
  let text = message.replace(/\s+/g, ' ').trim()
  if (secret) text = text.split(secret).join('[redacted]')
  return text.length > MAX_ERROR_MESSAGE
    ? `${text.slice(0, MAX_ERROR_MESSAGE - 1)}…`
    : text
}

interface ApiFailure {
  error: PageSpeedError
  errorMessage: string
}

/** Classify a Google API error body: `{ error: { code, message, status } }`. */
function classifyApiError(
  httpStatus: number | null,
  body: unknown,
  secret?: string
): ApiFailure {
  const apiError = isRecord(body) && isRecord(body.error) ? body.error : null
  const code = httpStatus ?? (apiError ? finiteNumber(apiError.code) : null)
  const apiMessage = apiError ? nonEmptyString(apiError.message) : null
  const apiStatus = apiError ? nonEmptyString(apiError.status) : null

  let error: PageSpeedError = 'api-error'
  if (code === 429 || apiStatus === 'RESOURCE_EXHAUSTED') {
    error = 'rate-limited'
  } else if (
    code === 400 &&
    apiMessage !== null &&
    /API key (not valid|expired)/i.test(apiMessage)
  ) {
    error = 'invalid-key'
  }

  const fallback =
    code !== null
      ? `PageSpeed Insights API returned HTTP ${code}`
      : 'PageSpeed Insights API returned an error'
  return {
    error,
    errorMessage: truncateMessage(apiMessage ?? fallback, secret),
  }
}

function failure(
  url: string,
  strategy: 'mobile' | 'desktop',
  { error, errorMessage }: ApiFailure
): PageSpeedResult {
  return {
    url,
    strategy,
    fetchedAt: new Date().toISOString(),
    field: null,
    lab: null,
    error,
    errorMessage,
  }
}

function errorName(err: unknown): string {
  return isRecord(err) && typeof err.name === 'string' ? err.name : ''
}

function errorText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  return typeof err === 'string' && err ? err : 'Network request failed'
}

// ── Public: parse ────────────────────────────────────────────────────────────

/**
 * Pure: turn a raw PSI v5 JSON body into a PageSpeedResult. Never throws on
 * malformed input — returns field:null/lab:null. A Google error body
 * (`{ error: {...} }`) is mapped to `error`/`errorMessage`.
 */
export function parsePageSpeedResponse(
  json: unknown,
  url: string,
  strategy: 'mobile' | 'desktop'
): PageSpeedResult {
  if (!isRecord(json)) {
    return {
      url,
      strategy,
      fetchedAt: new Date().toISOString(),
      field: null,
      lab: null,
    }
  }
  if (isRecord(json.error)) {
    return failure(url, strategy, classifyApiError(null, json))
  }

  // Prefer the API's own analysis time so the same body always parses the same way.
  const analysedAt = nonEmptyString(json.analysisUTCTimestamp)
  const analysedMs = analysedAt ? Date.parse(analysedAt) : Number.NaN
  const fetchedAt = Number.isNaN(analysedMs)
    ? new Date().toISOString()
    : new Date(analysedMs).toISOString()

  let field: CwvFieldData | null = null
  let lab: CwvLabData | null = null
  try {
    field = parseField(json)
  } catch {
    field = null
  }
  try {
    lab = parseLab(json)
  } catch {
    lab = null
  }
  return { url, strategy, fetchedAt, field, lab }
}

// ── Public: fetch ────────────────────────────────────────────────────────────

/** Reads process.env.PAGESPEED_API_KEY (trimmed); returns undefined when unset/empty. */
export function pageSpeedApiKey(): string | undefined {
  const key = process.env.PAGESPEED_API_KEY?.trim()
  return key ? key : undefined
}

/**
 * Never throws; maps failures to `error`. 429 → 'rate-limited'; 400 with
 * "API key not valid" → 'invalid-key'; AbortError/TimeoutError → 'timeout';
 * network failure → 'unreachable'; other non-2xx → 'api-error' (errorMessage
 * carries the API's error.message, truncated to 200 chars). Requests
 * `category=performance` only.
 */
export async function fetchPageSpeed(
  url: string,
  opts: FetchPageSpeedOptions = {}
): Promise<PageSpeedResult> {
  const strategy = opts.strategy ?? 'mobile'
  const apiKey = opts.apiKey?.trim() || undefined
  const timeoutMs =
    typeof opts.timeoutMs === 'number' &&
    Number.isFinite(opts.timeoutMs) &&
    opts.timeoutMs > 0
      ? opts.timeoutMs
      : DEFAULT_TIMEOUT_MS

  try {
    const fetchImpl = opts.fetchImpl ?? globalThis.fetch
    const params = new URLSearchParams({
      url,
      strategy,
      category: 'performance',
    })
    if (apiKey) params.set('key', apiKey)

    const response = await fetchImpl(`${PSI_ENDPOINT}?${params.toString()}`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    })
    // Read as text first: error pages from intermediaries are not always JSON.
    const text = await response.text()
    let body: unknown = null
    let isJson = true
    try {
      body = JSON.parse(text)
    } catch {
      isJson = false
    }

    if (!response.ok) {
      return failure(
        url,
        strategy,
        classifyApiError(response.status, body, apiKey)
      )
    }
    if (!isJson || !isRecord(body)) {
      return failure(url, strategy, {
        error: 'api-error',
        errorMessage:
          'PageSpeed Insights API returned a response that is not JSON',
      })
    }
    // A 2xx body that still carries `error` is mapped by the parser.
    return parsePageSpeedResponse(body, url, strategy)
  } catch (err) {
    const name = errorName(err)
    if (name === 'TimeoutError' || name === 'AbortError') {
      return failure(url, strategy, {
        error: 'timeout',
        errorMessage: `PageSpeed Insights did not respond within ${Math.round(timeoutMs / 1000)} s`,
      })
    }
    return failure(url, strategy, {
      error: 'unreachable',
      errorMessage: truncateMessage(errorText(err), apiKey),
    })
  }
}

// ── Public: audit checks ─────────────────────────────────────────────────────

type CoreMetricId = 'lcp' | 'inp' | 'cls'

const CORE_METRICS: readonly CoreMetricId[] = ['lcp', 'inp', 'cls']

const ABBREVIATIONS: Record<CwvMetricId, string> = {
  lcp: 'LCP',
  inp: 'INP',
  cls: 'CLS',
  fcp: 'FCP',
  ttfb: 'TTFB',
  tbt: 'TBT',
  si: 'Speed Index',
}

const STATUS_BY_RATING: Record<CwvRating, CheckResult['status']> = {
  good: 'good',
  'needs-improvement': 'warning',
  poor: 'critical',
}

const RANKING_CONTEXT =
  "Core Web Vitals are part of Google's page experience signals. They are a minor ranking input that acts more like a tiebreaker between pages of similar relevance than a major factor. Google assesses them at the 75th percentile of real Chrome users over a trailing 28-day window (Chrome UX Report), so a fix takes up to four weeks to show fully in this number."

interface CoreMetricCopy {
  what: string
  howToFix: string
  snippet: string
  reference: string
  effort: 'medium' | 'high'
}

const CORE_COPY: Record<CoreMetricId, CoreMetricCopy> = {
  lcp: {
    what: 'LCP is the time until the largest image or text block in the viewport is rendered, which approximates when the main content becomes visible.',
    howToFix:
      'Work through LCP in the order the browser does: (1) reduce server response time (TTFB) with caching or a CDN and remove redirects; (2) remove render-blocking CSS and synchronous scripts from <head>; (3) make the LCP resource discoverable in the initial HTML — do not lazy-load it, add fetchpriority="high", and preload it when it is a CSS background or inserted by JavaScript; (4) make it smaller — serve correctly sized responsive images (srcset/sizes) in AVIF or WebP.',
    snippet:
      '<!-- Only needed when the LCP image is not an <img> in the HTML -->\n<link rel="preload" as="image" href="/hero.avif" fetchpriority="high">\n\n<img src="/hero.avif" width="1200" height="600" fetchpriority="high" alt="…">',
    reference: 'https://web.dev/articles/lcp',
    effort: 'high',
  },
  inp: {
    what: 'INP is the delay between a click, tap or key press and the next frame the browser paints, reported for one of the slowest interactions of a visit.',
    howToFix:
      'Find the slow interactions first (Chrome DevTools Performance panel, or the web-vitals library with attribution). Then break up long tasks so no single task runs much beyond 50 ms, yield to the main thread before non-urgent work, reduce or defer third-party JavaScript, defer or split hydration so less script runs at load, and keep event handlers small — update the UI first and do the expensive work afterwards.',
    snippet:
      'async function onClick() {\n  showPendingState() // visible feedback first\n  // Let the browser paint before the heavy work\n  if (globalThis.scheduler?.yield) await scheduler.yield()\n  else await new Promise((resolve) => setTimeout(resolve, 0))\n  doExpensiveWork()\n}',
    reference: 'https://web.dev/articles/inp',
    effort: 'high',
  },
  cls: {
    what: 'CLS is a unitless score for how much visible content moves unexpectedly while the page is in use.',
    howToFix:
      'Reserve space before content arrives: set width and height (or CSS aspect-ratio) on images, video and iframes; give ad slots and embeds a fixed min-height; load web fonts with font-display plus size-adjust on the fallback font so text does not reflow on swap; and avoid inserting banners or other content above content that is already visible unless it follows a user action.',
    snippet:
      '<img src="/photo.jpg" width="800" height="450" alt="…">\n\n<div style="min-height: 250px"><!-- ad or embed slot --></div>\n\n<style>\n  @font-face {\n    font-family: "Brand Fallback";\n    src: local("Arial");\n    size-adjust: 105%; /* tune to match the web font */\n  }\n</style>',
    reference: 'https://web.dev/articles/cls',
    effort: 'medium',
  },
}

function ratingPhrase(metric: CwvMetric): string {
  const { good, poor } = THRESHOLDS[metric.id]
  const goodText = formatThreshold(metric.id, good)
  if (metric.rating === 'good') return `good (≤ ${goodText})`
  if (metric.rating === 'needs-improvement') {
    return `needs improvement (good is ≤ ${goodText})`
  }
  return `poor (above ${formatThreshold(metric.id, poor)}; good is ≤ ${goodText})`
}

function fieldCheck(
  metric: CwvMetric,
  field: CwvFieldData,
  strategy: 'mobile' | 'desktop'
): CheckResult {
  const id = metric.id as CoreMetricId
  const copy = CORE_COPY[id]
  const abbreviation = ABBREVIATIONS[id]
  const isGood = metric.rating === 'good'

  const scopePhrase =
    field.scope === 'url' ? 'on this URL' : 'across this origin'
  const scopeNote =
    field.scope === 'origin'
      ? ' (origin-level: there is not enough real-user data for this exact URL)'
      : ''
  const message = `p75 ${abbreviation} of real Chrome users ${scopePhrase} is ${metric.display} — ${ratingPhrase(metric)}${scopeNote}`

  let howToFix = isGood
    ? `No action needed. Keep watching it: this is a rolling 28-day figure, so a regression shows up gradually.`
    : copy.howToFix
  if (id === 'lcp' && !isGood) {
    const ttfb = field.metrics.find((m) => m.id === 'ttfb')
    if (ttfb && ttfb.rating !== 'good') {
      howToFix = `Real-user TTFB (p75) is ${ttfb.display}, and LCP cannot be faster than the server response — start there. ${howToFix}`
    }
  }

  const check: CheckResult = {
    id: `cwv-${id}`,
    label: `${metric.label} (field)`,
    category: 'performance',
    status: STATUS_BY_RATING[metric.rating],
    value: `${metric.display} (p75, ${strategy})`,
    message,
    whyItMatters: `${copy.what} ${RANKING_CONTEXT}`,
    howToFix,
    reference: copy.reference,
    effort: copy.effort,
  }
  if (!isGood) {
    check.impact = 'high'
    check.snippet = copy.snippet
  }
  return check
}

function formatOpportunity(opportunity: CwvLabOpportunity): string {
  if (opportunity.displayValue) {
    return `${opportunity.title} — ${opportunity.displayValue}`
  }
  if (opportunity.savingsMs !== null) {
    return `${opportunity.title} — est. savings of ${formatMetric('lcp', opportunity.savingsMs)}`
  }
  return opportunity.title
}

function labCheck(
  lab: CwvLabData,
  score: number,
  result: PageSpeedResult
): CheckResult {
  const status: CheckResult['status'] =
    score >= 90 ? 'good' : score >= 50 ? 'warning' : 'critical'

  const summary = (['lcp', 'tbt', 'cls'] as const)
    .map((id) => lab.metrics.find((m) => m.id === id))
    .filter((m): m is CwvMetric => m !== undefined)
    .map((m) => `${ABBREVIATIONS[m.id]} ${m.display}`)
  const message =
    summary.length > 0
      ? `Lab run (${result.strategy}): ${summary.join(', ')}`
      : `Lighthouse performance score is ${score} / 100 in one ${result.strategy} lab run`

  // Listed in `howToFix` only: `evidence` on a check is a list of URLs.
  const opportunities = lab.opportunities.map(formatOpportunity)
  const fullReport = `Full report: https://pagespeed.web.dev/analysis?url=${encodeURIComponent(result.url)}`
  let howToFix: string
  if (opportunities.length > 0) {
    const list = opportunities.map((line, i) => `${i + 1}. ${line}`).join('; ')
    howToFix = `Audits with the largest estimated savings in this run: ${list}. Savings are Lighthouse estimates, not guarantees — re-test after each change. ${fullReport}`
  } else if (status === 'good') {
    howToFix = `No action needed. ${fullReport}`
  } else {
    howToFix = `Lighthouse reported no audits with estimated load-time savings for this run. Check the diagnostics in the full report (main-thread work, third-party code, layout shifts). ${fullReport}`
  }

  const check: CheckResult = {
    id: 'lab-performance',
    label: 'Lighthouse performance (lab)',
    category: 'performance',
    status,
    value: `${score} / 100 (${result.strategy} lab)`,
    message,
    whyItMatters:
      'Lab data is a single simulated page load run by Lighthouse under emulated device and network conditions. It is a debugging aid: it shows what slows this page down, and the score varies from run to run. Google does not use Lighthouse scores for ranking — the Core Web Vitals in its page experience signals come from real-user field data.',
    howToFix,
    reference:
      'https://developer.chrome.com/docs/lighthouse/performance/performance-scoring',
  }
  if (status !== 'good') {
    check.effort = 'medium'
    check.impact = 'medium'
  }
  return check
}

function noFieldDataCheck(): CheckResult {
  return {
    id: 'cwv-field-data',
    label: 'Core Web Vitals field data',
    category: 'performance',
    status: 'good',
    value: 'Not enough real-user data',
    message:
      'The Chrome UX Report has no data for this URL or its origin (usually because traffic is too low), so only lab numbers are available',
    whyItMatters:
      'The Chrome UX Report only publishes data for URLs and origins with enough visits from Chrome users who share usage statistics. Missing data is not a penalty and says nothing about how fast the page is — it means there is no real-user Core Web Vitals assessment to report yet.',
    howToFix:
      'Nothing to fix. Use the lab results as a guide in the meantime. To see real-user numbers before the Chrome UX Report has enough data, collect your own with the open-source web-vitals JavaScript library or a real-user monitoring tool.',
    reference: 'https://developer.chrome.com/docs/crux/methodology',
  }
}

/**
 * Pure: convert a result into audit checks for the 'performance' category.
 * Emits only what was measured; returns [] when the call failed or there is
 * neither field nor lab data.
 */
export function cwvChecks(result: PageSpeedResult): CheckResult[] {
  if (result.error) return []
  const { field, lab } = result
  if (!field && !lab) return []

  const checks: CheckResult[] = []
  if (field) {
    for (const id of CORE_METRICS) {
      const metric = field.metrics.find((m) => m.id === id)
      if (metric) checks.push(fieldCheck(metric, field, result.strategy))
    }
  } else {
    checks.push(noFieldDataCheck())
  }
  if (lab && lab.performanceScore !== null) {
    checks.push(labCheck(lab, lab.performanceScore, result))
  }
  return checks
}
