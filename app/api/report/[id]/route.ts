import { createClient } from '@/utils/supabase/server'
import prisma from '@/lib/prisma'
import { NextResponse } from 'next/server'
import { parseStoredScan, readCompleteReport, scanStatusView } from '@/lib/scan-job'

export async function GET(
  request: Request,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const params = await props.params
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return new NextResponse('Unauthorized', { status: 401 })
    }

    const reportRecord = await prisma.domainReport.findUnique({
      where: { id: params.id },
    })

    if (!reportRecord || reportRecord.userId !== user.id) {
      return new NextResponse('Not Found', { status: 404 })
    }

    // A running scan's stored session is internal: send its status only.
    const complete =
      reportRecord.status === 'complete' ? readCompleteReport(reportRecord.reportData) : null
    const report = complete
      ? { ...complete, status: 'complete' }
      : scanStatusView(parseStoredScan(reportRecord.reportData))

    return NextResponse.json({
      id: reportRecord.id,
      domainUrl: reportRecord.domainUrl,
      score: reportRecord.score,
      status: reportRecord.status,
      createdAt: reportRecord.createdAt,
      report,
    })
  } catch (error) {
    console.error('API Report Error:', error)
    return new NextResponse('Internal Server Error', { status: 500 })
  }
}

export async function DELETE(
  request: Request,
  props: { params: Promise<{ id: string }> }
) {
  try {
    const params = await props.params
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Sign in to delete a report.' }, { status: 401 })
    }
    // Scoped to the owner, so another user's id deletes nothing.
    const result = await prisma.domainReport.deleteMany({
      where: { id: params.id, userId: user.id },
    })
    if (result.count === 0) {
      return NextResponse.json({ error: 'Report not found.' }, { status: 404 })
    }
    return NextResponse.json({ deleted: true })
  } catch (error) {
    console.error('API Report delete error:', error)
    return NextResponse.json({ error: 'Could not delete the report.' }, { status: 500 })
  }
}
