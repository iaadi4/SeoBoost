import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CrawlSession } from '@/lib/scanner'
import type { RunningScanPayload, StoredScanPayload } from '@/lib/scan-job'

const findUnique = vi.fn()
const update = vi.fn()
const createMany = vi.fn()
const findMany = vi.fn()
const crawlTick = vi.fn()
const finalizeReport = vi.fn()

vi.mock('@/lib/prisma', () => ({
  default: {
    domainReport: {
      findUnique,
      update,
      create: vi.fn(),
    },
    scanPage: {
      createMany,
      findMany,
    },
  },
}))

vi.mock('@/lib/scanner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/scanner')>()
  return {
    ...actual,
    crawlTick: (...args: unknown[]) => crawlTick(...args),
    finalizeReport: (...args: unknown[]) => finalizeReport(...args),
  }
})

const {
  RUNNER_QUIET_MS,
  STALE_SCAN_MS,
  TICK_LOCK_MS,
  hasLiveRunner,
  holdsTickLock,
  isScanStale,
  isTickLocked,
  parseStoredScan,
  processScanTick,
  runScanUntilDone,
  scanApiErrorPayload,
  scanStatusView,
} = await import('@/lib/scan-job')

function crawlSession(overrides: Partial<CrawlSession> = {}): CrawlSession {
  return {
    origin: 'https://example.com',
    opts: {
      maxPages: 50,
      fetchTimeoutMs: 10_000,
      stripTrackingParams: true,
      userAgent: 'test',
      politenessDelayMs: 0,
      fetchRetries: 0,
      concurrency: 1,
      externalLinkSample: 0,
    },
    queue: ['https://example.com/'],
    queued: ['https://example.com/'],
    visited: [],
    discovered: ['https://example.com/'],
    rawPages: [],
    domainChecks: [],
    robotsDisallowed: [],
    lastFetchAt: 0,
    startedAt: Date.now(),
    ...overrides,
  }
}

function runningPayload(
  overrides: Partial<RunningScanPayload> = {}
): RunningScanPayload {
  const startedAt = overrides.startedAt ?? Date.now()
  return {
    status: 'running',
    domainInput: 'https://example.com',
    crawl: crawlSession({ startedAt }),
    lockedAt: null,
    lockId: null,
    startedAt,
    progress: {
      crawled: 0,
      discovered: 1,
      cap: 50,
      stopReason: 'complete',
    },
    ...overrides,
  }
}

function store(record: {
  id?: string
  status: string
  reportData: string
}) {
  const row = { id: 'report-1', ...record }
  findUnique.mockImplementation(async () => ({ ...row }))
  update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
    Object.assign(row, data)
    return { ...row }
  })
  return row
}

describe('scan job helpers', () => {
  it('holds the tick lock for 90 seconds', () => {
    expect(TICK_LOCK_MS).toBe(90_000)
    const payload = runningPayload({ lockedAt: Date.now() - 10_000 })
    expect(isTickLocked(payload)).toBe(true)
    expect(isTickLocked(payload, Date.now() + TICK_LOCK_MS)).toBe(false)
  })

  it('treats jobs older than the stale window as abandoned', () => {
    const payload = runningPayload({
      startedAt: Date.now() - STALE_SCAN_MS - 1,
    })
    expect(isScanStale(payload)).toBe(true)
    expect(isScanStale(runningPayload({ startedAt: Date.now() }))).toBe(false)
  })

  it('sees a runner as alive while it holds the lock or has just checked in', () => {
    expect(hasLiveRunner(runningPayload())).toBe(false)
    expect(hasLiveRunner(runningPayload({ lockedAt: Date.now() - 1_000 }))).toBe(true)
    expect(hasLiveRunner(runningPayload({ runnerSeenAt: Date.now() - 1_000 }))).toBe(true)
    expect(
      hasLiveRunner(runningPayload({ runnerSeenAt: Date.now() - RUNNER_QUIET_MS - 1 }))
    ).toBe(false)
  })

  it('shows browsers a status view without the crawl session', () => {
    const view = scanStatusView(runningPayload({ resumeToken: 'secret' }))
    expect(view).toEqual({
      status: 'running',
      phase: 'crawl',
      progress: { crawled: 0, discovered: 1, cap: 50, stopReason: 'complete' },
    })
    expect(scanStatusView({ status: 'failed', error: 'nope' })).toEqual({
      status: 'failed',
      error: 'nope',
    })
    expect(scanStatusView(null).status).toBe('failed')
  })

  it('only treats the current lock id as the owner', () => {
    const payload = runningPayload({ lockId: 'lock-a' })
    expect(holdsTickLock(payload, 'lock-a')).toBe(true)
    expect(holdsTickLock(payload, 'lock-b')).toBe(false)
    expect(holdsTickLock({ status: 'failed', error: 'x' }, 'lock-a')).toBe(false)
  })

  it('returns clear API error codes for cap, auth, and invalid domain', () => {
    expect(scanApiErrorPayload('UNAUTHENTICATED')).toEqual({
      code: 'UNAUTHENTICATED',
      error: 'Sign in to start or continue a scan.',
    })
    expect(scanApiErrorPayload('SCAN_CAP').code).toBe('SCAN_CAP')
    expect(scanApiErrorPayload('DOMAIN_INVALID').error).toMatch(/example\.com/)
  })
})

