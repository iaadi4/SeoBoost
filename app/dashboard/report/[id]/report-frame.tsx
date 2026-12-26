import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { InkBand } from '@/components/page-shell'
import { SiteHeader } from '@/components/site-chrome'

export function ReportFrame({
  children,
  actions,
  wide = false,
  hideBack = false,
}: {
  children: ReactNode
  actions?: ReactNode
  /** The tabbed report needs room for tables. */
  wide?: boolean
  /** The report view carries its own back link beside its toolbar. */
  hideBack?: boolean
}) {
  return (
    <div className="relative min-h-screen overflow-x-clip bg-background pb-20 print:pb-0">
      <InkBand className="h-80" />
      <div className="print:hidden">
        <SiteHeader signedIn variant="app" overlay />
      </div>
      <main
        id="main-content"
        style={{ ['--report-sticky-top' as string]: '4rem' }}
        className={`container relative z-10 mx-auto px-4 py-8 sm:px-6 print:max-w-none print:px-4 print:py-4 ${
          wide ? 'max-w-6xl' : 'max-w-3xl'
        }`}
      >
        <div
          className={
            hideBack
              ? 'hidden'
              : 'mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden'
          }
        >
          <Link href="/dashboard" className="on-ink-link">
            <ArrowLeft aria-hidden className="size-4" />
            Back to dashboard
          </Link>
          {actions}
        </div>
        {children}
      </main>
    </div>
  )
}
