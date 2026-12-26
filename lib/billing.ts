/**
 * How long after a payment is created its id can upgrade an account from the
 * dashboard return URL. The redirect happens straight after checkout; an
 * older id is someone replaying a link.
 */
export const PAYMENT_RETURN_WINDOW_MS = 24 * 60 * 60_000

interface ReturnedPayment {
  status?: string | null
  created_at?: string | null
  customer?: { customer_id?: string | null } | null
}

/**
 * Whether a payment looked up from the dashboard's `payment_id` parameter
 * may upgrade this user: it succeeded, it was made by the customer record
 * created for this user at checkout, and it is recent.
 *
 * The webhook remains the source of truth; this only makes the plan show up
 * without waiting for it.
 */
export function paymentUpgradesUser(
  payment: ReturnedPayment,
  userCustomerId: string | null | undefined,
  now = Date.now()
): boolean {
  if (payment.status !== 'succeeded') return false
  if (!userCustomerId || payment.customer?.customer_id !== userCustomerId) {
    return false
  }
  const createdAt = Date.parse(payment.created_at ?? '')
  if (!Number.isFinite(createdAt)) return false
  return now - createdAt <= PAYMENT_RETURN_WINDOW_MS && createdAt - now < 60_000
}
