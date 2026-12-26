import { NextResponse } from 'next/server'
import { findReportForViewer, loadPageDetail } from '@/lib/report-access'
import { viewerFromRequest } from '@/lib/report-viewer'

/** One crawled URL: its checks, facts, outgoing links and the pages linking to it. */
export async function GET(
  request: Request,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await props.params
    const url = new URL(request.url).searchParams.get('url')
    if (!url) {
      return NextResponse.json(
        { error: 'A page URL is required.' },
        { status: 400 }
      )
    }

    const viewer = await viewerFromRequest(request)
    if (!viewer) {
      return NextResponse.json(
        { error: 'Sign in to view this report.' },
        { status: 401 }
      )
    }
    const record = await findReportForViewer(id, viewer)
    if (!record || record.status !== 'complete') {
      return NextResponse.json({ error: 'Report not found.' }, { status: 404 })
    }

    const detail = await loadPageDetail(id, url)
    if (!detail) {
      return NextResponse.json(
        { error: 'Page details are not stored for this report.' },
        { status: 404 }
      )
    }
    return NextResponse.json(detail, {
      headers: { 'Cache-Control': 'private, max-age=300' },
    })
  } catch (error) {
    console.error('API page detail error:', error)
    return NextResponse.json(
      { error: 'Could not load the page.' },
      { status: 500 }
    )
  }
}
