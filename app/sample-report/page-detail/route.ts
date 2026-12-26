import { NextResponse } from 'next/server'
import pages from '@/data/sample-report/pages.json'

/** Per-page details for the public sample report, read from the bundled scan. */
export async function GET(request: Request) {
  const url = new URL(request.url).searchParams.get('url') ?? ''
  const all = pages as Record<string, unknown>
  // Own keys only: a query such as ?url=constructor must not match anything.
  const detail = Object.prototype.hasOwnProperty.call(all, url)
    ? all[url]
    : null
  if (!detail) {
    return NextResponse.json(
      { error: 'That page is not part of the sample.' },
      { status: 404 }
    )
  }
  return NextResponse.json(detail, {
    headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=86400' },
  })
}
