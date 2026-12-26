import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PageAnalysis } from '@/lib/report-types'
import {
  csvCell,
  exportFilename,
  fullIssuesCsv,
  issuesCsv,
  linksCsv,
  pagesCsv,
  toCsv,
} from '@/lib/report-export'
import { aggregated, facts, seoReport, SITE } from '@/tests/helpers/crawl'

const u = (path: string) => `${SITE}${path}`
const BOM = '\uFEFF'

/** Split a CSV built from comma-free fixture values back into cells. */
function table(csv: string): string[][] {
  expect(csv.startsWith(BOM)).toBe(true)
  expect(csv.endsWith('\r\n')).toBe(true)
  return csv
    .slice(1, -2)
    .split('\r\n')
    .map((line) => line.split(','))
}

describe('csvCell', () => {
  it('writes nothing for null and undefined', () => {
    expect(csvCell(null)).toBe('')
    expect(csvCell(undefined)).toBe('')
  })

  it('writes numbers, zero and booleans as text', () => {
    expect(csvCell(42)).toBe('42')
    expect(csvCell(0)).toBe('0')
    expect(csvCell(3.5)).toBe('3.5')
    expect(csvCell(false)).toBe('false')
  })

  it('leaves plain text alone', () => {
    expect(csvCell('About us')).toBe('About us')
    expect(csvCell('https://example.com/a?b=1')).toBe(
      'https://example.com/a?b=1'
    )
    expect(csvCell('Up-to-date pricing = better conversions')).toBe(
      'Up-to-date pricing = better conversions'
    )
  })

  it('quotes cells containing a comma, quote or line break', () => {
    expect(csvCell('Shoes, boots and sandals')).toBe(
      '"Shoes, boots and sandals"'
    )
    expect(csvCell('The "best" shoes')).toBe('"The ""best"" shoes"')
    expect(csvCell('Line one\nLine two')).toBe('"Line one\nLine two"')
    expect(csvCell('Line one\r\nLine two')).toBe('"Line one\r\nLine two"')
  })

  it.each([
    ['=SUM(A1:A9)', "'=SUM(A1:A9)"],
    ['+44 20 7946 0000', "'+44 20 7946 0000"],
    ['-2+3', "'-2+3"],
    ['@SUM(1+1)', "'@SUM(1+1)"],
    ['\tTabbed', "'\tTabbed"],
  ])(
    'defuses %j so a spreadsheet will not run it as a formula',
    (input, expected) => {
      expect(csvCell(input)).toBe(expected)
    }
  )

  it('defuses and quotes a formula that also needs quoting', () => {
    expect(csvCell('=HYPERLINK("http://evil.example","Click")')).toBe(
      '"\'=HYPERLINK(""http://evil.example"",""Click"")"'
    )
    expect(csvCell("=cmd|' /C calc'!A0, now")).toBe(
      "\"'=cmd|' /C calc'!A0, now\""
    )
    expect(csvCell('\rreturn')).toBe('"\'\rreturn"')
  })

  it('keeps a negative number numeric', () => {
    expect(csvCell(-12)).toBe('-12')
  })
})

describe('toCsv', () => {
  it('starts with a UTF-8 BOM and ends every row, including the last, with CRLF', () => {
    expect(
      toCsv(
        ['Name', 'Note'],
        [
          ['Home', 'ok'],
          ['Shoes, boots', null],
          [7, '=1+1'],
        ]
      )
    ).toBe(`${BOM}Name,Note\r\nHome,ok\r\n"Shoes, boots",\r\n7,'=1+1\r\n`)
  })

  it('writes just the header for an empty table', () => {
    expect(toCsv(['A', 'B'], [])).toBe(`${BOM}A,B\r\n`)
  })

  it('escapes header cells too', () => {
    expect(toCsv(['Title, short'], [])).toBe(`${BOM}"Title, short"\r\n`)
  })
})

