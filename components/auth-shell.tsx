import { ArrowRight, Check } from 'lucide-react'
import Link from 'next/link'
import { SeoBoostWordmark } from '@/components/brand/logo'
import { Shot } from '@/components/marketing/shot'
import { InkBackdrop, InkBand } from '@/components/page-shell'
import { SCANNER_CATEGORY_COUNT, SCANNER_CHECK_COUNT } from '@/lib/claims'
import { sampleDigest } from '@/lib/sample-digest'
import scoreShot from '@/public/shots/score.png'

const FACTS = [
  `${SCANNER_CHECK_COUNT} checks across ${SCANNER_CATEGORY_COUNT} areas, on every page it crawls`,
  'Broken links, orphan pages and redirect hops, with the pages they sit on',
  'A fix for every issue, with a code example',
]

/**
 * The frame around the sign-in, sign-up and password screens: the form on
 * one side, and on wide screens a dark panel with a screenshot of the sample
 * audit's score card.
 */
export function AuthShell({ children }: { children: React.ReactNode }) {
  const digest = sampleDigest()

  return (
    <div className="relative grid min-h-screen bg-background lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <aside className="ink relative isolate hidden overflow-hidden lg:flex lg:flex-col lg:justify-between lg:gap-12 lg:p-12 xl:p-16">
        <InkBackdrop />
        <Link
          href="/"
          aria-label="SeoBoost home"
          className="inline-flex self-start rounded-lg"
        >
          <SeoBoostWordmark markSize={30} inverse />
        </Link>

        <div>
          <Link
            href="/sample-report"
            aria-label={`Open the sample report for ${digest.host}`}
            className="bezel block w-fit"
          >
            <Shot
              fluid
              priority
              src={scoreShot}
              width={400}
              alt={`The score card from a real audit of ${digest.host}: ${digest.score} out of 100, grade ${digest.grade}, with ${digest.counts.error} errors, ${digest.counts.warning} warnings, ${digest.counts.notice} notices and ${digest.counts.pass} passed checks`}
              className="rounded-[14px]"
            />
          </Link>
          <Link
            href="/sample-report"
            className="on-ink-link mt-5 inline-flex items-center gap-1.5 text-sm font-medium"
          >
            A real audit, scanned {digest.scannedOn}. Open the full report
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        </div>

        <div className="max-w-lg">
          <p className="text-fade font-display text-[2rem] leading-[1.08] tracking-[-0.03em] xl:text-[2.5rem]">
            Audit your whole site the way a search engine reads it
          </p>
          <ul className="mt-6 space-y-3 text-[15px] text-white/75">
            {FACTS.map((fact) => (
              <li key={fact} className="flex gap-3">
                <Check
                  className="mt-1 size-4 shrink-0 text-[#8fe3b0]"
                  aria-hidden
                />
                {fact}
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <main
        id="main-content"
        className="relative isolate flex flex-col items-center justify-center px-4 py-12 sm:py-16"
      >
        <InkBand className="-z-10 h-60 lg:hidden" />
        <Link
          href="/"
          aria-label="SeoBoost home"
          className="mb-8 inline-flex rounded-lg lg:hidden"
        >
          <SeoBoostWordmark markSize={32} inverse />
        </Link>
        {children}
      </main>
    </div>
  )
}
