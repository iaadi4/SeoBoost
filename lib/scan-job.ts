import prisma from '@/lib/prisma'
import {
  coverageFromSession,
  crawlIsDone,
  crawlTick,
  finalizeReport,
  startCrawl,
  type CrawlCoverage,
  type CrawlSession,
  type ReportExtras,
  type SEOReport,
} from '@/lib/scanner'
import { HOBBY_MAX_PAGES, PAGES_PER_TICK } from '@/lib/crawl-limits'
import { fetchPageSpeed, pageSpeedApiKey } from '@/lib/cwv'
import { checkExternalLinks } from '@/lib/external-links'
import { jsonSafe, toStoredJson } from '@/lib/json-safe'
import {
  compactReport,
  hostKey,
  hydrateReport,
  pageFromRow,
  summaryColumns,
  toScanPageRow,
} from '@/lib/report-store'
import type { RecordedPage } from '@/lib/report-types'

export { canTickReport } from '@/lib/crawl-limits'

/** Session format written by this version of the scanner. */
export const SCAN_ENGINE_VERSION = 3

/** Prevents overlapping ticks. A tick is time-boxed well inside this; ownership is checked before commit. */
export const TICK_LOCK_MS = 90_000

/** Crawl time per tick. Fetches already in flight may run a little past it. */
export const TICK_CRAWL_MS = 20_000

/** Abandoned `running` jobs fail on the next tick instead of staying running forever. */
export const STALE_SCAN_MS = 6 * 60 * 60_000

/** A background runner that has not checked in for this long is presumed dead. */
export const RUNNER_QUIET_MS = 45_000

/**
 * How long one invocation keeps starting new ticks, measured from when the
 * invocation began. The routes allow 300 s; the remainder covers a tick that
 * starts just inside the budget and the hand-off request after it.
 */
export const RUNNER_BUDGET_MS = 230_000

export type ScanPhase = 'crawl' | 'extras'

export type ScanJobStatus = 'running' | 'complete' | 'failed'

export type ScanApiErrorCode =
  | 'UNAUTHENTICATED'
  | 'SCAN_CAP'
  | 'DOMAIN_INVALID'
  | 'URL_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'REPORT_ID_REQUIRED'
  | 'SCAN_FAILED'

export const SCAN_API_ERROR_MESSAGES: Record<ScanApiErrorCode, string> = {
  UNAUTHENTICATED: 'Sign in to start or continue a scan.',
  SCAN_CAP: 'Free plan is limited to 3 scans. Upgrade to Pro for unlimited scans.',
  DOMAIN_INVALID:
    'Enter a valid domain or URL, like example.com or https://example.com.',
  URL_REQUIRED: 'A website URL is required.',
  FORBIDDEN: 'Only the report owner can continue this scan.',
  NOT_FOUND: 'Scan report not found.',
  REPORT_ID_REQUIRED: 'Report id is required.',
  SCAN_FAILED: 'Scan failed. Please try again later.',
}

export function scanApiErrorPayload(
  code: ScanApiErrorCode,
  message?: string
): { error: string; code: ScanApiErrorCode } {
  return { error: message ?? SCAN_API_ERROR_MESSAGES[code], code }
}

export type RunningScanPayload = {
  status: 'running'
  /** Absent on sessions written before the link-graph engine. */
  version?: number
  phase?: ScanPhase
  domainInput: string
  crawl: CrawlSession
  lockedAt: number | null
  lockId?: string | null
  startedAt?: number
  /** Last time a background runner worked on this scan. */
  runnerSeenAt?: number
  /** Lets one server invocation hand the scan to the next. Never sent to clients. */
  resumeToken?: string
  progress: CrawlCoverage
}

export type FailedScanPayload = {
  status: 'failed'
  error: string
}

export type CompleteScanPayload = SEOReport & { status: 'complete' }

export type StoredScanPayload =
  | RunningScanPayload
  | FailedScanPayload
  | CompleteScanPayload

/** What a browser is told about a scan: never the crawl session itself. */
export type ScanStatusView =
  | { status: 'running'; phase: ScanPhase; progress: CrawlCoverage }
  | { status: 'failed'; error: string }
  | { status: 'complete' }