describe('pagesCsv', () => {
  const htmlRow: PageAnalysis = {
    url: u('/pricing'),
    path: '/pricing',
    score: 87,
    issuesCount: 3,
    errors: 1,
    warnings: 2,
    notices: 0,
    checks: [],
    facts: facts({
      title: 'Pricing plans',
      description: 'Simple pricing for every team',
      h1: 'Pricing',
      wordCount: 640,
      depth: 1,
      inlinks: 12,
      internalLinks: 18,
      externalLinks: 2,
      inSitemap: true,
      canonical: u('/pricing'),
      responseMs: 231,
      htmlBytes: 20480,
      images: 5,
      imagesMissingAlt: 1,
      lang: 'en-GB',
    }),
  }
  const redirectRow: PageAnalysis = {
    url: u('/old-pricing'),
    path: '/old-pricing',
    score: 0,
    issuesCount: 0,
    checks: [],
    facts: facts({
      status: 301,
      isHtml: false,
      indexability: 'redirect',
      redirectTo: u('/pricing'),
      redirectStatus: 301,
      responseMs: 0,
      htmlBytes: 0,
      wordCount: 0,
      lang: '',
      depth: null,
      inlinks: 2,
    }),
  }
  const legacyRow: PageAnalysis = {
    url: u('/legacy'),
    path: '/legacy',
    score: 55,
    issuesCount: 4,
    checks: [],
  }

  const rows = table(
    pagesCsv(seoReport({ pageAnalysis: [htmlRow, redirectRow, legacyRow] }))
  )

  it('has one header row and one row per crawled URL, all the same width', () => {
    expect(rows).toHaveLength(4)
    expect(rows[0]).toEqual([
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
    ])
    expect(rows.every((row) => row.length === 24)).toBe(true)
  })

  it('writes every column for an analysed HTML page', () => {
    expect(rows[1]).toEqual([
      u('/pricing'),
      '200',
      'indexable',
      '87',
      '1',
      '2',
      '0',
      'Pricing plans',
      '13',
      'Simple pricing for every team',
      'Pricing',
      '640',
      '1',
      '12',
      '18',
      '2',
      'yes',
      u('/pricing'),
      '',
      '231',
      '20480',
      '5',
      '1',
      'en-GB',
    ])
  })

  it('leaves page-only columns blank for a redirect and shows where it goes', () => {
    expect(rows[2]).toEqual([
      u('/old-pricing'),
      '301',
      'redirect',
      '', // no page score
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '', // word count
      '', // unreachable: no depth
      '2',
      '',
      '',
      'no',
      '',
      u('/pricing'),
      '',
      '',
      '',
      '',
      '',
    ])
  })

  it('still lists a page from an older report that has no facts', () => {
    expect(rows[3][0]).toBe(u('/legacy'))
    expect(rows[3][3]).toBe('55')
    expect(rows[3].filter((cell) => cell !== '')).toEqual([u('/legacy'), '55'])
  })

  it('escapes page text taken from the crawled site', () => {
    const csv = pagesCsv(
      seoReport({
        pageAnalysis: [
          {
            ...htmlRow,
            facts: facts({
              title: '=IMPORTXML("http://evil.example")',
              h1: 'Shoes, boots',
            }),
          },
        ],
      })
    )
    expect(csv).toContain('"\'=IMPORTXML(""http://evil.example"")"')
    expect(csv).toContain('"Shoes, boots"')
  })
})

