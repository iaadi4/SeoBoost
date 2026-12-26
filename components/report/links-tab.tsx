'use client'

import type { ReactNode } from 'react'
import type { LinkIssue } from '@/lib/report-types'
import { pathOf, plural } from '@/lib/report-view'
import { ColumnChart } from './charts'
import { EmptyNote, Panel, Stat } from './primitives'
import { useReport } from './report-context'

function PageLink({ url, external }: { url: string; external?: boolean }) {
  const { openPage, hasPage } = useReport()
  if (!external && hasPage(url)) {
    return (
      <button
        type="button"
        onClick={() => openPage(url)}
        className="break-all text-left font-mono text-xs underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        {pathOf(url)}
      </button>
    )
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="break-all font-mono text-xs underline decoration-border underline-offset-4 hover:decoration-foreground"
    >
      {external ? url : pathOf(url)}
    </a>
  )
}

function LinkTable({
  links,
  total,
  external,
  lastColumn,
  renderLast,
}: {
  links: LinkIssue[]
  total: number
  external?: boolean
  lastColumn: string
  renderLast: (link: LinkIssue) => ReactNode
}) {
  return (
    <>
      <div className="max-h-96 overflow-auto rounded-xl border border-border">
        <table className="w-full min-w-[34rem] text-left text-sm">
          <thead className="sticky top-0 bg-card">
            <tr className="border-b border-border text-xs text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                Linked from
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Link target
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Anchor text
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {lastColumn}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {links.map((link, index) => (
              <tr
                key={`${link.from}-${link.to}-${index}`}
                className="align-top"
              >
                <td className="px-3 py-2">
                  <PageLink url={link.from} />
                </td>
                <td className="px-3 py-2">
                  <PageLink url={link.to} external={external} />
                </td>
                <td className="px-3 py-2 text-xs text-muted-foreground">
                  {link.anchor || <span className="italic">no text</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">
                  {renderLast(link)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > links.length && (
        <p className="mt-2 text-xs text-muted-foreground">
          Showing {links.length} of {total.toLocaleString('en-US')}. The links
          CSV export has the same rows; fix the pattern and rescan to see the
          rest.
        </p>
      )}
    </>
  )
}

export function LinksTab() {
  const { report, showPages } = useReport()
  const links = report.links
  if (!links) {
    return (
      <EmptyNote title="No link data in this report">
        Rescan the site to build the internal link graph.
      </EmptyNote>
    )
  }

  const depthColumns = links.depthHistogram
    .map((value, index) => ({
      label:
        index === links.depthHistogram.length - 1 && index >= 8
          ? `${index}+`
          : String(index),
      value,
      flagged: index >= 4,
    }))
    // Trailing empty depths add nothing.
    .filter((_, index, all) =>
      all.slice(index).some((column) => column.value > 0)
    )

  const external = links.external
  const capped = report.coverage?.stopReason === 'cap'

  return (
    <div className="space-y-5">
      <Panel>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 lg:grid-cols-5">
          <Stat
            label="Internal links"
            value={links.internalLinks.toLocaleString('en-US')}
            hint="between crawled pages"
          />
          <Stat
            label="Broken"
            value={links.brokenTotal.toLocaleString('en-US')}
            tone={links.brokenTotal > 0 ? 'bad' : undefined}
            hint="point at an error page"
          />
          <Stat
            label="To redirects"
            value={links.redirectedTotal.toLocaleString('en-US')}
            tone={links.redirectedTotal > 0 ? 'warn' : undefined}
            hint="an extra hop each"
          />
          <Stat
            label="Orphan pages"
            value={links.orphansTotal.toLocaleString('en-US')}
            tone={links.orphansTotal > 0 ? 'warn' : undefined}
            hint="no internal links in"
          />
          <Stat
            label="Deepest page"
            value={links.maxDepth}
            hint={`${links.maxDepth === 1 ? 'click' : 'clicks'} from the homepage`}
          />
        </dl>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          title="Click depth"
          description="How many clicks each indexable page is from the homepage. Pages four or more clicks deep are crawled less often."
        >
          {depthColumns.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No indexable pages were reached from the homepage.
            </p>
          ) : (
            <>
              <ColumnChart
                columns={depthColumns}
                label="Pages by click depth"
                unit="pages"
              />
              <p className="mt-2 text-center text-xs text-muted-foreground">
                Clicks from the homepage
              </p>
            </>
          )}
          {links.unreachable > 0 && (
            <p className="mt-3 text-sm text-muted-foreground">
              {plural(links.unreachable, 'indexable page')} could not be reached
              by following links from the homepage{' '}
              <button
                type="button"
                onClick={() => showPages('orphan')}
                className="underline underline-offset-4"
              >
                (see pages with no inlinks)
              </button>
              .
            </p>
          )}
        </Panel>

        <Panel
          title="Most linked pages"
          description="Internal links are how a site says which pages matter most."
        >
          {links.topLinked.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No internal links were found.
            </p>
          ) : (
            <ol className="divide-y divide-border text-sm">
              {links.topLinked.slice(0, 8).map((entry) => (
                <li
                  key={entry.url}
                  className="flex items-baseline justify-between gap-4 py-2"
                >
                  <PageLink url={entry.url} />
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {plural(entry.inlinks, 'inlink')}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>

      <Panel
        title="Broken internal links"
        description="Links on your pages that lead to a URL returning an error. Visitors hit a dead end and crawlers waste the request."
      >
        {links.broken.length === 0 ? (
          <EmptyNote title="No broken internal links">
            Every internal link that was followed led to a working page.
          </EmptyNote>
        ) : (
          <LinkTable
            links={links.broken}
            total={links.brokenTotal}
            lastColumn="Returns"
            renderLast={(link) => (
              <span className="font-medium text-destructive">
                {link.status ? `HTTP ${link.status}` : 'No response'}
              </span>
            )}
          />
        )}
      </Panel>

      {links.redirected.length > 0 && (
        <Panel
          title="Internal links to redirects"
          description="These links work, but each goes through a redirect first. Point them straight at the final URL."
        >
          <LinkTable
            links={links.redirected}
            total={links.redirectedTotal}
            lastColumn="Ends up at"
            renderLast={(link) =>
              link.finalUrl ? (
                <PageLink url={link.finalUrl} />
              ) : (
                <span className="text-muted-foreground">—</span>
              )
            }
          />
        </Panel>
      )}

      {links.orphans.length > 0 && (
        <Panel
          title="Orphan pages"
          description={
            capped
              ? 'Indexable pages that no crawled page links to. The crawl stopped at the URL limit, so some of these may be linked from pages that were not reached.'
              : 'Indexable pages that no other page links to. They were found through the sitemap, and are hard for visitors and crawlers to reach.'
          }
        >
          <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-xl border border-border">
            {links.orphans.map((url) => (
              <li key={url} className="px-3 py-2">
                <PageLink url={url} />
              </li>
            ))}
          </ul>
          {links.orphansTotal > links.orphans.length && (
            <p className="mt-2 text-xs text-muted-foreground">
              Showing {links.orphans.length} of {links.orphansTotal}.
            </p>
          )}
        </Panel>
      )}

      {external && external.checked > 0 && (
        <Panel
          title="Broken external links"
          description={`${
            external.checked < external.total
              ? `A sample of ${external.checked} of ${external.total} outbound links was tested`
              : `All ${external.checked} outbound links were tested`
          }. Only definite failures are listed: a 404, a 410, or a domain that no longer exists. Sites that block bots are not counted.`}
        >
          {external.broken.length === 0 ? (
            <EmptyNote title="None of the tested links are dead" />
          ) : (
            <LinkTable
              links={external.broken}
              total={external.broken.length}
              external
              lastColumn="Returns"
              renderLast={(link) => (
                <span className="font-medium text-tier-warning">
                  {link.status ? `HTTP ${link.status}` : 'Domain not found'}
                </span>
              )}
            />
          )}
        </Panel>
      )}
    </div>
  )
}
