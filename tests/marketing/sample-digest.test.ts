import { describe, expect, it } from 'vitest'
import sample from '@/data/sample-report/report.json'
import { sampleDigest, shortPath } from '@/lib/sample-digest'

describe('sample digest for marketing pages', () => {
  const digest = sampleDigest()
  const summary = sample.report.summary

  it('reports the same headline numbers as the sample report', () => {
    expect(digest.score).toBe(summary.score)
    expect(digest.grade).toBe(summary.grade)
    expect(digest.counts.error).toBe(summary.criticalIssues)
    expect(digest.counts.warning).toBe(summary.warningIssues)
    expect(digest.counts.notice).toBe(summary.noticeIssues)
    expect(digest.counts.pass).toBe(summary.passedChecks)
    expect(digest.checksRun).toBe(summary.totalChecks)
    expect(digest.pagesScanned).toBe(sample.report.pageAnalysis.length)
  })

  it('lists only errors and warnings as priorities, errors first', () => {
    expect(digest.priorities.length).toBe(
      summary.criticalIssues + summary.warningIssues
    )
    const tiers = digest.priorities.map((check) => check.tier)
    expect(new Set(tiers)).toEqual(new Set(['error', 'warning']))
    expect(tiers.lastIndexOf('error')).toBeLessThan(tiers.indexOf('warning'))
  })

  it('puts every check in exactly one area and drops empty areas', () => {
    const ids = digest.areas.flatMap((area) =>
      area.checks.map((check) => check.id)
    )
    expect(ids.length).toBe(digest.checksRun)
    expect(new Set(ids).size).toBe(ids.length)
    for (const area of digest.areas) {
      expect(area.checks.length, area.label).toBeGreaterThan(0)
      expect(area.passed).toBe(
        area.checks.filter((check) => check.tier === 'pass').length
      )
    }
  })

  it('sends the explorer only what it shows', () => {
    for (const check of digest.areas.flatMap((area) => area.checks)) {
      expect(check.snippet, check.id).toBeUndefined()
      if (check.tier === 'pass') {
        expect(check.why, check.id).toBeUndefined()
        expect(check.fix, check.id).toBeUndefined()
      } else {
        expect(check.fix ?? check.why, check.id).toBeTruthy()
      }
    }
  })

  // The landing page may only mention Core Web Vitals when a PageSpeed key is
  // configured; nothing drawn from the sample may say it unconditionally.
  it('carries no Core Web Vitals claim onto the landing page', () => {
    const shown = JSON.stringify([digest.areas, digest.priorities])
    expect(shown).not.toMatch(/core web vitals/i)
  })

  it('has real pages and link totals to show', () => {
    expect(digest.pages.length).toBe(digest.pagesScanned)
    expect(digest.pages.every((page) => page.url.startsWith('http'))).toBe(true)
    expect(digest.links.internal).toBe(sample.report.links.internalLinks)
    expect(digest.links.topLinked.length).toBeGreaterThan(0)
  })

  it('carries what the hero and feature grid draw', () => {
    expect(digest.verdict.headline.length).toBeGreaterThan(0)
    expect(digest.coverage.crawled).toBe(sample.report.coverage.crawled)
    expect(digest.coverage.discovered).toBe(sample.report.coverage.discovered)
    expect(digest.coverage.crawled).toBeLessThanOrEqual(
      digest.coverage.discovered
    )
    const atDepth = digest.links.depthHistogram.reduce((sum, n) => sum + n, 0)
    expect(atDepth).toBe(digest.pagesScanned)
  })
})

describe('shortPath', () => {
  it('leaves short paths alone', () => {
    expect(shortPath('/')).toBe('/')
    expect(shortPath('/index.html')).toBe('/index.html')
  })

  it('keeps the distinguishing end of a long path', () => {
    expect(shortPath('/catalogue/category/books/religion_12/index.html')).toBe(
      '…/religion_12/index.html'
    )
    expect(shortPath('/catalogue/category/books/travel_2/index.html')).not.toBe(
      shortPath('/catalogue/category/books/mystery_3/index.html')
    )
  })
})