describe('processScanTick', () => {
  beforeEach(() => {
    findUnique.mockReset()
    update.mockReset()
    crawlTick.mockReset()
    finalizeReport.mockReset()
    createMany.mockReset()
    findMany.mockReset()
    createMany.mockResolvedValue({ count: 0 })
    findMany.mockResolvedValue([])
  })

  it('moves crawled pages into their own rows and out of the session', async () => {
    const row = store({
      status: 'running',
      reportData: JSON.stringify(runningPayload({ version: 3, phase: 'crawl' })),
    })
    crawlTick.mockImplementation(async (crawl: CrawlSession) => ({
      ...crawl,
      queue: ['https://example.com/next'],
      pageCount: 2,
      rawPages: [crawledPage('/'), crawledPage('/about', ['https://example.com/'])],
    }))

    const result = await processScanTick('report-1')

    expect(result.status).toBe('running')
    expect(createMany).toHaveBeenCalledTimes(1)
    const written = createMany.mock.calls[0]![0]
    expect(written.skipDuplicates).toBe(true)
    expect(written.data.map((r: { seq: number; url: string }) => [r.seq, r.url])).toEqual([
      [0, 'https://example.com/'],
      [1, 'https://example.com/about'],
    ])
    expect(written.data[1].linkTargets).toEqual(['https://example.com/'])

    const saved = parseStoredScan(row.reportData)
    expect(saved?.status).toBe('running')
    if (saved?.status === 'running') {
      expect(saved.crawl.rawPages).toEqual([])
      expect(saved.crawl.pageCount).toBe(2)
      expect(saved.progress.crawled).toBe(2)
      expect(saved.phase).toBe('crawl')
      expect(saved.lockedAt).toBeNull()
    }
  })

  it('numbers later pages after the ones already stored', async () => {
    store({
      status: 'running',
      reportData: JSON.stringify(
        runningPayload({
          version: 3,
          phase: 'crawl',
          crawl: crawlSession({ pageCount: 5 }),
        })
      ),
    })
    crawlTick.mockImplementation(async (crawl: CrawlSession) => ({
      ...crawl,
      pageCount: 7,
      rawPages: [crawledPage('/f'), crawledPage('/g')],
    }))

    await processScanTick('report-1')

    expect(createMany.mock.calls[0]![0].data.map((r: { seq: number }) => r.seq)).toEqual([5, 6])
  })

  it('switches to the extras phase when the crawl is done, then completes', async () => {
    const row = store({
      status: 'running',
      reportData: JSON.stringify(runningPayload({ version: 3, phase: 'crawl' })),
    })
    crawlTick.mockImplementation(async (crawl: CrawlSession) => ({
      ...crawl,
      queue: [],
      pageCount: 1,
      rawPages: [crawledPage('/')],
    }))

    const first = await processScanTick('report-1')
    expect(first.status).toBe('running')
    if (first.status === 'running') expect(first.phase).toBe('extras')
    expect(finalizeReport).not.toHaveBeenCalled()

    findMany.mockResolvedValue([{ data: crawledPage('/') }])
    finalizeReport.mockReturnValue(finishedReport())

    const second = await processScanTick('report-1')

    expect(crawlTick).toHaveBeenCalledTimes(1)
    expect(second.status).toBe('complete')
    expect(finalizeReport.mock.calls[0]![0].rawPages).toHaveLength(1)
    expect(row.status).toBe('complete')
    expect(row).toMatchObject({
      score: 87,
      grade: 'B',
      pagesCrawled: 1,
      errorCount: 2,
      warningCount: 3,
      noticeCount: 4,
      host: 'example.com',
    })
    // Per-page checks live in page rows, not in the stored report.
    const stored = JSON.parse(row.reportData)
    expect(stored.pageAnalysis[0].checks).toEqual([])
    expect(stored.checksByCategory).toEqual({})
  })

  it('fails sessions written by a different engine version', async () => {
    store({
      status: 'running',
      reportData: JSON.stringify(runningPayload({ version: 99 })),
    })

    const result = await processScanTick('report-1')

    expect(result).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/upgraded/i),
    })
    expect(crawlTick).not.toHaveBeenCalled()
  })

  it('runs ticks back to back until the scan completes', async () => {
    store({
      status: 'running',
      reportData: JSON.stringify(runningPayload({ version: 3, phase: 'crawl' })),
    })
    let ticks = 0
    crawlTick.mockImplementation(async (crawl: CrawlSession) => {
      ticks++
      return {
        ...crawl,
        queue: ticks < 3 ? ['https://example.com/more'] : [],
        pageCount: ticks,
        rawPages: [crawledPage(`/p${ticks}`)],
      }
    })
    finalizeReport.mockReturnValue(finishedReport())

    const result = await runScanUntilDone('report-1', { budgetMs: 10_000 })

    expect(result.status).toBe('complete')
    expect(crawlTick).toHaveBeenCalledTimes(3)
    expect(createMany).toHaveBeenCalledTimes(3)
  })

  it('hands over to a new invocation when its time budget runs out', async () => {
    store({
      status: 'running',
      reportData: JSON.stringify(
        runningPayload({ version: 3, phase: 'crawl', resumeToken: 'resume-me' })
      ),
    })
    const fetchMock = vi.fn(async () => new Response('{}', { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      crawlTick.mockImplementation(async (crawl: CrawlSession) => {
        await new Promise((resolve) => setTimeout(resolve, 30))
        return { ...crawl, queue: ['https://example.com/more'], pageCount: 1, rawPages: [] }
      })
      const running = await runScanUntilDone('report-1', {
        budgetMs: 20,
        continueUrl: 'https://app.test/api/scan/tick',
      })

      expect(running.status).toBe('running')
      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
      expect(url).toBe('https://app.test/api/scan/tick')
      expect(JSON.parse(String(init.body))).toEqual({ id: 'report-1', token: 'resume-me' })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('counts time already spent in the invocation against its budget', async () => {
    store({
      status: 'running',
      reportData: JSON.stringify(
        runningPayload({ version: 3, phase: 'crawl', resumeToken: 'resume-me' })
      ),
    })
    const fetchMock = vi.fn(async () => new Response('{}', { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      crawlTick.mockImplementation(async (crawl: CrawlSession) => ({
        ...crawl,
        queue: ['https://example.com/more'],
        rawPages: [],
      }))

      // Creating the scan used up the whole budget before the runner began.
      const running = await runScanUntilDone('report-1', {
        budgetMs: 1_000,
        invokedAt: Date.now() - 5_000,
        continueUrl: 'https://app.test/api/scan/tick',
      })

      expect(crawlTick).not.toHaveBeenCalled()
      expect(running.status).toBe('running')
      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
      expect(JSON.parse(String(init.body))).toEqual({ id: 'report-1', token: 'resume-me' })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('tries the hand-over again when the tick endpoint answers with an error', async () => {
    store({
      status: 'running',
      reportData: JSON.stringify(
        runningPayload({ version: 3, phase: 'crawl', resumeToken: 'resume-me' })
      ),
    })
    const statuses = [503, 202]
    const fetchMock = vi.fn(
      async () => new Response('{}', { status: statuses.shift() ?? 500 })
    )
    vi.stubGlobal('fetch', fetchMock)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await runScanUntilDone('report-1', {
        budgetMs: 0,
        continueUrl: 'https://app.test/api/scan/tick',
      })

      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(logged).not.toHaveBeenCalled()
    } finally {
      logged.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('logs a hand-over that fails twice', async () => {
    store({
      id: 'report-1',
      status: 'running',
      reportData: JSON.stringify(
        runningPayload({ version: 3, phase: 'crawl', resumeToken: 'resume-me' })
      ),
    })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 500 }))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
    vi.stubGlobal('fetch', fetchMock)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await runScanUntilDone('report-1', {
        budgetMs: 0,
        continueUrl: 'https://app.test/api/scan/tick',
      })

      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(logged).toHaveBeenCalledTimes(1)
      expect(String(logged.mock.calls[0]?.[0])).toContain('report-1')
      expect(String(logged.mock.calls[0]?.[0])).toContain('fetch failed')
    } finally {
      logged.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('does not retry a hand-over the endpoint refuses outright', async () => {
    store({
      status: 'running',
      reportData: JSON.stringify(
        runningPayload({ version: 3, phase: 'crawl', resumeToken: 'resume-me' })
      ),
    })
    const fetchMock = vi.fn(async () => new Response('{}', { status: 403 }))
    vi.stubGlobal('fetch', fetchMock)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await runScanUntilDone('report-1', {
        budgetMs: 0,
        continueUrl: 'https://app.test/api/scan/tick',
      })

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(logged).toHaveBeenCalledTimes(1)
    } finally {
      logged.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('stores page text that Postgres would reject as cleaned text', async () => {
    store({
      status: 'running',
      reportData: JSON.stringify(runningPayload({ version: 3, phase: 'crawl' })),
    })
    const page = crawledPage('/emoji')
    // Half an emoji (a description cut mid-character) and a NUL from the site.
    page.checks[0]!.value = 'Great deals \ud83d'
    page.checks[0]!.message = 'Title\u0000 present'
    crawlTick.mockImplementation(async (crawl: CrawlSession) => ({
      ...crawl,
      queue: ['https://example.com/more'],
      pageCount: 1,
      rawPages: [page],
    }))

    const result = await processScanTick('report-1')

    expect(result.status).toBe('running')
    expect(createMany).toHaveBeenCalledTimes(1)
    const rows = (createMany.mock.calls[0]![0] as { data: Array<{ data: unknown }> }).data
    const written = JSON.stringify(rows)
    expect(written.isWellFormed()).toBe(true)
    expect(written).not.toMatch(/\\u0000|\\ud[89a-f][0-9a-f]{2}/i)
    const stored = rows[0]!.data as { checks: Array<{ value: string; message: string }> }
    expect(stored.checks[0]).toMatchObject({
      value: 'Great deals \ufffd',
      message: 'Title present',
    })
  })

  it('marks the job failed when crawlTick throws', async () => {
    store({
      status: 'running',
      reportData: JSON.stringify(runningPayload()),
    })
    crawlTick.mockRejectedValue(new Error('origin fetch exploded'))

    const result = await processScanTick('report-1')

    expect(result).toEqual({
      status: 'failed',
      error: 'origin fetch exploded',
    })
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'failed' }),
      })
    )
  })

  it('does not start work while the lock is held', async () => {
    store({
      status: 'running',
      reportData: JSON.stringify(
        runningPayload({ lockedAt: Date.now() - 1_000, lockId: 'held' })
      ),
    })

    const result = await processScanTick('report-1')

    expect(crawlTick).not.toHaveBeenCalled()
    expect(isRunningPayloadResult(result)).toBe(true)
    if (result.status === 'running') {
      expect(result.lockId).toBe('held')
    }
  })

  it('fails a stale running job instead of leaving it running', async () => {
    store({
      status: 'running',
      reportData: JSON.stringify(
        runningPayload({ startedAt: Date.now() - STALE_SCAN_MS - 5_000 })
      ),
    })

    const result = await processScanTick('report-1')

    expect(crawlTick).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      status: 'failed',
      error: expect.stringMatching(/timed out/i),
    })
  })

  it('does not overwrite the job when the lock was taken over', async () => {
    const row = store({
      status: 'running',
      reportData: JSON.stringify(runningPayload()),
    })
    crawlTick.mockImplementation(async () => {
      const current = parseStoredScan(row.reportData)
      if (current && current.status === 'running') {
        row.reportData = JSON.stringify({
          ...current,
          lockId: 'other-worker',
        })
      }
      throw new Error('should not fail the stolen job')
    })

    const result = await processScanTick('report-1')

    expect(result.status).toBe('running')
    expect(update.mock.calls.some((call) => call[0]?.data?.status === 'failed')).toBe(
      false
    )
  })

  it('marks corrupt running rows failed', async () => {
    store({
      status: 'running',
      reportData: JSON.stringify({ status: 'complete', summary: { score: 1 } }),
    })

    const result = await processScanTick('report-1')

    expect(result.status).toBe('failed')
    expect(crawlTick).not.toHaveBeenCalled()
  })
})

function crawledPage(path: string, linkTargets: string[] = []) {
  const url = `https://example.com${path === '/' ? '/' : path}`
  return {
    url,
    path,
    checks: [
      {
        id: 'title',
        label: 'Title tag',
        category: 'meta' as const,
        status: 'good' as const,
        value: 'A title',
        message: 'Title present',
        whyItMatters: 'Long explanation that should not be stored for a pass',
        howToFix: 'Nothing to do',
      },
    ],
    links: linkTargets.map((to) => ({ to, anchor: 'link' })),
    externalLinks: [],
    meta: { url, path, title: 'A title', description: '', canonical: '', h1: '' },
  }
}

function finishedReport() {
  return {
    version: 3,
    domain: 'https://www.example.com',
    summary: {
      score: 87,
      grade: 'B',
      criticalIssues: 2,
      warningIssues: 3,
      noticeIssues: 4,
      passedChecks: 30,
      totalChecks: 39,
      topPriorities: [],
    },
    pagesScanned: 1,
    pageAnalysis: [
      {
        url: 'https://www.example.com/',
        path: '/',
        score: 87,
        issuesCount: 1,
        checks: [{ id: 'title', status: 'good' }],
      },
    ],
    aggregatedChecks: [],
    checksByCategory: { meta: [] },
    scannedAt: new Date().toISOString(),
    durationMs: 10,
  }
}

function isRunningPayloadResult(data: StoredScanPayload): boolean {
  return data.status === 'running'
}
