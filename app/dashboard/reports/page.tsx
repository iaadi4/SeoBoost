import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { ReportsClient } from './reports-client'
import { scansUsed } from '@/lib/scan-quota'
import { loadReportRows, toListItems } from '../report-list-server'

export default async function ReportsPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/seo-audit-login')
  }

  const [dbUser, allReports] = await Promise.all([
    prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, subscriptionPlan: true, scanCount: true },
    }),
    loadReportRows(user.id),
  ])
  const reports = await toListItems(allReports)
  const totalScans = await scansUsed(dbUser ?? { id: user.id })

  const complete = allReports.filter((r) => r.status === 'complete')
  const avgScore = complete.length
    ? Math.round(complete.reduce((sum, r) => sum + r.score, 0) / complete.length)
    : null

  return (
    <ReportsClient
      reports={reports}
      totalScans={totalScans}
      avgScore={avgScore}
      subscriptionPlan={dbUser?.subscriptionPlan || 'free'}
    />
  )
}
