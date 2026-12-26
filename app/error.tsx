'use client'

import Link from 'next/link'
import { useEffect } from 'react'
import { InkBackdrop, inkButton } from '@/components/page-shell'

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <main
      id="main-content"
      className="ink relative isolate flex min-h-screen flex-col items-center justify-center overflow-hidden px-4 py-12 text-center"
    >
      <InkBackdrop />
      <h1 className="text-fade max-w-2xl font-display text-[2.5rem] leading-[1.04] tracking-[-0.032em] sm:text-6xl">
        Something went wrong
      </h1>
      <p className="mt-5 max-w-md text-lg leading-relaxed text-white/65">
        The page could not be loaded. Your reports are safe. Try again, and if
        it keeps happening write to{' '}
        <a
          href="mailto:hello@seoboost.app"
          className="font-medium text-white underline decoration-white/40 underline-offset-4 hover:decoration-white"
        >
          hello@seoboost.app
        </a>
        {error.digest ? (
          <>
            {' '}
            and mention the reference{' '}
            <code className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-sm text-white">
              {error.digest}
            </code>
          </>
        ) : null}
        .
      </p>
      <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
        <button type="button" onClick={reset} className={inkButton}>
          Try again
        </button>
        <Link
          href="/"
          className="inline-flex h-10 items-center rounded-[10px] border border-white/20 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/10"
        >
          Back to the homepage
        </Link>
      </div>
    </main>
  )
}
