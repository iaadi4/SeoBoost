import type { Metadata } from 'next'
import Link from 'next/link'
import { InkBackdrop, inkButton } from '@/components/page-shell'
import { SiteHeader } from '@/components/site-chrome'
import { NOINDEX_ROBOTS } from '@/lib/site'

export const metadata: Metadata = {
  title: 'Page not found',
  robots: NOINDEX_ROBOTS,
}

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col bg-[#06071b]">
      <SiteHeader overlay />
      <main
        id="main-content"
        data-ink
        className="ink relative isolate -mt-16 flex flex-1 flex-col items-center justify-center overflow-hidden px-4 pt-16 pb-12 text-center"
      >
        <InkBackdrop />
        <p className="rise inline-flex rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 font-mono text-xs text-white/80">
          404 Not Found
        </p>
        <h1 className="rise rise-1 text-fade mt-6 max-w-2xl font-display text-[2.5rem] leading-[1.04] tracking-[-0.032em] sm:text-6xl">
          This page is not here
        </h1>
        <p className="rise rise-2 mt-5 max-w-md text-lg leading-relaxed text-white/65">
          The address may be mistyped, or the page may have moved. An audit
          would list this one under broken links.
        </p>
        <div className="rise rise-2 mt-9 flex flex-wrap items-center justify-center gap-3">
          <Link href="/" className={inkButton}>
            Back to the homepage
          </Link>
          <Link
            href="/sample-report"
            className="inline-flex h-10 items-center rounded-[10px] border border-white/20 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/10"
          >
            See a sample report
          </Link>
        </div>
      </main>
    </div>
  )
}
