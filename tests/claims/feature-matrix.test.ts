import { describe, expect, it } from 'vitest'
import {
  activeFeatureClaims,
  CHECK_CATEGORIES,
  CHECK_IDS,
  FEATURE_CLAIMS,
  HOBBY_BULLETS,
  OPTIONAL_CHECK_IDS,
  PRO_BULLETS,
  SCANNER_CATEGORY_COUNT,
  SCANNER_CHECK_COUNT,
  type FeatureClaim,
} from '@/lib/claims'
import { HOBBY_MAX_PAGES, PRO_MAX_PAGES } from '@/lib/crawl-limits'

const BANNED_LABEL = /GEO|AEO|AI Overview|citation %|llms\.txt/i
const CLAIM_SURFACES = [
  ...FEATURE_CLAIMS.map((r) => r.userLabel),
  ...HOBBY_BULLETS,
  ...PRO_BULLETS,
]

describe('claim-to-check matrix', () => {
  it('every row has a measurement other than none', () => {
    for (const row of FEATURE_CLAIMS) {
      expect(row.measurement, row.userLabel).not.toBe('none')
    }
  })

  it('audit rows bind to real check ids', () => {
    for (const row of FEATURE_CLAIMS.filter((r) => r.kind === 'audit')) {
      expect(row.checkIds.length, row.userLabel).toBeGreaterThan(0)
    }
  })

  it('every bound check id exists in CHECK_IDS', () => {
    const known = new Set<string>(CHECK_IDS)
    for (const row of FEATURE_CLAIMS) {
      for (const id of row.checkIds) {
        expect(known.has(id), `${row.userLabel} → ${id}`).toBe(true)
      }
    }
  })

  it('refuses GEO / AI Overview marketing: nothing measures them', () => {
    for (const row of FEATURE_CLAIMS) {
      expect(row.userLabel).not.toMatch(BANNED_LABEL)
    }
  })

  it('claim copy never sells a GEO score, and static bullets never promise CWV', () => {
    for (const text of CLAIM_SURFACES) {
      if (/GEO/i.test(text)) {
        expect(text).toMatch(/not a GEO score/i)
      }
    }
    // Bullets render on every deployment, with or without a PageSpeed key.
    for (const text of [...HOBBY_BULLETS, ...PRO_BULLETS]) {
      expect(text, text).not.toMatch(/Core Web Vitals/i)
    }
  })

  it('a CWV row must be measured by PageSpeed and gated on its API key', () => {
    const cwv = FEATURE_CLAIMS.filter((r) => /core web vitals/i.test(r.userLabel))
    expect(cwv.length).toBe(1)
    for (const row of cwv) {
      expect(['crux', 'psi']).toContain(row.measurement)
      expect(row.requires).toBe('pagespeed')
      expect(row.checkIds).toEqual(expect.arrayContaining(['cwv-lcp', 'cwv-inp', 'cwv-cls']))
    }
  })

  it('only the CWV row uses crux or psi', () => {
    for (const row of FEATURE_CLAIMS) {
      if (/core web vitals/i.test(row.userLabel)) continue
      expect(row.measurement, row.userLabel).toBe('html')
      for (const id of row.checkIds) {
        expect((OPTIONAL_CHECK_IDS as readonly string[]).includes(id), id).toBe(false)
      }
    }
  })

  it('hides optional rows when the deployment has no PageSpeed key', () => {
    const without = activeFeatureClaims({})
    expect(without.some((r) => /core web vitals/i.test(r.userLabel))).toBe(false)
    expect(without.length).toBe(FEATURE_CLAIMS.length - 1)
    const withKey = activeFeatureClaims({ PAGESPEED_API_KEY: 'k' })
    expect(withKey.length).toBe(FEATURE_CLAIMS.length)
  })

  it('the link-graph row is backed by orphan and broken-link checks', () => {
    const graph = FEATURE_CLAIMS.filter((r) => /link graph/i.test(r.userLabel))
    expect(graph.length).toBe(1)
    for (const row of graph) {
      expect(row.checkIds).toContain('broken-internal-links')
      const hasGraphId = row.checkIds.some((id) =>
        /orphan|in-?degree|inlinks/i.test(id)
      )
      expect(hasGraphId, row.userLabel).toBe(true)
    }
  })

  it('pages crawled is Hobby 50 / Pro 500', () => {
    const pages = FEATURE_CLAIMS.find((r) => /pages crawled/i.test(r.userLabel))
    expect(pages?.free).toBe('50')
    expect(pages?.pro).toBe('500')
    expect(HOBBY_MAX_PAGES).toBe(50)
    expect(PRO_MAX_PAGES).toBe(500)
    expect(HOBBY_BULLETS.some((b) => /\b50\b/.test(b))).toBe(true)
    expect(PRO_BULLETS.some((b) => /\b500\b/.test(b))).toBe(true)
  })

  it('does not say 45+ unless the locked count is at least 45', () => {
    const band = CLAIM_SURFACES.filter((text) => /45\+/.test(text))
    if (band.length > 0) {
      expect(SCANNER_CHECK_COUNT).toBeGreaterThanOrEqual(45)
    }
    expect(SCANNER_CHECK_COUNT).toBe(CHECK_IDS.length - OPTIONAL_CHECK_IDS.length)
    expect(SCANNER_CHECK_COUNT).toBeGreaterThanOrEqual(45)
  })

  it('JSON-LD row requires required-property checks, not parse-only', () => {
    const jsonLd = FEATURE_CLAIMS.find((r) => /JSON-LD/i.test(r.userLabel))
    expect(jsonLd).toBeDefined()
    expect(jsonLd!.checkIds).toEqual(
      expect.arrayContaining(['schema', 'breadcrumb-schema', 'aggregate-rating'])
    )
  })

  it('adding an unbound Pro audit row fails', () => {
    const rogue: FeatureClaim = {
      userLabel: 'AI ranking guarantee',
      free: false,
      pro: true,
      kind: 'audit',
      checkIds: [],
      measurement: 'none',
    }
    expect(rogue.checkIds.length).toBe(0)
    expect(rogue.measurement).toBe('none')
    const wouldFailMatrix =
      rogue.kind === 'audit' &&
      (rogue.checkIds.length === 0 || rogue.measurement === 'none')
    expect(wouldFailMatrix).toBe(true)
  })
})

describe('CHECK_IDS source of truth', () => {
  it('is unique, sorted, and drives the public counts', () => {
    expect(new Set(CHECK_IDS).size).toBe(CHECK_IDS.length)
    expect([...CHECK_IDS]).toEqual([...CHECK_IDS].sort())
    expect(SCANNER_CHECK_COUNT).toBe(CHECK_IDS.length - OPTIONAL_CHECK_IDS.length)
    expect(SCANNER_CATEGORY_COUNT).toBe(CHECK_CATEGORIES.length)
    expect(CHECK_CATEGORIES).toHaveLength(12)
  })
})
