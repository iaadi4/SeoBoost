import { beforeEach, describe, expect, it, vi } from 'vitest'

const getUser = vi.fn()
const findUnique = vi.fn()
const update = vi.fn()
const deleteMany = vi.fn()
const loadPageDetail = vi.fn()
const loadAllPages = vi.fn()

vi.mock('@/utils/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser } })),
}))

vi.mock('@/lib/prisma', () => ({
  default: {
    domainReport: { findUnique, update, deleteMany },
  },
}))

vi.mock('@/lib/report-access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/report-access')>()
  return { ...actual, loadPageDetail, loadAllPages }
})

const TOKEN = 'a'.repeat(32)

const storedReport = JSON.stringify({
  status: 'complete',
  version: 3,
  domain: 'https://example.com',
  summary: {
    score: 88,
    grade: 'B',
    criticalIssues: 0,
    warningIssues: 1,
    noticeIssues: 0,
    passedChecks: 1,
    totalChecks: 2,
    topPriorities: [],
  },
  pagesScanned: 1,
  pageAnalysis: [
    {
      url: 'https://example.com/',
      path: '/',
      score: 88,
      issuesCount: 1,
      checks: [],
    },
  ],
  aggregatedChecks: [
    {
      id: 'canonical',
      label: 'Canonical URL',
      category: 'meta',
      status: 'warning',
      currentValue: 'Missing',
      issueCount: 1,
      totalScanned: 1,
      issueText: 'No canonical tag found',
      tier: 'warning',
      scope: 'page',
      pageBreakdown: [
        {
          url: 'https://example.com/',
          path: '/',
          value: '=HYPERLINK("x")',
          status: 'warning',
        },
      ],
    },
  ],
  checksByCategory: {},
  scannedAt: '2026-12-26T10:00:00.000Z',
  durationMs: 1000,
})

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rep-1',
    userId: 'owner',
    domainUrl: 'https://example.com',
    score: 88,
    status: 'complete',
    shareToken: null,
    reportData: storedReport,
    createdAt: new Date('2026-12-26T10:00:00.000Z'),
    ...overrides,
  }
}

function signedInAs(id: string | null) {
  getUser.mockResolvedValue({ data: { user: id ? { id } : null } })
}

const params = { params: Promise.resolve({ id: 'rep-1' }) }