describe('issuesCsv', () => {
  const report = seoReport({
    aggregatedChecks: [
      aggregated({
        id: 'title',
        label: 'Title tag',
        category: 'meta',
        status: 'critical',
        tier: 'error',
        scope: 'page',
        issueCount: 2,
        howToFix: 'Add a title',
        reference: 'https://example.org/title',
        pageBreakdown: [
          {
            path: '/a',
            url: u('/a'),
            status: 'critical',
            value: 'Missing',
            message: 'No title tag',
          },
          {
            path: '/b',
            status: 'critical',
            value: 'Empty',
            message: 'Title is empty',
          },
        ],
      }),
      aggregated({
        id: 'h1',
        label: 'H1 heading',
        category: 'content',
        status: 'good',
      }),
      aggregated({
        id: 'sitemap',
        label: 'XML sitemap',
        category: 'domain',
        status: 'warning',
        scope: 'site',
        currentValue: 'Not found',
        issueText: 'No sitemap was found',
        howToFix: 'Publish a sitemap',
      }),
      aggregated({
        id: 'favicon',
        label: 'Favicon',
        category: 'technical',
        status: 'critical',
        currentValue: 'Missing',
        issueText: 'No favicon',
        howToFix: 'Add one',
      }),
    ],
  })
  const rows = table(issuesCsv(report))

  it('has the documented header', () => {
    expect(rows[0]).toEqual([
      'Severity',
      'Check',
      'Category',
      'Scope',
      'Affected URL',
      'Found',
      'Detail',
      'How to fix',
      'Reference',
    ])
  })

  it('writes one row per affected page, preferring the full URL', () => {
    expect(rows[1]).toEqual([
      'error',
      'Title tag',
      'meta',
      'page',
      u('/a'),
      'Missing',
      'No title tag',
      'Add a title',
      'https://example.org/title',
    ])
    expect(rows[2]).toEqual([
      'error',
      'Title tag',
      'meta',
      'page',
      '/b',
      'Empty',
      'Title is empty',
      'Add a title',
      'https://example.org/title',
    ])
  })

  it('writes one row with no URL for a finding without a page list', () => {
    expect(rows[3]).toEqual([
      'warning',
      'XML sitemap',
      'domain',
      'site',
      '',
      'Not found',
      'No sitemap was found',
      'Publish a sitemap',
      '',
    ])
  })

  it('falls back to the status when a finding has no tier, and leaves scope blank', () => {
    expect(rows[4].slice(0, 4)).toEqual([
      'critical',
      'Favicon',
      'technical',
      '',
    ])
  })

  it('leaves passing checks out', () => {
    expect(rows).toHaveLength(5)
    expect(rows.some((row) => row[1] === 'H1 heading')).toBe(false)
  })
})

describe('linksCsv', () => {
  it('lists broken, redirected, external and orphan findings in one sheet', () => {
    const report = seoReport({
      links: {
        internalLinks: 40,
        broken: [
          { from: u('/'), to: u('/gone'), anchor: 'Old offer', status: 404 },
        ],
        brokenTotal: 1,
        redirected: [
          {
            from: u('/'),
            to: u('/old'),
            anchor: 'Pricing',
            status: 301,
            finalUrl: u('/pricing'),
          },
        ],
        redirectedTotal: 1,
        orphans: [u('/landing')],
        orphansTotal: 1,
        depthHistogram: [1, 3, 0, 0, 0, 0, 0, 0, 0],
        unreachable: 1,
        maxDepth: 1,
        topLinked: [],
        external: {
          checked: 2,
          total: 2,
          broken: [
            {
              from: u('/blog'),
              to: 'https://gone.example/x',
              anchor: '',
              status: 410,
            },
            {
              from: u('/blog'),
              to: 'https://expired.example/',
              anchor: '',
              status: 0,
            },
          ],
        },
      },
    })

    expect(table(linksCsv(report))).toEqual([
      ['Type', 'From', 'To', 'Anchor text', 'Status', 'Final destination'],
      ['Broken internal link', u('/'), u('/gone'), 'Old offer', '404', ''],
      [
        'Internal link to a redirect',
        u('/'),
        u('/old'),
        'Pricing',
        '301',
        u('/pricing'),
      ],
      [
        'Broken external link',
        u('/blog'),
        'https://gone.example/x',
        '',
        '410',
        '',
      ],
      [
        'Broken external link',
        u('/blog'),
        'https://expired.example/',
        '',
        'no response',
        '',
      ],
      [
        'Orphan page (no internal links point to it)',
        '',
        u('/landing'),
        '',
        '',
        '',
      ],
    ])
  })

  it('is just the header for a report without link data', () => {
    expect(linksCsv(seoReport())).toBe(
      `${BOM}Type,From,To,Anchor text,Status,Final destination\r\n`
    )
  })
})

