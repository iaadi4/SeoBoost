import { describe, expect, it } from 'vitest'
import { fullIssuesCsv, linksCsv } from '@/lib/report-export'
import { AFFECTED_PAGE_CAP, type CrawledPage } from '@/lib/report-types'
import {
  finalizeReport,
  uncappedSiteFindings,
  type CrawlSession,
} from '@/lib/scanner'
import {
  htmlPage,
  link,
  redirectPage,
  errorPage,
  SITE,
} from '@/tests/helpers/crawl'

const u = (path: string) => `${SITE}${path}`

/** Data rows of a CSV, without the BOM and header. */
function dataRows(csv: string): string[] {
  return csv.slice(1).trimEnd().split('\r\n').slice(1)
}

function sessionWith(pages: CrawledPage[]): CrawlSession {
  return {
    origin: SITE,
    opts: {
      maxPages: 500,
      fetchTimeoutMs: 10_000,
      stripTrackingParams: true,
      userAgent: 'export-test',
      politenessDelayMs: 0,
      fetchRetries: 0,
      concurrency: 1,
      externalLinkSample: 0,
    },
    queue: [],
    queued: [],
    visited: pages.map((p) => p.url),
    discovered: pages.map((p) => p.url),
    rawPages: pages,
    domainChecks: [],
    robotsDisallowed: [],
    sitemap: {
      found: true,
      files: [`${SITE}/sitemap.xml`],
      urls: pages.filter((p) => p.facts.inSitemap).map((p) => p.url),
      truncated: false,
      lastmods: [],
    },
    lastFetchAt: 0,
    startedAt: Date.now(),
  }
}

/**
 * A site bigger than any list the stored report keeps: 320 orphan pages from
 * the sitemap, and a hub linking to 520 dead URLs and 310 redirects.
 */
function largeSite(): CrawledPage[] {
  const orphans = Array.from({ length: 320 }, (_, i) =>
    htmlPage(u(`/orphan-${i}`), { facts: { inSitemap: true } })
  )
  const dead = Array.from({ length: 520 }, (_, i) =>
    errorPage(u(`/dead-${i}`), 404)
  )
  const moved = Array.from({ length: 310 }, (_, i) =>
    redirectPage(u(`/moved-${i}`), u('/landing'))
  )
  const home = htmlPage(u('/'), {
    facts: { inSitemap: true },
    links: [
      link(u('/landing')),
      ...dead.map((p) => link(p.url, 'dead link')),
      ...moved.map((p) => link(p.url, 'moved link')),
    ],
  })
  return [home, htmlPage(u('/landing')), ...orphans, ...dead, ...moved]
}

describe('exports of a large report', () => {
  const pages = largeSite()
  const report = finalizeReport(sessionWith(pages), {})
  const stored = JSON.parse(JSON.stringify(pages)) as CrawledPage[]
  const full = uncappedSiteFindings(report, stored)

  it('starts from a report whose own lists are capped', () => {
    const orphanCheck = report.aggregatedChecks.find(
      (c) => c.id === 'orphan-pages'
    )
    expect(orphanCheck?.issueCount).toBe(320)
    expect(orphanCheck?.pageBreakdown).toHaveLength(AFFECTED_PAGE_CAP)
    expect(report.links?.orphansTotal).toBe(320)
    expect(report.links?.orphans).toHaveLength(300)
    expect(report.links?.brokenTotal).toBe(520)
    expect(report.links?.broken).toHaveLength(500)
    expect(report.links?.redirectedTotal).toBe(310)
    expect(report.links?.redirected).toHaveLength(300)
  })

  it('rebuilds every site-level row from the stored pages', () => {
    expect(full.affected.get('orphan-pages')).toHaveLength(320)
    expect(full.links.orphans).toHaveLength(320)
    expect(full.links.broken).toHaveLength(520)
    expect(full.links.redirected).toHaveLength(310)
  })

  it('agrees with the report on the rows the report did keep', () => {
    const orphanCheck = report.aggregatedChecks.find(
      (c) => c.id === 'orphan-pages'
    )
    expect(
      full.affected.get('orphan-pages')?.slice(0, AFFECTED_PAGE_CAP)
    ).toEqual(orphanCheck?.pageBreakdown)
    expect(full.links.broken.slice(0, 500)).toEqual(report.links?.broken)
  })

  it('puts every orphan page in the issues CSV', () => {
    const rows = dataRows(fullIssuesCsv(report, stored, full.affected))
    const orphanRows = rows.filter((row) => row.includes('Orphan pages'))

    expect(orphanRows).toHaveLength(320)
    expect(orphanRows.some((row) => row.includes(u('/orphan-319')))).toBe(true)
  })

  it('is still capped when the rebuilt rows are not supplied', () => {
    const rows = dataRows(fullIssuesCsv(report, stored))

    expect(rows.filter((row) => row.includes('Orphan pages'))).toHaveLength(
      AFFECTED_PAGE_CAP
    )
  })

  it('puts every broken link, redirected link and orphan in the links CSV', () => {
    const rows = dataRows(linksCsv(report, full.links))

    expect(
      rows.filter((row) => row.startsWith('Broken internal link'))
    ).toHaveLength(520)
    expect(
      rows.filter((row) => row.startsWith('Internal link to a redirect'))
    ).toHaveLength(310)
    expect(rows.filter((row) => row.startsWith('Orphan page'))).toHaveLength(
      320
    )
  })

  it('keeps the report’s own rows for a check that cannot be rebuilt', () => {
    const kept = [
      {
        path: '/a',
        url: u('/a'),
        status: 'warning' as const,
        value: 'x',
        message: 'y',
      },
      {
        path: '/b',
        url: u('/b'),
        status: 'warning' as const,
        value: 'x',
        message: 'y',
      },
    ]
    const withSitemapFinding = {
      ...report,
      aggregatedChecks: [
        {
          ...report.aggregatedChecks[0]!,
          id: 'sitemap-only-finding',
          label: 'Sitemap only finding',
          status: 'warning' as const,
          scope: 'site' as const,
          pageBreakdown: kept,
        },
      ],
    }
    // The rebuild produced fewer rows than the report holds: trust the report.
    const rebuilt = new Map([['sitemap-only-finding', kept.slice(0, 1)]])

    const rows = dataRows(fullIssuesCsv(withSitemapFinding, [], rebuilt))

    expect(
      rows.filter((row) => row.includes('Sitemap only finding'))
    ).toHaveLength(2)
  })
})
