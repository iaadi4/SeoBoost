import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import prisma from '@/lib/prisma'

async function ownedReport(id: string) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user)
    return { error: 'Sign in to share a report.', status: 401 as const }
  const record = await prisma.domainReport.findUnique({
    where: { id },
    select: { id: true, userId: true, status: true, shareToken: true },
  })
  if (!record || record.userId !== user.id) {
    return { error: 'Report not found.', status: 404 as const }
  }
  return { record }
}

/** Turn on the public read-only link. Returns the existing token if already on. */
export async function POST(
  request: Request,
  props: { params: Promise<{ id: string }> }
) {
  const { id } = await props.params
  const found = await ownedReport(id)
  if ('error' in found) {
    return NextResponse.json({ error: found.error }, { status: found.status })
  }
  if (found.record.status !== 'complete') {
    return NextResponse.json(
      { error: 'Only a finished report can be shared.' },
      { status: 409 }
    )
  }
  const token = found.record.shareToken ?? randomBytes(24).toString('base64url')
  if (!found.record.shareToken) {
    await prisma.domainReport.update({
      where: { id },
      data: { shareToken: token },
    })
  }
  return NextResponse.json({ shareToken: token, path: `/r/${token}` })
}

/** Turn the public link off. The old URL stops working immediately. */
export async function DELETE(
  request: Request,
  props: { params: Promise<{ id: string }> }
) {
  const { id } = await props.params
  const found = await ownedReport(id)
  if ('error' in found) {
    return NextResponse.json({ error: found.error }, { status: found.status })
  }
  await prisma.domainReport.update({
    where: { id },
    data: { shareToken: null },
  })
  return NextResponse.json({ shareToken: null })
}
