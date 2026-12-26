import { createClient } from '@/utils/supabase/server'
import type { ReportViewer } from '@/lib/report-access'

/**
 * Resolve who is making a report request: a share token in the query string
 * wins (public, read-only), otherwise the signed-in user.
 */
export async function viewerFromRequest(
  request: Request
): Promise<ReportViewer | null> {
  const share = new URL(request.url).searchParams.get('share')
  if (share) return { shareToken: share }
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return user ? { userId: user.id } : null
}
