import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canTickReport } from '@/lib/crawl-limits'

const getUser = vi.fn()
const findUnique = vi.fn()
const processScanTick = vi.fn()
const runScanUntilDone = vi.fn()
const afterCallbacks: Array<() => unknown> = []

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>()
  return {
    ...actual,
    after: (callback: () => unknown) => {
      afterCallbacks.push(callback)
    },
  }
})

vi.mock('@/utils/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser },
  })),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    domainReport: { findUnique },
  },
}))

vi.mock('@/lib/scan-job', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/scan-job')>()
  return {
    ...actual,
    processScanTick,
    runScanUntilDone,
  }
})

describe('canTickReport', () => {
  it('allows the owner of a running scan', () => {
    expect(
      canTickReport({ userId: 'user-1', status: 'running' }, 'user-1')
    ).toBe(true)
  })

  it('rejects another user and non-running reports', () => {
    expect(
      canTickReport({ userId: 'user-1', status: 'running' }, 'user-2')
    ).toBe(false)
    expect(
      canTickReport({ userId: 'user-1', status: 'complete' }, 'user-1')
    ).toBe(false)
    expect(
      canTickReport({ userId: 'user-1', status: 'failed' }, 'user-1')
    ).toBe(false)
  })
})

describe('POST /api/scan/tick', () => {
  beforeEach(() => {
    getUser.mockReset()
    findUnique.mockReset()
    processScanTick.mockReset()
    runScanUntilDone.mockReset()
    afterCallbacks.length = 0
  })

  async function postTick(id?: string, token?: string) {
    const { POST } = await import('@/app/api/scan/tick/route')
    return POST(
      new Request('http://localhost/api/scan/tick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(id ? { id } : {}), ...(token ? { token } : {}) }),
      })
    )
  }

  function runningRow(payload: Record<string, unknown> = {}) {
    return {
      id: 'report-1',
      userId: 'user-1',
      status: 'running',
      reportData: JSON.stringify({
        status: 'running',
        version: 3,
        phase: 'crawl',
        lockedAt: null,
        resumeToken: 'secret-token',
        crawl: { queue: ['https://example.com/a'], rawPages: [] },
        progress: { crawled: 4, discovered: 9, cap: 50, stopReason: 'complete' },
        ...payload,
      }),
    }
  }

  it('returns a clear unauthenticated error', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await postTick('report-1')
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.code).toBe('UNAUTHENTICATED')
    expect(processScanTick).not.toHaveBeenCalled()
  })

  it('rejects a tick from anyone except the report owner', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-2' } } })
    findUnique.mockResolvedValue({
      id: 'report-1',
      userId: 'user-1',
      status: 'running',
    })

    const res = await postTick('report-1')
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.code).toBe('FORBIDDEN')
    expect(processScanTick).not.toHaveBeenCalled()
  })

  it('ticks only when the caller owns the running report', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    findUnique.mockResolvedValue({
      id: 'report-1',
      userId: 'user-1',
      status: 'running',
    })
    processScanTick.mockResolvedValue({
      status: 'running',
      progress: { crawled: 1, discovered: 2, cap: 50, stopReason: 'complete' },
    })

    const res = await postTick('report-1')

    expect(res.status).toBe(200)
    expect(processScanTick).toHaveBeenCalledWith('report-1')
    // The scan is handed to a background runner so it survives a closed tab.
    expect(afterCallbacks).toHaveLength(1)
    await afterCallbacks[0]!()
    expect(runScanUntilDone).toHaveBeenCalledWith(
      'report-1',
      expect.objectContaining({ continueUrl: 'http://localhost/api/scan/tick' })
    )
  })

  it('never returns the crawl session or resume token to the browser', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    findUnique.mockResolvedValue(runningRow())
    processScanTick.mockResolvedValue(JSON.parse(runningRow().reportData))

    const res = await postTick('report-1')
    const body = await res.json()

    expect(body).toEqual({
      status: 'running',
      phase: 'crawl',
      progress: { crawled: 4, discovered: 9, cap: 50, stopReason: 'complete' },
    })
    expect(JSON.stringify(body)).not.toMatch(/secret-token|queue/)
  })

  it('only reports progress while a background runner is alive', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    findUnique.mockResolvedValue(runningRow({ runnerSeenAt: Date.now() - 2_000 }))

    const res = await postTick('report-1')
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.status).toBe('running')
    expect(processScanTick).not.toHaveBeenCalled()
    expect(afterCallbacks).toHaveLength(0)
  })

  it('restarts the runner once it has gone quiet', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    findUnique.mockResolvedValue(runningRow({ runnerSeenAt: Date.now() - 10 * 60_000 }))
    processScanTick.mockResolvedValue(JSON.parse(runningRow().reportData))

    await postTick('report-1')

    expect(processScanTick).toHaveBeenCalledWith('report-1')
    expect(afterCallbacks).toHaveLength(1)
  })

  it('lets the scan hand itself over with its resume token, without a session', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    findUnique.mockResolvedValue(runningRow())

    const res = await postTick('report-1', 'secret-token')

    expect(res.status).toBe(202)
    expect(afterCallbacks).toHaveLength(1)
    expect(getUser).not.toHaveBeenCalled()
  })

  it('rejects a wrong resume token', async () => {
    findUnique.mockResolvedValue(runningRow())

    const res = await postTick('report-1', 'not-the-token')

    expect(res.status).toBe(403)
    expect(afterCallbacks).toHaveLength(0)
    expect(processScanTick).not.toHaveBeenCalled()
  })
})