export function scanStatusView(payload: StoredScanPayload | null): ScanStatusView {
  if (!payload) return { status: 'failed', error: 'Scan data could not be read.' }
  if (payload.status === 'running') {
    return {
      status: 'running',
      phase: payload.phase ?? 'crawl',
      progress: payload.progress,
    }
  }
  if (payload.status === 'failed') return { status: 'failed', error: payload.error }
  return { status: 'complete' }
}

export function parseStoredScan(raw: string): StoredScanPayload | null {
  try {
    const data = JSON.parse(raw) as StoredScanPayload
    if (!data || typeof data !== 'object' || !('status' in data)) return null
    return data
  } catch {
    return null
  }
}

export function isRunningPayload(
  data: StoredScanPayload | null
): data is RunningScanPayload {
  return data?.status === 'running'
}

export function scanStartedAt(payload: RunningScanPayload): number {
  return payload.startedAt ?? payload.crawl?.startedAt ?? 0
}

export function isTickLocked(payload: RunningScanPayload, now = Date.now()): boolean {
  return payload.lockedAt != null && now - payload.lockedAt < TICK_LOCK_MS
}

export function isScanStale(payload: RunningScanPayload, now = Date.now()): boolean {
  return now - scanStartedAt(payload) > STALE_SCAN_MS
}

/** True while a background runner is, or was just, working on the scan. */
export function hasLiveRunner(payload: RunningScanPayload, now = Date.now()): boolean {
  if (isTickLocked(payload, now)) return true
  return payload.runnerSeenAt != null && now - payload.runnerSeenAt < RUNNER_QUIET_MS
}

export function holdsTickLock(
  payload: StoredScanPayload | null,
  lockId: string
): payload is RunningScanPayload {
  return isRunningPayload(payload) && payload.lockId === lockId
}

export async function createRunningScan(input: {
  userId: string
  domainUrl: string
  maxPages: number
}): Promise<{ id: string; payload: RunningScanPayload }> {
  const crawl = await startCrawl(input.domainUrl, {
    maxPages: input.maxPages,
    externalLinkSample: input.maxPages > HOBBY_MAX_PAGES ? 150 : 60,
  })
  const startedAt = Date.now()
  const payload: RunningScanPayload = {
    status: 'running',
    version: SCAN_ENGINE_VERSION,
    phase: 'crawl',
    domainInput: input.domainUrl,
    crawl,
    lockedAt: null,
    lockId: null,
    startedAt,
    resumeToken: crypto.randomUUID(),
    progress: coverageFromSession(crawl),
  }
  const saved = await prisma.domainReport.create({
    data: {
      userId: input.userId,
      domainUrl: input.domainUrl,
      host: hostKey(crawl.origin),
      score: 0,
      status: 'running',
      reportData: toStoredJson(payload),
    },
  })
  return { id: saved.id, payload }
}

async function markScanFailed(
  reportId: string,
  error: string
): Promise<FailedScanPayload> {
  const failed: FailedScanPayload = { status: 'failed', error }
  await prisma.domainReport.update({
    where: { id: reportId },
    data: { status: 'failed', reportData: toStoredJson(failed) },
  })
  return failed
}

async function readStoredScan(reportId: string): Promise<{
  status: string
  payload: StoredScanPayload | null
} | null> {
  const record = await prisma.domainReport.findUnique({ where: { id: reportId } })
  if (!record) return null
  return { status: record.status, payload: parseStoredScan(record.reportData) }
}

/** Move pages crawled this tick into their own rows and out of the session. */
async function flushPages(reportId: string, crawl: CrawlSession): Promise<void> {
  const pending = crawl.rawPages
  if (pending.length === 0) return
  const total = Math.max(crawl.pageCount ?? 0, pending.length)
  const firstSeq = total - pending.length
  await prisma.scanPage.createMany({
    data: pending.map((page, index) => {
      // Page text is whatever the site sent; make it storable first.
      const row = jsonSafe(toScanPageRow(reportId, firstSeq + index, page))
      return { ...row, data: row.data as object }
    }),
    skipDuplicates: true,
  })
  crawl.pageCount = total
  crawl.rawPages = []
}

