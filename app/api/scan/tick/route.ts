import { after, NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import prisma from '@/lib/prisma'
import { canTickReport } from '@/lib/crawl-limits'
import {
  hasLiveRunner,
  isRunningPayload,
  parseStoredScan,
  processScanTick,
  runScanUntilDone,
  scanApiErrorPayload,
  scanStatusView,
} from '@/lib/scan-job'

/** Scans continue in `after()`, so one invocation can crawl for several minutes. */
export const maxDuration = 300

function jsonError(
  status: number,
  code: Parameters<typeof scanApiErrorPayload>[0],
  message?: string
) {
  return NextResponse.json(scanApiErrorPayload(code, message), { status })
}

function tokensMatch(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/**
 * Reports scan progress and makes sure something is driving the scan.
 *
 * Two callers: the owner's browser (session cookie), which polls for
 * progress, and the scan itself (`token`), which hands over to a fresh
 * invocation when its time budget runs out. Neither receives the crawl
 * session, only a status view.
 */
export async function POST(req: Request) {
  const invokedAt = Date.now()
  const body = (await req.json().catch(() => null)) as {
    id?: string
    token?: string
  } | null
  const id = body?.id
  const token = typeof body?.token === 'string' ? body.token : null
  const continueUrl = new URL('/api/scan/tick', req.url).href

  const keepRunning = () =>
    after(async () => {
      try {
        await runScanUntilDone(id!, { continueUrl, invokedAt })
      } catch (error) {
        console.error('Background scan error:', error)
      }
    })

  if (token) {
    if (!id) return jsonError(400, 'REPORT_ID_REQUIRED')
    const report = await prisma.domainReport.findUnique({ where: { id } })
    const stored = report ? parseStoredScan(report.reportData) : null
    if (
      !report ||
      report.status !== 'running' ||
      !isRunningPayload(stored) ||
      !stored.resumeToken ||
      !tokensMatch(stored.resumeToken, token)
    ) {
      return jsonError(403, 'FORBIDDEN')
    }
    keepRunning()
    return NextResponse.json(scanStatusView(stored), { status: 202 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return jsonError(401, 'UNAUTHENTICATED')
  }

  if (!id) {
    return jsonError(400, 'REPORT_ID_REQUIRED')
  }

  const report = await prisma.domainReport.findUnique({ where: { id } })
  if (!report) {
    return jsonError(404, 'NOT_FOUND')
  }
  if (report.userId !== user.id) {
    return jsonError(403, 'FORBIDDEN')
  }
  if (!canTickReport(report, user.id)) {
    // Finished or failed: nothing to advance, just say so.
    const stored =
      typeof report.reportData === 'string' ? parseStoredScan(report.reportData) : null
    if (stored && stored.status !== 'running') {
      return NextResponse.json(scanStatusView(stored))
    }
    return jsonError(403, 'FORBIDDEN')
  }

  // A background runner is already on it: report progress and stay out of the way.
  const stored =
    typeof report.reportData === 'string' ? parseStoredScan(report.reportData) : null
  if (isRunningPayload(stored) && hasLiveRunner(stored)) {
    return NextResponse.json(scanStatusView(stored))
  }

  try {
    const payload = await processScanTick(id)
    if (payload.status === 'running') keepRunning()
    return NextResponse.json(scanStatusView(payload))
  } catch (error) {
    console.error('Scan tick error:', error)
    return jsonError(
      500,
      'SCAN_FAILED',
      error instanceof Error ? error.message : undefined
    )
  }
}
