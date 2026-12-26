import { describe, expect, it } from 'vitest'
import type {
  CheckCategory,
  CheckStatus,
  IssueTier,
  ScoreCap,
} from '@/lib/report-types'
import {
  applyScoreCaps,
  CATEGORY_ORDER,
  checkWeight,
  creditFor,
  gradeFromScore,
  issueTier,
  pageScore,
  scoreSite,
  tierOf,
  type ScoredCheck,
} from '@/lib/scoring'

function scored(
  id: string,
  category: CheckCategory,
  status: CheckStatus,
  passRate: number
): ScoredCheck {
  return { id, category, status, passRate }
}

describe('creditFor', () => {
  it('gives full, half and no credit for good, warning and critical', () => {
    expect(creditFor('good')).toBe(1)
    expect(creditFor('warning')).toBe(0.5)
    expect(creditFor('critical')).toBe(0)
  })
})

describe('checkWeight', () => {
  it('uses the listed weight, including an explicit zero', () => {
    expect(checkWeight('title')).toBe(10)
    expect(checkWeight('description')).toBe(4)
    expect(checkWeight('llms-txt')).toBe(0)
  })

  it('falls back to 2 for a check it does not know', () => {
    expect(checkWeight('some-new-check')).toBe(2)
  })
})

describe('issueTier', () => {
  it.each<[CheckStatus, number, IssueTier]>([
    ['critical', 10, 'error'],
    ['critical', 5, 'error'],
    ['critical', 4.9, 'warning'],
    ['critical', 4, 'warning'],
    ['critical', 0, 'warning'],
    ['warning', 10, 'warning'],
    ['warning', 3, 'warning'],
    ['warning', 2.9, 'notice'],
    ['warning', 2, 'notice'],
    ['warning', 0, 'notice'],
    ['good', 10, 'pass'],
    ['good', 0, 'pass'],
  ])('%s at weight %d is a %s', (status, weight, tier) => {
    expect(issueTier(status, weight)).toBe(tier)
  })
})

describe('tierOf', () => {
  it('looks the weight up from the check id', () => {
    expect(tierOf({ id: 'title', status: 'critical' })).toBe('error') // weight 10
    expect(tierOf({ id: 'redirect-chain', status: 'critical' })).toBe('error') // weight 5
    expect(tierOf({ id: 'description', status: 'critical' })).toBe('warning') // weight 4
    expect(tierOf({ id: 'description', status: 'warning' })).toBe('warning')
    expect(tierOf({ id: 'title-length', status: 'warning' })).toBe('notice') // weight 2
    expect(tierOf({ id: 'some-new-check', status: 'critical' })).toBe('warning') // default 2
    expect(tierOf({ id: 'title', status: 'good' })).toBe('pass')
  })
})

describe('gradeFromScore', () => {
  it.each([
    [100, 'A'],
    [90, 'A'],
    [89.9, 'B'],
    [89, 'B'],
    [80, 'B'],
    [79, 'C'],
    [70, 'C'],
    [69, 'D'],
    [60, 'D'],
    [59, 'F'],
    [0, 'F'],
  ])('score %d is grade %s', (score, grade) => {
    expect(gradeFromScore(score)).toBe(grade)
  })
})

describe('pageScore', () => {
  it('is the weighted mean of each check credit, rounded', () => {
    // title 10 × 1 + description 4 × 0 = 10 of 14
    expect(
      pageScore([
        { id: 'title', status: 'good' },
        { id: 'description', status: 'critical' },
      ])
    ).toBe(71)
    // title 10 × 0.5 + h1 6 × 1 = 11 of 16
    expect(
      pageScore([
        { id: 'title', status: 'warning' },
        { id: 'h1', status: 'good' },
      ])
    ).toBe(69)
  })

  it('leaves zero-weight checks out of the score', () => {
    expect(
      pageScore([
        { id: 'title', status: 'good' },
        { id: 'llms-txt', status: 'critical' },
        { id: 'faq-schema', status: 'critical' },
      ])
    ).toBe(100)
    expect(pageScore([{ id: 'llms-txt', status: 'critical' }])).toBe(100)
  })

  it('counts an unknown check at the default weight', () => {
    // title 10 × 0 + unknown 2 × 1 = 2 of 12
    expect(
      pageScore([
        { id: 'title', status: 'critical' },
        { id: 'some-new-check', status: 'good' },
      ])
    ).toBe(17)
  })
})

