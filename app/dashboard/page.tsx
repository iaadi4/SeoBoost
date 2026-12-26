import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { ScanForm } from './scan-form'
import { DashboardClient } from './dashboard-client'
import { dodopayments } from '@/lib/dodopayments'
import { paymentUpgradesUser } from '@/lib/billing'
import { loadAppUser } from '@/lib/app-user'
import { reportCount, scansUsedFrom } from '@/lib/scan-quota'
import { loadReportRows, sitesFromRows, toListItems } from './report-list-server'

export default async function DashboardPage(props: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const searchParams = await props.searchParams

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/seo-audit-login')
  }

  // Everything below needs only the user's id, so it is asked for at once:
  // one trip to the database instead of one after another.
  const [appUser, reportRows, completeStats, rows] = await Promise.all([
    loadAppUser(user),
    reportCount(user.id),
    prisma.domainReport.aggregate({
      where: { userId: user.id, status: 'complete' },
      _avg: { score: true },
    }),
    loadReportRows(user.id),
  ])
  let dbUser = appUser

  // Synchronous webhoook verification fallback for immediate UI state hydration
  if (
    searchParams?.payment_id &&
    searchParams?.status === 'succeeded' &&
    dbUser.subscriptionPlan !== 'pro'
  ) {
    try {
      const paymentInfo = await dodopayments.payments.retrieve(
        searchParams.payment_id as string
      )
      // The id comes from the query string, so anyone can put any payment
      // there. Upgrade only for this user's own, recent, successful payment.
      if (paymentUpgradesUser(paymentInfo, dbUser.dodoCustomerId)) {
        dbUser = await prisma.user.update({
          where: { id: user.id },
          data: { subscriptionPlan: 'pro' },
        })
      }
    } catch (error) {
      console.error('Failed to verify payment synchronously:', error)
    }
  }

  const totalScans = scansUsedFrom(reportRows, dbUser)
  const recentReports = await toListItems(rows.slice(0, 3), rows)

  const rawAvg = completeStats._avg.score
  const avgScore = rawAvg == null ? null : Math.round(Number(rawAvg))

  const userName =
    user.user_metadata?.full_name?.split(' ')[0] ||
    user.email?.split('@')[0] ||
    'there'

  return (
    <DashboardClient
      userName={userName}
      subscriptionPlan={dbUser.subscriptionPlan}
      totalScans={totalScans}
      avgScore={avgScore}
      recentReports={recentReports}
      sites={sitesFromRows(rows)}
    >
      <ScanForm />
    </DashboardClient>
  )
}
