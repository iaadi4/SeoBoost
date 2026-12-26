import { describe, expect, it } from 'vitest'
import { PAYMENT_RETURN_WINDOW_MS, paymentUpgradesUser } from '@/lib/billing'

const NOW = Date.parse('2026-12-26T12:00:00Z')

function payment(overrides: Record<string, unknown> = {}) {
  return {
    status: 'succeeded',
    created_at: new Date(NOW - 5 * 60_000).toISOString(),
    customer: { customer_id: 'cus_mine' },
    ...overrides,
  }
}

describe('paymentUpgradesUser', () => {
  it('accepts this user’s own recent successful payment', () => {
    expect(paymentUpgradesUser(payment(), 'cus_mine', NOW)).toBe(true)
  })

  it('refuses a successful payment made by another customer', () => {
    expect(paymentUpgradesUser(payment(), 'cus_someone_else', NOW)).toBe(false)
  })

  it('refuses when the user has never started a checkout', () => {
    expect(paymentUpgradesUser(payment(), null, NOW)).toBe(false)
    expect(paymentUpgradesUser(payment(), '', NOW)).toBe(false)
    expect(paymentUpgradesUser(payment({ customer: null }), null, NOW)).toBe(
      false
    )
  })

  it('refuses a payment that did not succeed', () => {
    for (const status of ['failed', 'processing', 'cancelled', null]) {
      expect(paymentUpgradesUser(payment({ status }), 'cus_mine', NOW)).toBe(
        false
      )
    }
  })

  it('refuses the user’s own payment once it is old', () => {
    const old = payment({
      created_at: new Date(NOW - PAYMENT_RETURN_WINDOW_MS - 1).toISOString(),
    })

    expect(paymentUpgradesUser(old, 'cus_mine', NOW)).toBe(false)
  })

  it('refuses a payment with no usable date', () => {
    expect(
      paymentUpgradesUser(payment({ created_at: undefined }), 'cus_mine', NOW)
    ).toBe(false)
    expect(
      paymentUpgradesUser(payment({ created_at: 'soon' }), 'cus_mine', NOW)
    ).toBe(false)
  })
})