describe('scoreSite', () => {
  it('scores a page-level check by the share of pages passing it', () => {
    const { score, categories } = scoreSite([
      scored('title', 'meta', 'critical', 0.8), // weight 10
      scored('sitemap', 'domain', 'critical', 0), // weight 4
    ])
    // (10 × 0.8 + 4 × 0) / 14
    expect(score).toBe(57)
    expect(categories.find((c) => c.category === 'meta')?.score).toBe(80)
    expect(categories.find((c) => c.category === 'domain')?.score).toBe(0)
  })

  it('weights checks inside a category', () => {
    const { score, categories } = scoreSite([
      scored('title', 'meta', 'good', 1), // 10
      scored('description', 'meta', 'warning', 0.5), // 4
      scored('canonical', 'meta', 'critical', 0), // 6
    ])
    // (10 + 2 + 0) / 20
    expect(categories.find((c) => c.category === 'meta')?.score).toBe(60)
    expect(score).toBe(60)
  })

  it('reports every category in display order, with null for the empty ones', () => {
    const { categories } = scoreSite([scored('title', 'meta', 'good', 1)])
    expect(categories.map((c) => c.category)).toEqual(CATEGORY_ORDER)
    expect(categories).toHaveLength(12)
    expect(categories.find((c) => c.category === 'links')).toEqual({
      category: 'links',
      score: null,
      errors: 0,
      warnings: 0,
      notices: 0,
      passed: 0,
    })
  })

  it('counts findings per category by tier', () => {
    const { categories } = scoreSite([
      scored('title', 'meta', 'critical', 0.5), // weight 10 → error
      scored('canonical', 'meta', 'critical', 0.9), // weight 6 → error
      scored('description', 'meta', 'critical', 0.7), // weight 4 → warning
      scored('hreflang', 'meta', 'warning', 0.5), // weight 3 → warning
      scored('title-length', 'meta', 'warning', 0.6), // weight 2 → notice
      scored('url-structure', 'meta', 'good', 1), // pass
    ])
    expect(categories.find((c) => c.category === 'meta')).toMatchObject({
      errors: 2,
      warnings: 2,
      notices: 1,
      passed: 1,
    })
  })

  it('lists but does not score a category holding only zero-weight checks', () => {
    const { score, categories } = scoreSite([
      scored('title', 'meta', 'good', 1),
      scored('llms-txt', 'ai-search', 'warning', 0),
    ])
    expect(score).toBe(100)
    expect(categories.find((c) => c.category === 'ai-search')).toEqual({
      category: 'ai-search',
      score: null,
      errors: 0,
      warnings: 0,
      notices: 1,
      passed: 0,
    })
  })

  it('scores 0 overall when there is nothing to score', () => {
    const { score, categories } = scoreSite([])
    expect(score).toBe(0)
    expect(categories.every((c) => c.score === null)).toBe(true)
  })

  it('is 100 when every page passes every check', () => {
    expect(
      scoreSite([
        scored('title', 'meta', 'good', 1),
        scored('broken-internal-links', 'links', 'good', 1),
        scored('ssl', 'security', 'good', 1),
      ]).score
    ).toBe(100)
  })
})

describe('applyScoreCaps', () => {
  const noindex: ScoreCap = { cap: 40, reason: 'The homepage is noindex.' }
  const blocked: ScoreCap = {
    cap: 20,
    reason: 'robots.txt blocks the whole site.',
  }

  it('returns the score untouched when there are no caps', () => {
    expect(applyScoreCaps(87, [])).toEqual({ score: 87 })
  })

  it('ignores a cap the score is already at or below', () => {
    expect(applyScoreCaps(35, [noindex])).toEqual({ score: 35 })
    expect(applyScoreCaps(40, [noindex])).toEqual({ score: 40 })
  })

  it('lowers the score to a cap beneath it and says which cap', () => {
    expect(applyScoreCaps(41, [noindex])).toEqual({ score: 40, cap: noindex })
    expect(applyScoreCaps(92, [noindex])).toEqual({ score: 40, cap: noindex })
  })

  it('applies the lowest of several caps, in any order', () => {
    expect(applyScoreCaps(92, [noindex, blocked])).toEqual({
      score: 20,
      cap: blocked,
    })
    expect(applyScoreCaps(92, [blocked, noindex])).toEqual({
      score: 20,
      cap: blocked,
    })
  })

  it('skips caps above the score when picking', () => {
    expect(applyScoreCaps(30, [noindex, blocked])).toEqual({
      score: 20,
      cap: blocked,
    })
  })
})
