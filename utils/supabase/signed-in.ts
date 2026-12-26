import { createClient } from '@/utils/supabase/server'

/** Whether the visitor has a session. Never throws: no session means false. */
export async function isSignedIn(): Promise<boolean> {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    return Boolean(user)
  } catch {
    return false
  }
}
