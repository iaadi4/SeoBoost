'use client'

import { Check, Minus } from 'lucide-react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Suspense, useState } from 'react'
import { ClosingCta, PageHero, SectionHeading } from '@/components/page-shell'
import { SiteFooter, SiteHeader } from '@/components/site-chrome'
import { HOBBY_BULLETS, PRO_BULLETS, type FeatureClaim } from '@/lib/claims'
import {
  FREE_SCAN_LIMIT,
  HOBBY_MAX_PAGES,
  PRO_MAX_PAGES,
} from '@/lib/crawl-limits'
import { cn } from '@/lib/utils'

function FeatureValue({ value }: { value: boolean | string }) {
  if (value === true) {
    return (
      <>
        <Check className="mx-auto size-[18px] text-index" aria-hidden />
        <span className="sr-only">Included</span>
      </>
    )
  }
  if (value === false) {
    return (
      <>
        <Minus
          className="mx-auto size-4 text-muted-foreground/40"
          aria-hidden
        />
        <span className="sr-only">Not included</span>
      </>
    )
  }
  return <span className="text-sm font-medium tabular-nums">{value}</span>
}

function LimitBanner() {
  const params = useSearchParams()
  if (params.get('limit') !== 'reached') return null
  return (
    <p
      role="status"
      className="mx-auto max-w-2xl rounded-2xl border border-white/15 bg-white/[0.07] px-5 py-4 text-center text-[15px] leading-relaxed text-white/80 backdrop-blur"
    >
      You have used all {FREE_SCAN_LIMIT} free scans. Pro is{' '}
      <span className="font-semibold text-white">$9 a month</span> for unlimited
      scans of up to {PRO_MAX_PAGES} pages, and you can cancel any time.
    </p>
  )
}

function PlanBullets({
  bullets,
  tone = 'light',
}: {
  bullets: readonly string[]
  tone?: 'light' | 'dark'
}) {
  return (
    <ul
      className={cn(
        'mt-8 mb-9 flex-1 space-y-3 text-[15px]',
        tone === 'dark' && 'text-white/85'
      )}
    >
      {bullets.map((bullet) => (
        <li key={bullet} className="flex gap-3">
          <Check
            className={cn(
              'mt-1 size-4 shrink-0',
              tone === 'dark' ? 'text-[#8fe3b0]' : 'text-index'
            )}
            aria-hidden
          />
          {bullet}
        </li>
      ))}
    </ul>
  )
}

type CheckoutState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'failed' }

