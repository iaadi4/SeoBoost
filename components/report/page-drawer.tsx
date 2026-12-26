'use client'

import { ExternalLink, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { PageDetail } from '@/lib/report-access'
import type {
  CheckResult,
  IssueTier,
  PageAnalysis,
  PageFacts,
} from '@/lib/report-types'
import {
  formatBytes,
  hostOf,
  pathOf,
  plural,
} from '@/lib/report-view'
import { checkWeight, issueTier, TIER_ORDER } from '@/lib/scoring'
import { cn } from '@/lib/utils'
import { IndexabilityPill, TierIcon, statusTone } from './primitives'
import { useReport } from './report-context'
import { SerpPreview } from './serp-preview'

function Section({
  title,
  count,
  children,
}: {
  title: string
  count?: number
  children: React.ReactNode
}) {
  return (
    <section className="border-t border-border px-5 py-5 sm:px-6">
      <h3 className="mb-3 text-sm font-medium">
        {title}
        {count != null && (
          <span className="ml-1.5 font-normal text-muted-foreground">
            {count}
          </span>
        )}
      </h3>
      {children}
    </section>
  )
}

function SocialPreview({ url, facts }: { url: string; facts: PageFacts }) {
  const social = facts.social
  if (!social) return null
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      {social.image ? (
        // The image belongs to the audited site; next/image cannot whitelist arbitrary hosts.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={social.image}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          className="aspect-[1.91/1] w-full bg-muted object-cover"
        />
      ) : (
        <div className="flex aspect-[1.91/1] w-full items-center justify-center bg-muted text-xs text-muted-foreground">
          No og:image set
        </div>
      )}
      <div className="border-t border-border px-4 py-3">
        <p className="text-xs text-muted-foreground">
          {social.siteName || hostOf(url)}
        </p>
        <p className="mt-0.5 line-clamp-2 text-sm font-medium">
          {social.title || facts.title}
        </p>
        {(social.description || facts.description) && (
          <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
            {social.description || facts.description}
          </p>
        )}
      </div>
    </div>
  )
}

function Fact({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm">{children}</dd>
    </div>
  )
}

function CheckItem({ check, tier }: { check: CheckResult; tier: IssueTier }) {
  const [open, setOpen] = useState(false)
  const hasMore = Boolean(check.howToFix || check.whyItMatters)
  return (
    <li className="py-2.5">
      <button
        type="button"
        onClick={() => hasMore && setOpen((value) => !value)}
        aria-expanded={hasMore ? open : undefined}
        className={cn(
          'flex w-full items-start gap-2.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
          !hasMore && 'cursor-default'
        )}
      >
        <TierIcon tier={tier} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{check.label}</span>
          <span className="mt-0.5 block break-words text-sm text-muted-foreground">
            {check.message}
          </span>
        </span>
      </button>
      {open && (
        <div className="ml-6.5 mt-2 space-y-2 pl-0.5 text-sm leading-relaxed">
          {check.howToFix && (
            <p>
              <span className="font-medium">Fix: </span>
              <span className="text-muted-foreground">{check.howToFix}</span>
            </p>
          )}
          {check.whyItMatters && (
            <p>
              <span className="font-medium">Why: </span>
              <span className="text-muted-foreground">
                {check.whyItMatters}
              </span>
            </p>
          )}
          {check.snippet && (
            <pre className="overflow-x-auto rounded-lg border border-border bg-card p-2.5 font-mono text-xs">
              <code>{check.snippet}</code>
            </pre>
          )}
        </div>
      )}
    </li>
  )
}

