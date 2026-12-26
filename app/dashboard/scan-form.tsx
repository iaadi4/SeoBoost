'use client'

import { ScanUrlForm } from '@/components/marketing/scan-url-form'

/**
 * The dashboard's address box. It is the same control as on the public
 * pages, and it picks up an address typed there before signing up.
 */
export function ScanForm({ hint }: { hint?: string }) {
  return (
    <ScanUrlForm
      signedIn
      restore
      tone="dark"
      id="scan-url"
      hint={hint ?? 'Starts a scan on your account.'}
      className="max-w-2xl"
    />
  )
}
