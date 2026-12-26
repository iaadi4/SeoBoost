import { after } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import prisma from '@/lib/prisma'
import { NextResponse } from 'next/server'
import { maxPagesForPlan } from '@/lib/crawl-limits'
import {
  createRunningScan,
  runScanUntilDone,
  scanApiErrorPayload,
  type ScanApiErrorCode,
} from '@/lib/scan-job'
import { FREE_SCAN_LIMIT, scansUsed } from '@/lib/scan-quota'
import { ScanError } from '@/lib/scanner'

/** The crawl keeps running in `after()` once the redirect has been sent. */
export const maxDuration = 300

function prefersJsonErrors(req: Request): boolean {
  const accept = req.headers.get('accept') ?? ''
  const contentType = req.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) return true
  if (accept.includes('application/json') && !accept.includes('text/html')) {
    return true
  }
  return false
}

function jsonError(
  status: number,
  code: ScanApiErrorCode,
  message?: string
) {
  return NextResponse.json(scanApiErrorPayload(code, message), { status })
}

function isUsableDomainUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return Boolean(parsed.hostname && parsed.hostname.includes('.'))
  } catch {
    return false
  }
}

export async function POST(req: Request) {
  const invokedAt = Date.now()
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      if (prefersJsonErrors(req)) {
        return jsonError(401, 'UNAUTHENTICATED')
      }
      return NextResponse.redirect(new URL('/seo-audit-login', req.url))
    }

    const formData = await req.formData()
    const urlMatch = formData.get('url') as string

    if (!urlMatch) {
      return jsonError(400, 'URL_REQUIRED')
    }

    // Test for the scheme itself: "httpbin.org" starts with "http" too.
    const typed = urlMatch.trim()
    const domainUrl = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`

    if (!isUsableDomainUrl(domainUrl)) {
      return jsonError(400, 'DOMAIN_INVALID')
    }

    const dbUser = await prisma.user.upsert({
      where: { id: user.id },
      update: {
        email: user.email!,
        name: user.user_metadata?.full_name ?? null,
        image: user.user_metadata?.avatar_url ?? null,
      },
      create: {
        id: user.id,
        email: user.email!,
        name: user.user_metadata?.full_name ?? null,
        image: user.user_metadata?.avatar_url ?? null,
      },
    })

    if (dbUser.subscriptionPlan === 'free') {
      if ((await scansUsed(dbUser)) >= FREE_SCAN_LIMIT) {
        if (prefersJsonErrors(req)) {
          return jsonError(403, 'SCAN_CAP')
        }
        return NextResponse.redirect(
          new URL('/pricing?limit=reached', req.url),
          { status: 303 }
        )
      }
    }

    const { id } = await createRunningScan({
      userId: user.id,
      domainUrl,
      maxPages: maxPagesForPlan(dbUser.subscriptionPlan),
    })

    await prisma.user.update({
      where: { id: user.id },
      data: { scanCount: { increment: 1 } },
    })

    const continueUrl = new URL('/api/scan/tick', req.url).href
    after(async () => {
      try {
        await runScanUntilDone(id, { continueUrl, invokedAt })
      } catch (error) {
        console.error('Background scan error:', error)
      }
    })

    return NextResponse.redirect(new URL(`/dashboard/report/${id}`, req.url), {
      status: 303,
    })
  } catch (error) {
    console.error('Scan error:', error)
    if (error instanceof ScanError) {
      const code: ScanApiErrorCode =
        error.code === 'INVALID_URL' ? 'DOMAIN_INVALID' : 'SCAN_FAILED'
      return jsonError(400, code, error.message)
    }
    return jsonError(500, 'SCAN_FAILED')
  }
}