export function PricingClient({
  features,
  signedIn = false,
}: {
  features: FeatureClaim[]
  signedIn?: boolean
}) {
  const [checkout, setCheckout] = useState<CheckoutState>({ kind: 'idle' })

  const handleSubscribe = async (productId: string) => {
    setCheckout({ kind: 'loading' })
    try {
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId }),
      })
      if (res.status === 401) {
        setCheckout({ kind: 'signed-out' })
        return
      }
      const data = res.ok ? await res.json() : null
      if (data?.url) {
        window.location.href = data.url
        return
      }
      setCheckout({ kind: 'failed' })
    } catch (error) {
      console.error('Checkout failed', error)
      setCheckout({ kind: 'failed' })
    }
  }

  const linkOnDark =
    'font-medium text-white underline decoration-white/40 underline-offset-4 hover:decoration-white'

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-background text-foreground">
      <SiteHeader signedIn={signedIn} overlay />

      <main id="main-content" className="flex-1">
        <PageHero
          align="center"
          overlap
          title={`Free for ${FREE_SCAN_LIMIT} scans. $9 a month for Pro.`}
          intro={
            <>
              Hobby crawls up to {HOBBY_MAX_PAGES} pages per scan. Pro crawls up
              to {PRO_MAX_PAGES}, as often as you like, and adds more check
              groups, copy as prompt and PDF export. Cancel any time.
            </>
          }
        >
          <Suspense>
            <LimitBanner />
          </Suspense>
        </PageHero>

        <section className="relative z-10 -mt-24 sm:-mt-32">
          <div className="container mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto grid max-w-4xl grid-cols-1 items-start gap-5 md:grid-cols-2">
              <div className="bento flex flex-col p-7 sm:p-9">
                <h2 className="text-lg font-semibold">Hobby</h2>
                <p className="mt-4 flex items-baseline gap-2">
                  <span className="font-display text-6xl">$0</span>
                  <span className="text-muted-foreground">
                    for {FREE_SCAN_LIMIT} scans
                  </span>
                </p>
                <PlanBullets bullets={HOBBY_BULLETS} />
                <Link
                  href={signedIn ? '/dashboard' : '/sign-up'}
                  className="inline-flex h-12 items-center justify-center rounded-xl border border-input bg-card text-[15px] font-semibold transition-colors outline-none hover:bg-muted focus-visible:ring-4 focus-visible:ring-primary/20"
                >
                  {signedIn ? 'Go to your dashboard' : 'Start free'}
                </Link>
                <p className="mt-3 text-center text-sm text-muted-foreground">
                  No credit card
                </p>
              </div>

              <div className="ink relative isolate flex flex-col overflow-hidden rounded-3xl p-7 shadow-[0_0_0_1px_rgb(255_255_255/0.1),0_30px_80px_-30px_rgb(72_64_255/0.7)] sm:p-9">
                <div
                  aria-hidden
                  className="absolute inset-0 -z-10 bg-[radial-gradient(80%_60%_at_80%_0%,rgb(88_80_255/0.55),transparent_70%)]"
                />
                <h2 className="text-lg font-semibold">Pro</h2>
                <p className="mt-4 flex items-baseline gap-2">
                  <span className="font-display text-6xl">$9</span>
                  <span className="text-white/60">a month</span>
                </p>
                <PlanBullets bullets={PRO_BULLETS} tone="dark" />
                <button
                  type="button"
                  onClick={() =>
                    handleSubscribe(
                      process.env.NEXT_PUBLIC_DODO_PRODUCT_ID || 'pdt_123456'
                    )
                  }
                  disabled={checkout.kind === 'loading'}
                  className="inline-flex h-12 items-center justify-center rounded-xl bg-white text-[15px] font-semibold text-[#06071b] transition-colors outline-none hover:bg-white/90 focus-visible:ring-4 focus-visible:ring-white/30 disabled:opacity-70"
                >
                  {checkout.kind === 'loading'
                    ? 'Opening checkout…'
                    : 'Subscribe to Pro'}
                </button>
                <p
                  role={
                    checkout.kind === 'failed' || checkout.kind === 'signed-out'
                      ? 'alert'
                      : undefined
                  }
                  className="mt-3 text-center text-sm text-white/55"
                >
                  {checkout.kind === 'signed-out' ? (
                    <span className="text-white/85">
                      <Link href="/seo-audit-login" className={linkOnDark}>
                        Sign in
                      </Link>{' '}
                      or{' '}
                      <Link href="/sign-up" className={linkOnDark}>
                        create an account
                      </Link>{' '}
                      first, then subscribe.
                    </span>
                  ) : checkout.kind === 'failed' ? (
                    <span className="font-medium text-rose-200">
                      Checkout could not be opened. Try again in a moment.
                    </span>
                  ) : (
                    'Secure payment through DodoPayments'
                  )}
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="py-24 sm:py-32">
          <div className="container mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading title="Compare the plans">
              Every row is something the product does today.
            </SectionHeading>
            <div className="bento mx-auto mt-12 max-w-4xl">
              <table className="w-full text-[15px]">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-sm">
                    <th className="px-5 py-4 text-left font-medium text-muted-foreground sm:px-8">
                      Feature
                    </th>
                    <th className="w-20 px-2 py-4 text-center font-semibold sm:w-32">
                      Hobby
                    </th>
                    <th className="w-20 px-2 py-4 text-center font-semibold text-primary sm:w-32">
                      Pro
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {features.map((feature) => (
                    <tr
                      key={feature.userLabel}
                      className="border-b border-border transition-colors last:border-0 hover:bg-muted/30"
                    >
                      <th
                        scope="row"
                        className="px-5 py-4 text-left font-normal text-foreground sm:px-8"
                      >
                        {feature.userLabel}
                      </th>
                      <td className="px-2 py-4 text-center">
                        <FeatureValue value={feature.free} />
                      </td>
                      <td className="bg-primary/[0.035] px-2 py-4 text-center">
                        <FeatureValue value={feature.pro} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-8 text-center text-sm text-muted-foreground">
              Questions about billing? Write to{' '}
              <a
                href="mailto:hello@seoboost.app"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                hello@seoboost.app
              </a>
            </p>
          </div>
        </section>

        <ClosingCta
          signedIn={signedIn}
          title="Try it on your own site first"
          body={
            <>
              The first {FREE_SCAN_LIMIT} audits are free, so you can see a full
              report before deciding on Pro.
            </>
          }
        />
      </main>
      <SiteFooter />
    </div>
  )
}
