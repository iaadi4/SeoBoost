import type { AffectedPage, LinkGraphSummary, SEOReport } from '@/lib/report-types'

/**
 * CSV exports of a finished report. Pure string builders so they can be
 * tested without a request.
 */

/** Quote a cell, and defuse values a spreadsheet would run as a formula. */
export function csvCell(value: unknown): string {
  if (value == null) return ''
  let text = String(value)
  // Text that a spreadsheet would run as a formula is defused with a leading
  // quote. A real number such as -12 is data, not a formula, and stays numeric.
  const isNumber = typeof value === 'number' && Number.isFinite(value)
  if (!isNumber && /^[\t\r\n]|^\s*[=+\-@]/.test(text)) text = `'${text}`
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`
  return text
}

export function toCsv(header: string[], rows: unknown[][]): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(','))
  // BOM so Excel reads UTF-8; CRLF per RFC 4180.
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

export function pagesCsv(report: SEOReport): string {
  const header = [
    'URL',
    'Status',
    'Indexability',
    'Page score',
    'Errors',
    'Warnings',
    'Notices',
    'Title',
    'Title length',
    'Meta description',
    'H1',
    'Word count',
    'Click depth',
    'Inlinks',
    'Internal links out',
    'External links out',
    'In sitemap',
    'Canonical',
    'Redirects to',
    'Response ms',
    'HTML bytes',
    'Images',
    'Images missing alt',
    'Lang',
  ]
  const rows = report.pageAnalysis.map((page) => {
    const f = page.facts
    return [
      page.url,
      f?.status ?? '',
      f?.indexability ?? '',
      f?.isHtml === false ? '' : page.score,
      page.errors ?? '',
      page.warnings ?? '',
      page.notices ?? '',
      f?.title ?? '',
      f?.title ? f.title.length : '',
      f?.description ?? '',
      f?.h1 ?? '',
      f?.isHtml ? f.wordCount : '',
      f?.depth ?? '',
      f?.inlinks ?? '',
      f?.isHtml ? f.internalLinks : '',
      f?.isHtml ? f.externalLinks : '',
      f ? (f.inSitemap ? 'yes' : 'no') : '',
      f?.canonical ?? '',
      f?.redirectTo ?? '',
      f?.responseMs || '',
      f?.htmlBytes || '',
      f?.isHtml ? f.images : '',
      f?.isHtml ? f.imagesMissingAlt : '',
      f?.lang ?? '',
    ]
  })
  return toCsv(header, rows)
}

export function issuesCsv(report: SEOReport): string {
  const header = [
    'Severity',
    'Check',
    'Category',
    'Scope',
    'Affected URL',
    'Found',
    'Detail',
    'How to fix',
    'Reference',
  ]
  const rows: unknown[][] = []
  for (const check of report.aggregatedChecks) {
    if (check.status === 'good') continue
    const base = [
      check.tier ?? check.status,
      check.label,
      check.category,
      check.scope ?? '',
    ]
    const affected = check.pageBreakdown ?? []
    if (affected.length === 0) {
      rows.push([
        ...base,
        '',
        check.currentValue,
        check.issueText,
        check.howToFix,
        check.reference ?? '',
      ])
      continue
    }
    for (const page of affected) {
      rows.push([
        ...base,
        page.url ?? page.path,
        page.value,
        page.message,
        check.howToFix,
        check.reference ?? '',
      ])
    }
  }
  return toCsv(header, rows)
}

/**
 * `full` carries the complete lists rebuilt from the stored pages; without
 * it the rows are the capped ones kept in the report.
 */
export function linksCsv(
  report: SEOReport,
  full?: Pick<LinkGraphSummary, 'broken' | 'redirected' | 'orphans'>
): string {
  const header = [
    'Type',
    'From',
    'To',
    'Anchor text',
    'Status',
    'Final destination',
  ]
  const rows: unknown[][] = []
  const links = report.links
  for (const link of full?.broken ?? links?.broken ?? []) {
    rows.push([
      'Broken internal link',
      link.from,
      link.to,
      link.anchor,
      link.status ?? '',
      '',
    ])
  }
  for (const link of full?.redirected ?? links?.redirected ?? []) {
    rows.push([
      'Internal link to a redirect',
      link.from,
      link.to,
      link.anchor,
      link.status ?? '',
      link.finalUrl ?? '',
    ])
  }
  for (const link of links?.external?.broken ?? []) {
    rows.push([
      'Broken external link',
      link.from,
      link.to,
      link.anchor,
      link.status || 'no response',
      '',
    ])
  }
  for (const url of full?.orphans ?? links?.orphans ?? []) {
    rows.push([
      'Orphan page (no internal links point to it)',
      '',
      url,
      '',
      '',
      '',
    ])
  }
  return toCsv(header, rows)
}

export function exportFilename(
  domain: string,
  kind: string,
  ext: string
): string {
  let host = domain
  try {
    host = new URL(domain).hostname
  } catch {
    /* keep as given */
  }
  const safe = host.replace(/[^a-z0-9.-]/gi, '-').slice(0, 80) || 'site'
  const date = new Date().toISOString().slice(0, 10)
  return `seoboost-${safe}-${kind}-${date}.${ext}`
}

/**
 * Every failing check on every page, not just the capped sample stored with
 * the report. Page-level findings come from the page rows. Site-level ones
 * use `siteRows` (rebuilt from the page rows, uncapped) where it has at
 * least as many rows as the report kept, and the report's own rows otherwise.
 */
export function fullIssuesCsv(
  report: SEOReport,
  pages: Array<{
    url: string
    checks: Array<{
      id: string
      status: string
      value: string
      message: string
    }>
  }>,
  siteRows?: Map<string, AffectedPage[]>
): string {
  const header = [
    'Severity',
    'Check',
    'Category',
    'Scope',
    'Affected URL',
    'Found',
    'Detail',
    'How to fix',
    'Reference',
  ]
  const byId = new Map(
    report.aggregatedChecks.map((check) => [check.id, check])
  )
  const rows: unknown[][] = []

  for (const check of report.aggregatedChecks) {
    if (check.status === 'good' || check.scope === 'page') continue
    const base = [
      check.tier ?? check.status,
      check.label,
      check.category,
      'site',
    ]
    const stored = check.pageBreakdown ?? []
    const rebuilt = siteRows?.get(check.id) ?? []
    const affected = rebuilt.length >= stored.length ? rebuilt : stored
    if (affected.length === 0) {
      rows.push([
        ...base,
        '',
        check.currentValue,
        check.issueText,
        check.howToFix,
        check.reference ?? '',
      ])
    }
    for (const page of affected) {
      rows.push([
        ...base,
        page.url ?? page.path,
        page.value,
        page.message,
        check.howToFix,
        check.reference ?? '',
      ])
    }
  }

  for (const page of pages) {
    for (const found of page.checks) {
      if (found.status === 'good') continue
      const check = byId.get(found.id)
      // A site-level finding with the same id already covers this page.
      if (check && check.scope !== 'page') continue
      rows.push([
        check?.tier ?? found.status,
        check?.label ?? found.id,
        check?.category ?? '',
        'page',
        page.url,
        found.value,
        found.message,
        check?.howToFix ?? '',
        check?.reference ?? '',
      ])
    }
  }

  const order: Record<string, number> = {
    error: 0,
    critical: 0,
    warning: 1,
    notice: 2,
  }
  rows.sort((a, b) => (order[String(a[0])] ?? 3) - (order[String(b[0])] ?? 3))
  return toCsv(header, rows)
}