async function loadPages(reportId: string): Promise<RecordedPage[]> {
  const rows = await prisma.scanPage.findMany({
    where: { reportId },
    orderBy: { seq: 'asc' },
    select: { data: true },
  })
  const pages: RecordedPage[] = []
  for (const row of rows) {
    const page = pageFromRow(row.data)
    if (page) pages.push(page)
  }
  return pages
}

/** Checks that need the whole crawl: outbound link sample and PageSpeed. */
async function gatherExtras(
  crawl: CrawlSession,
  pages: RecordedPage[]
): Promise<ReportExtras> {
  const apiKey = pageSpeedApiKey()
  const [external, pageSpeed] = await Promise.all([
    checkExternalLinks(pages as never, {
      userAgent: crawl.opts.userAgent,
      sample: crawl.opts.externalLinkSample,
      deadlineMs: 25_000,
    }).catch(() => null),
    apiKey
      ? fetchPageSpeed(`${crawl.origin}/`, {
          apiKey,
          strategy: 'mobile',
          timeoutMs: 40_000,
        }).catch(() => null)
      : Promise.resolve(null),
  ])
  return { external, cwv: pageSpeed ? [pageSpeed] : undefined }
}

type TickOutcome = { payload: StoredScanPayload; worked: boolean }

async function tickOnce(reportId: string, asRunner: boolean): Promise<TickOutcome> {
  const record = await prisma.domainReport.findUnique({ where: { id: reportId } })
  if (!record) {
    return { payload: { status: 'failed', error: 'Scan is not running' }, worked: false }
  }
  if (record.status !== 'running') {
    const existing = parseStoredScan(record.reportData)
    return {
      payload: existing ?? { status: 'failed', error: 'Scan is not running' },
      worked: false,
    }
  }

  const payload = parseStoredScan(record.reportData)
  if (!isRunningPayload(payload)) {
    return {
      payload: await markScanFailed(reportId, 'Scan payload is not running'),
      worked: false,
    }
  }

  const now = Date.now()
  if (isTickLocked(payload, now)) {
    return { payload, worked: false }
  }

  if (isScanStale(payload, now)) {
    return {
      payload: await markScanFailed(
        reportId,
        'Scan timed out before it finished. Start a new scan.'
      ),
      worked: false,
    }
  }

  if (payload.version != null && payload.version !== SCAN_ENGINE_VERSION) {
    return {
      payload: await markScanFailed(
        reportId,
        'The scanner was upgraded while this scan was running. Start a new scan.'
      ),
      worked: false,
    }
  }

  const lockId = crypto.randomUUID()
  const locked: RunningScanPayload = {
    ...payload,
    lockedAt: now,
    lockId,
    startedAt: scanStartedAt(payload),
    runnerSeenAt: asRunner ? now : payload.runnerSeenAt,
  }
  await prisma.domainReport.update({
    where: { id: reportId },
    data: { reportData: toStoredJson(locked) },
  })

  try {
    const phase: ScanPhase = payload.phase ?? 'crawl'
    let crawl = payload.crawl

    if (phase === 'crawl') {
      crawl = await crawlTick(payload.crawl, PAGES_PER_TICK, TICK_CRAWL_MS)
    }

    const latest = await readStoredScan(reportId)
    if (!holdsTickLock(latest?.payload ?? null, lockId)) {
      return { payload: latest?.payload ?? locked, worked: false }
    }

    if (phase === 'crawl') {
      await flushPages(reportId, crawl)

      const next: RunningScanPayload = {
        ...locked,
        version: SCAN_ENGINE_VERSION,
        phase: crawlIsDone(crawl) ? 'extras' : 'crawl',
        crawl,
        lockedAt: null,
        lockId: null,
        runnerSeenAt: asRunner ? Date.now() : payload.runnerSeenAt,
        progress: coverageFromSession(crawl),
      }
      await prisma.domainReport.update({
        where: { id: reportId },
        data: { reportData: toStoredJson(next) },
      })
      return { payload: next, worked: true }
    }

    const pages = await loadPages(reportId)
    const session: CrawlSession = { ...crawl, rawPages: pages }
    const extras = await gatherExtras(crawl, pages)

    const afterExtras = await readStoredScan(reportId)
    if (!holdsTickLock(afterExtras?.payload ?? null, lockId)) {
      return { payload: afterExtras?.payload ?? locked, worked: false }
    }

    const report = finalizeReport(session, extras)
    const complete: CompleteScanPayload = { ...compactReport(report), status: 'complete' }
    await prisma.domainReport.update({
      where: { id: reportId },
      data: {
        status: 'complete',
        completedAt: new Date(),
        host: hostKey(report.domain),
        ...summaryColumns(report),
        reportData: toStoredJson(complete),
      },
    })
    return { payload: complete, worked: true }
  } catch (error) {
    const latest = await readStoredScan(reportId)
    if (!holdsTickLock(latest?.payload ?? null, lockId)) {
      return { payload: latest?.payload ?? locked, worked: false }
    }
    return {
      payload: await markScanFailed(
        reportId,
        error instanceof Error ? error.message : 'Scan failed'
      ),
      worked: false,
    }
  }
}