beforeEach(() => {
  for (const mock of [
    getUser,
    findUnique,
    update,
    deleteMany,
    loadPageDetail,
    loadAllPages,
  ]) {
    mock.mockReset()
  }
  loadAllPages.mockResolvedValue([])
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('share link API', () => {
  async function share(method: 'POST' | 'DELETE') {
    const route = await import('@/app/api/report/[id]/share/route')
    const request = new Request('http://localhost/api/report/rep-1/share', {
      method,
    })
    return method === 'POST'
      ? route.POST(request, params)
      : route.DELETE(request, params)
  }

  it('refuses a visitor who is not signed in', async () => {
    signedInAs(null)
    const res = await share('POST')
    expect(res.status).toBe(401)
    expect(update).not.toHaveBeenCalled()
  })

  it("does not reveal or share another account's report", async () => {
    signedInAs('someone-else')
    findUnique.mockResolvedValue(row())
    const res = await share('POST')
    expect(res.status).toBe(404)
    expect(update).not.toHaveBeenCalled()
  })

  it('will not share a scan that has not finished', async () => {
    signedInAs('owner')
    findUnique.mockResolvedValue(row({ status: 'running' }))
    const res = await share('POST')
    expect(res.status).toBe(409)
    expect(update).not.toHaveBeenCalled()
  })

  it('creates a long unguessable token and returns the public path', async () => {
    signedInAs('owner')
    findUnique.mockResolvedValue(row())
    const res = await share('POST')
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.shareToken).toMatch(/^[A-Za-z0-9_-]{32,}$/)
    expect(body.path).toBe(`/r/${body.shareToken}`)
    expect(update).toHaveBeenCalledWith({
      where: { id: 'rep-1' },
      data: { shareToken: body.shareToken },
    })
  })

  it('keeps the existing link when sharing is already on', async () => {
    signedInAs('owner')
    findUnique.mockResolvedValue(row({ shareToken: TOKEN }))
    const res = await share('POST')
    expect((await res.json()).shareToken).toBe(TOKEN)
    expect(update).not.toHaveBeenCalled()
  })

  it('turning the link off clears the token', async () => {
    signedInAs('owner')
    findUnique.mockResolvedValue(row({ shareToken: TOKEN }))
    const res = await share('DELETE')
    expect(res.status).toBe(200)
    expect(update).toHaveBeenCalledWith({
      where: { id: 'rep-1' },
      data: { shareToken: null },
    })
  })
})

describe('page detail API', () => {
  async function page(query: string) {
    const { GET } = await import('@/app/api/report/[id]/page/route')
    return GET(
      new Request(`http://localhost/api/report/rep-1/page${query}`),
      params
    )
  }
  const url = `?url=${encodeURIComponent('https://example.com/')}`

  it('needs a page URL', async () => {
    signedInAs('owner')
    expect((await page('')).status).toBe(400)
  })

  it('refuses an anonymous request without a share token', async () => {
    signedInAs(null)
    const res = await page(url)
    expect(res.status).toBe(401)
    expect(loadPageDetail).not.toHaveBeenCalled()
  })

  it("hides another account's report", async () => {
    signedInAs('someone-else')
    findUnique.mockResolvedValue(row())
    const res = await page(url)
    expect(res.status).toBe(404)
    expect(loadPageDetail).not.toHaveBeenCalled()
  })

  it('serves the owner', async () => {
    signedInAs('owner')
    findUnique.mockResolvedValue(row())
    loadPageDetail.mockResolvedValue({
      page: { url: 'https://example.com/' },
      inlinks: [],
      inlinkCount: 0,
    })
    const res = await page(url)
    expect(res.status).toBe(200)
    expect((await res.json()).page.url).toBe('https://example.com/')
  })

  it('serves an anonymous visitor holding the right share token', async () => {
    signedInAs(null)
    findUnique.mockResolvedValue(row({ shareToken: TOKEN }))
    loadPageDetail.mockResolvedValue({
      page: { url: 'https://example.com/' },
      inlinks: [],
      inlinkCount: 0,
    })
    const res = await page(`${url}&share=${TOKEN}`)
    expect(res.status).toBe(200)
  })

  it('rejects a wrong share token, and any token once sharing is off', async () => {
    signedInAs(null)
    findUnique.mockResolvedValue(row({ shareToken: TOKEN }))
    expect((await page(`${url}&share=${'b'.repeat(32)}`)).status).toBe(404)

    findUnique.mockResolvedValue(row({ shareToken: null }))
    expect((await page(`${url}&share=${TOKEN}`)).status).toBe(404)
    expect(loadPageDetail).not.toHaveBeenCalled()
  })

  it('a share token never opens a scan that is still running', async () => {
    signedInAs(null)
    findUnique.mockResolvedValue(row({ shareToken: TOKEN, status: 'running' }))
    expect((await page(`${url}&share=${TOKEN}`)).status).toBe(404)
  })

  it('says so when the page is not stored for this report', async () => {
    signedInAs('owner')
    findUnique.mockResolvedValue(row())
    loadPageDetail.mockResolvedValue(null)
    expect((await page(url)).status).toBe(404)
  })
})

describe('export API', () => {
  async function exportAs(query: string) {
    const { GET } = await import('@/app/api/report/[id]/export/route')
    return GET(
      new Request(`http://localhost/api/report/rep-1/export${query}`),
      params
    )
  }

  it('rejects an unknown export type', async () => {
    signedInAs('owner')
    expect((await exportAs('?type=xlsx')).status).toBe(400)
  })

  it('refuses anonymous requests and other accounts', async () => {
    signedInAs(null)
    expect((await exportAs('?type=pages')).status).toBe(401)

    signedInAs('someone-else')
    findUnique.mockResolvedValue(row())
    expect((await exportAs('?type=pages')).status).toBe(404)
  })

  it('downloads the pages CSV for the owner', async () => {
    signedInAs('owner')
    findUnique.mockResolvedValue(row())
    const res = await exportAs('?type=pages')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/csv')
    expect(res.headers.get('content-disposition')).toMatch(
      /attachment; filename=".*pages.*\.csv"/
    )
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(await res.text()).toContain('https://example.com/')
  })

  it('neutralises spreadsheet formulas in the issues CSV', async () => {
    signedInAs('owner')
    findUnique.mockResolvedValue(row())
    const csv = await (await exportAs('?type=issues')).text()
    expect(csv).toContain('HYPERLINK')
    // The cell must not begin with "=", or a spreadsheet would run it.
    expect(csv).not.toMatch(/(^|,|")=HYPERLINK/m)
  })

  it('exports JSON to a share-link visitor, without the internal status field leaking a session', async () => {
    signedInAs(null)
    findUnique.mockResolvedValue(row({ shareToken: TOKEN }))
    const res = await exportAs(`?type=json&share=${TOKEN}`)
    expect(res.status).toBe(200)
    const body = JSON.parse(await res.text())
    expect(body.summary.score).toBe(88)
    expect(body.crawl).toBeUndefined()
    expect(body.resumeToken).toBeUndefined()
  })
})

describe('delete report API', () => {
  async function remove() {
    const { DELETE } = await import('@/app/api/report/[id]/route')
    return DELETE(
      new Request('http://localhost/api/report/rep-1', { method: 'DELETE' }),
      params
    )
  }

  it('refuses a visitor who is not signed in', async () => {
    signedInAs(null)
    expect((await remove()).status).toBe(401)
    expect(deleteMany).not.toHaveBeenCalled()
  })

  it('only ever deletes within the signed-in account', async () => {
    signedInAs('someone-else')
    deleteMany.mockResolvedValue({ count: 0 })
    const res = await remove()
    expect(res.status).toBe(404)
    expect(deleteMany).toHaveBeenCalledWith({
      where: { id: 'rep-1', userId: 'someone-else' },
    })
  })

  it('deletes the owner’s report', async () => {
    signedInAs('owner')
    deleteMany.mockResolvedValue({ count: 1 })
    const res = await remove()
    expect(res.status).toBe(200)
    expect((await res.json()).deleted).toBe(true)
  })
})