describe('fullIssuesCsv', () => {
  const report = seoReport({
    aggregatedChecks: [
      aggregated({
        id: 'title-length',
        label: 'Title length',
        category: 'meta',
        status: 'warning',
        tier: 'notice',
        scope: 'page',
        howToFix: 'Shorten it',
        // The stored sample is capped; the page rows hold the full list.
        pageBreakdown: [
          {
            path: '/a',
            url: u('/a'),
            status: 'warning',
            value: '80 chars',
            message: 'Too long',
          },
        ],
      }),
      aggregated({
        id: 'duplicate-titles',
        label: 'Duplicate titles',
        category: 'meta',
        status: 'critical',
        tier: 'error',
        scope: 'site',
        howToFix: 'Make each title unique',
        pageBreakdown: [
          {
            path: '/a',
            url: u('/a'),
            status: 'critical',
            value: 'Shoes',
            message: 'Shared with /b',
          },
        ],
      }),
      aggregated({
        id: 'sitemap',
        label: 'XML sitemap',
        category: 'domain',
        status: 'warning',
        tier: 'warning',
        scope: 'site',
        currentValue: 'Not found',
        issueText: 'No sitemap was found',
        howToFix: 'Publish a sitemap',
      }),
    ],
  })
  const pages = [
    {
      url: u('/a'),
      checks: [
        {
          id: 'title-length',
          status: 'warning',
          value: '80 chars',
          message: 'Too long',
        },
        {
          id: 'duplicate-titles',
          status: 'critical',
          value: 'Shoes',
          message: 'Shared',
        },
        { id: 'h1', status: 'good', value: '1 H1', message: 'Fine' },
      ],
    },
    {
      url: u('/b'),
      checks: [
        {
          id: 'title-length',
          status: 'warning',
          value: '95 chars',
          message: 'Far too long',
        },
        {
          id: 'experimental',
          status: 'critical',
          value: 'Bad',
          message: 'Unknown check failed',
        },
      ],
    },
  ]
  const rows = table(fullIssuesCsv(report, pages))

  it('lists every failing page for page-level checks, not just the stored sample', () => {
    const titleLength = rows.filter((row) => row[1] === 'Title length')
    expect(titleLength).toEqual([
      [
        'notice',
        'Title length',
        'meta',
        'page',
        u('/a'),
        '80 chars',
        'Too long',
        'Shorten it',
        '',
      ],
      [
        'notice',
        'Title length',
        'meta',
        'page',
        u('/b'),
        '95 chars',
        'Far too long',
        'Shorten it',
        '',
      ],
    ])
  })

  it('takes site-level findings from the report once, not again from each page', () => {
    expect(rows.filter((row) => row[1] === 'Duplicate titles')).toEqual([
      [
        'error',
        'Duplicate titles',
        'meta',
        'site',
        u('/a'),
        'Shoes',
        'Shared with /b',
        'Make each title unique',
        '',
      ],
    ])
    expect(rows.filter((row) => row[1] === 'XML sitemap')).toEqual([
      [
        'warning',
        'XML sitemap',
        'domain',
        'site',
        '',
        'Not found',
        'No sitemap was found',
        'Publish a sitemap',
        '',
      ],
    ])
  })

  it('keeps a failing page check the report has no summary for', () => {
    expect(rows.filter((row) => row[1] === 'experimental')).toEqual([
      [
        'critical',
        'experimental',
        '',
        'page',
        u('/b'),
        'Bad',
        'Unknown check failed',
        '',
        '',
      ],
    ])
  })

  it('orders rows from errors down to notices and skips passes', () => {
    expect(rows.slice(1).map((row) => row[0])).toEqual([
      'error',
      'critical',
      'warning',
      'notice',
      'notice',
    ])
  })
})

describe('exportFilename', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('names the file after the host, the export kind and today’s date', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-04T09:15:00Z'))
    expect(exportFilename('https://www.example.com', 'pages', 'csv')).toBe(
      'seoboost-www.example.com-pages-2026-03-04.csv'
    )
    expect(
      exportFilename('https://example.com/some/path?x=1', 'issues', 'csv')
    ).toBe('seoboost-example.com-issues-2026-03-04.csv')
  })

  it('makes a safe name from input that is not a URL', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-04T09:15:00Z'))
    expect(exportFilename('my site/../etc', 'links', 'csv')).toBe(
      'seoboost-my-site-..-etc-links-2026-03-04.csv'
    )
    expect(exportFilename('', 'pages', 'csv')).toBe(
      'seoboost-site-pages-2026-03-04.csv'
    )
  })

  it('limits the host part to 80 characters', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-04T09:15:00Z'))
    const name = exportFilename(`${'a'.repeat(120)}.example`, 'pages', 'csv')
    expect(name).toBe(`seoboost-${'a'.repeat(80)}-pages-2026-03-04.csv`)
  })
})