/** Advance a scan by one step. Safe to call concurrently: one caller does the work. */
export async function processScanTick(reportId: string): Promise<StoredScanPayload> {
  return (await tickOnce(reportId, false)).payload
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Keep a scan moving without a browser attached. Runs ticks until the scan
 * finishes or this invocation's time budget is spent, then asks the tick
 * endpoint to start a fresh invocation so long crawls carry on.
 */
export async function runScanUntilDone(
  reportId: string,
  options: {
    budgetMs?: number
    continueUrl?: string
    /**
     * When the server invocation running this began. Work done before the
     * runner started (creating the scan, say) counts against the budget.
     */
    invokedAt?: number
  } = {}
): Promise<StoredScanPayload> {
  const deadline =
    (options.invokedAt ?? Date.now()) + (options.budgetMs ?? RUNNER_BUDGET_MS)
  let last: StoredScanPayload | null = null

  while (Date.now() < deadline) {
    const { payload, worked } = await tickOnce(reportId, true)
    last = payload
    if (payload.status !== 'running') return payload
    // Someone else holds the lock: wait for them rather than spin.
    if (!worked && Date.now() < deadline) await sleep(2_000)
  }

  // The budget was already spent before the first tick: hand over as it is.
  last ??= (await readStoredScan(reportId))?.payload ?? {
    status: 'failed',
    error: 'Scan is not running',
  }

  if (last.status === 'running' && options.continueUrl && last.resumeToken) {
    await handOver(options.continueUrl, reportId, last.resumeToken)
  }
  return last
}

const HAND_OVER_ATTEMPTS = 2

/**
 * Ask the tick endpoint to carry the scan on in a fresh invocation. A refusal
 * or a dropped request is tried once more; if that fails too it is logged,
 * and the owner's browser, if open, restarts the runner on its next poll.
 */
async function handOver(
  continueUrl: string,
  reportId: string,
  token: string
): Promise<boolean> {
  let failure = ''
  for (let attempt = 0; attempt < HAND_OVER_ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(500)
    try {
      const res = await fetch(continueUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: reportId, token }),
        signal: AbortSignal.timeout(10_000),
      })
      if (res.ok) return true
      failure = `HTTP ${res.status}`
      // The scan finished, failed or changed hands: nothing to retry.
      if (res.status === 403 || res.status === 404) break
    } catch (error) {
      failure = error instanceof Error ? error.message : 'request failed'
    }
  }
  console.error(`Scan ${reportId} could not hand over to a new invocation: ${failure}`)
  return false
}

/** Finished report for display, with derived groupings rebuilt. */
export function readCompleteReport(raw: string): SEOReport | null {
  const stored = parseStoredScan(raw)
  if (!stored || stored.status !== 'complete') return null
  if (!Array.isArray((stored as SEOReport).aggregatedChecks)) return null
  return hydrateReport(stored as SEOReport)
}
