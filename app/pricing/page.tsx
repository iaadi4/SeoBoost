import { activeFeatureClaims } from '@/lib/claims'
import { isSignedIn } from '@/utils/supabase/signed-in'
import { PricingClient } from './pricing-client'

/**
 * The feature table depends on server configuration (the Core Web Vitals row
 * only holds when a PageSpeed key is set), so the rows are chosen here.
 */
export default async function PricingPage() {
  return (
    <PricingClient
      features={activeFeatureClaims()}
      signedIn={await isSignedIn()}
    />
  )
}