function DrawerBody({
  summary,
  detail,
}: {
  summary: PageAnalysis | undefined
  detail: PageDetail
}) {
  const { openPage, hasPage } = useReport()
  const page = detail.page
  // Depth and inlinks are computed after the crawl, so they come from the report row.
  const facts: PageFacts = {
    ...page.facts,
    ...(summary?.facts
      ? {
          depth: summary.facts.depth,
          inlinks: summary.facts.inlinks,
          indexability: summary.facts.indexability,
        }
      : {}),
  }

  const tiered = page.checks
    .map((check) => ({
      check,
      tier: issueTier(check.status, checkWeight(check.id)),
    }))
    .sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier])
  const issues = tiered.filter((entry) => entry.tier !== 'pass')
  const passed = tiered.filter((entry) => entry.tier === 'pass')
  const [showPassed, setShowPassed] = useState(false)

  const internalLink = (url: string) =>
    hasPage(url) ? (
      <button
        type="button"
        onClick={() => openPage(url)}
        className="break-all text-left font-mono text-xs underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        {pathOf(url)}
      </button>
    ) : (
      <span className="break-all font-mono text-xs">{pathOf(url)}</span>
    )

  return (
    <>
      {facts.isHtml && (
        <Section title="In search results">
          <SerpPreview url={page.url} facts={facts} />
        </Section>
      )}

      {facts.redirectTo && (
        <Section title="Redirect">
          <p className="text-sm">
            Returns {facts.redirectStatus ?? facts.status} and sends visitors to{' '}
            {internalLink(facts.redirectTo)}
            {facts.redirectHops > 1 && ` after ${facts.redirectHops} hops`}.
          </p>
        </Section>
      )}

      <Section title="Issues on this page" count={issues.length}>
        {issues.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {facts.isHtml
              ? 'Every check passed on this page.'
              : 'This URL did not return an HTML page, so on-page checks did not run.'}
          </p>
        ) : (
          <ul className="-my-2.5 divide-y divide-border">
            {issues.map(({ check, tier }) => (
              <CheckItem key={check.id} check={check} tier={tier} />
            ))}
          </ul>
        )}
        {passed.length > 0 && (
          <div className="mt-4">
            <button
              type="button"
              onClick={() => setShowPassed((value) => !value)}
              aria-expanded={showPassed}
              className="text-sm underline underline-offset-4"
            >
              {showPassed ? 'Hide' : 'Show'}{' '}
              {plural(passed.length, 'passed check')}
            </button>
            {showPassed && (
              <ul className="mt-2 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
                {passed.map(({ check }) => (
                  <li key={check.id} className="flex items-start gap-2 text-sm">
                    <TierIcon tier="pass" className="mt-0.5 size-3.5" />
                    <span className="min-w-0">
                      {check.label}
                      <span className="block truncate text-xs text-muted-foreground">
                        {check.value}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Section>

      {facts.isHtml && (
        <Section title="Page facts">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
            <Fact label="Words">{facts.wordCount.toLocaleString('en-US')}</Fact>
            <Fact label="Clicks from homepage">
              {facts.depth ?? 'Not reachable'}
            </Fact>
            <Fact label="Internal links in">{facts.inlinks}</Fact>
            <Fact label="Internal links out">{facts.internalLinks}</Fact>
            <Fact label="External links out">{facts.externalLinks}</Fact>
            <Fact label="In sitemap">{facts.inSitemap ? 'Yes' : 'No'}</Fact>
            <Fact label="Response time">
              {facts.responseMs ? `${facts.responseMs} ms` : '—'}
            </Fact>
            <Fact label="HTML size">{formatBytes(facts.htmlBytes)}</Fact>
            <Fact label="Images">
              {facts.images}
              {facts.imagesMissingAlt > 0 && (
                <span className="text-muted-foreground">
                  {' '}
                  ({facts.imagesMissingAlt} without alt)
                </span>
              )}
            </Fact>
            <Fact label="Language">{facts.lang || '—'}</Fact>
            <div className="col-span-2 sm:col-span-3">
              <Fact label="H1">
                {facts.h1 || (
                  <span className="text-muted-foreground">None</span>
                )}
              </Fact>
            </div>
            <div className="col-span-2 sm:col-span-3">
              <Fact label="Canonical">
                {facts.canonical ? (
                  <span className="font-mono text-xs">{facts.canonical}</span>
                ) : (
                  <span className="text-muted-foreground">None declared</span>
                )}
              </Fact>
            </div>
            {facts.hreflang.length > 0 && (
              <div className="col-span-2 sm:col-span-3">
                <Fact label="Hreflang">
                  {facts.hreflang.map((entry) => entry.lang).join(', ')}
                </Fact>
              </div>
            )}
          </dl>
        </Section>
      )}

      {facts.schema && (
        <Section title="Structured data">
          <div className="flex flex-wrap gap-1.5">
            {facts.schema.types.map((type) => (
              <span
                key={type}
                className="rounded-full border border-border px-2 py-0.5 text-xs"
              >
                {type}
              </span>
            ))}
          </div>
          {facts.schema.eligible.length > 0 && (
            <p className="mt-3 text-sm">
              <span className="text-muted-foreground">
                Required properties present for:{' '}
              </span>
              {facts.schema.eligible.join(', ')}
            </p>
          )}
          {facts.schema.issues.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {facts.schema.issues.map((issue, index) => (
                <li key={index} className="flex items-start gap-2 text-sm">
                  <TierIcon
                    tier={issue.severity === 'error' ? 'error' : 'notice'}
                    className="mt-0.5 size-3.5"
                  />
                  <span className="min-w-0 break-words text-muted-foreground">
                    {issue.message}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {facts.social && (
        <Section title="When shared">
          <div className="max-w-sm">
            <SocialPreview url={page.url} facts={facts} />
          </div>
        </Section>
      )}

      <Section title="Pages linking here" count={detail.inlinkCount}>
        {detail.inlinks.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No crawled page links to this URL.
            {facts.inSitemap && ' It was found through the sitemap.'}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-border rounded-xl border border-border">
              {detail.inlinks.map((link) => (
                <li
                  key={link.from}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2"
                >
                  {internalLink(link.from)}
                  <span className="text-xs text-muted-foreground">
                    {link.anchor ? `“${link.anchor}”` : 'no anchor text'}
                    {link.nofollow && ' · nofollow'}
                  </span>
                </li>
              ))}
            </ul>
            {detail.inlinkCount > detail.inlinks.length && (
              <p className="mt-2 text-xs text-muted-foreground">
                Showing {detail.inlinks.length} of {detail.inlinkCount}.
              </p>
            )}
          </>
        )}
      </Section>

      {page.links.length > 0 && (
        <Section title="Links on this page" count={page.links.length}>
          <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-xl border border-border">
            {page.links.map((link) => (
              <li
                key={link.to}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2"
              >
                {internalLink(link.to)}
                <span className="text-xs text-muted-foreground">
                  {link.anchor ? `“${link.anchor}”` : 'no anchor text'}
                  {link.nofollow && ' · nofollow'}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  )
}

export function PageDrawer({
  url,
  onClose,
}: {
  url: string | null
  onClose: () => void
}) {
  const { report, loadPage } = useReport()
  const dialog = useRef<HTMLDialogElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<{
    url: string
    detail?: PageDetail
    error?: string
  } | null>(null)

  useEffect(() => {
    const node = dialog.current
    if (!node) return
    if (url && !node.open) node.showModal()
    if (!url && node.open) node.close()
  }, [url])

  useEffect(() => {
    if (!url) return
    let cancelled = false
    scroller.current?.scrollTo({ top: 0 })
    loadPage(url)
      .then((detail) => {
        if (!cancelled) setState({ url, detail })
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({
            url,
            error:
              error instanceof Error
                ? error.message
                : 'Could not load this page.',
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [url, loadPage])

  const summary = url
    ? report.pageAnalysis.find((page) => page.url === url)
    : undefined
  const facts = summary?.facts
  const current = state && state.url === url ? state : null

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog element itself.
        if (event.target === dialog.current) onClose()
      }}
      aria-label={url ? `Details for ${pathOf(url)}` : 'Page details'}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-2xl border-l border-border bg-background p-0 text-foreground shadow-2xl backdrop:bg-foreground/25 open:flex open:flex-col print:hidden"
    >
      {url && (
        <>
          <header className="flex items-start gap-3 px-5 py-4 sm:px-6">
            <div className="min-w-0 flex-1">
              <p className="break-all font-mono text-sm">{pathOf(url)}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                {facts && <IndexabilityPill kind={facts.indexability} />}
                {facts && (
                  <span
                    className={cn('tabular-nums', statusTone(facts.status))}
                  >
                    {facts.status === 0
                      ? 'No response'
                      : `HTTP ${facts.status}`}
                  </span>
                )}
                {summary && facts?.isHtml && (
                  <span className="text-muted-foreground">
                    Page score {summary.score}
                  </span>
                )}
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="inline-flex items-center gap-1 underline underline-offset-4"
                >
                  Open page
                  <ExternalLink className="size-3" aria-hidden />
                </a>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              autoFocus
              aria-label="Close page details"
              className="flex size-9 shrink-0 items-center justify-center rounded-full outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <X className="size-4" aria-hidden />
            </button>
          </header>
          <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto pb-10">
            {current?.detail ? (
              <DrawerBody key={url} summary={summary} detail={current.detail} />
            ) : current?.error ? (
              <p
                role="alert"
                className="border-t border-border px-5 py-6 text-sm text-destructive sm:px-6"
              >
                {current.error}
              </p>
            ) : (
              <p
                className="border-t border-border px-5 py-6 text-sm text-muted-foreground sm:px-6"
                aria-live="polite"
              >
                Loading page details…
              </p>
            )}
          </div>
        </>
      )}
    </dialog>
  )
}
