import sample from '@/data/sample-report/report.json'
import { hydrateReport } from '@/lib/report-store'
import type {
  AggregatedCheck,
  CheckCategory,
  Grade,
  IssueTier,
  PageAnalysis,
  SEOReport,
} from '@/lib/report-types'
import {
  CATEGORY_LABELS,
  affectedLabel,
  formatDate,
  hostOf,
  reportVerdict,
  tierOfCheck,
} from '@/lib/report-view'

/**
 * Plain, serialisable slices of the bundled sample report for marketing
 * pages. Everything here is read from the real scan in data/sample-report;
 * nothing is invented, so the landing page can never drift from the product.
 */

export interface DigestCheck {
  id: string
  label: string
  tier: IssueTier
  /** One line: what was found, or how many pages it touches. */
  finding: string
  affected: string
  why?: string
  fix?: string
  snippet?: string
  impact?: string
  effort?: string
}

export interface DigestArea {
  key: CheckCategory
  label: string
  score: number | null
  passed: number
  checks: DigestCheck[]
}

export interface DigestPage {
  url: string
  path: string
  status: number
  inlinks: number
  depth: number | null
  errors: number
  warnings: number
  notices: number
  title: string
  h1: string
  description: string
}

function toDigestCheck(check: AggregatedCheck): DigestCheck {
  const tier = tierOfCheck(check)
  return {
    id: check.id,
    label: check.label,
    tier,
    finding: tier === 'pass' ? check.currentValue : check.issueText,
    affected: affectedLabel(check),
    why: check.whyItMatters,
    fix: check.howToFix,
    snippet: check.snippet,
    impact: check.impact,
    effort: check.effort,
  }
}

/**
 * The explorer is a client component, so its checks travel in the page
 * payload: keep only what it shows (no snippets, no detail on passes).
 */
function toAreaCheck(check: AggregatedCheck): DigestCheck {
  const full = toDigestCheck(check)
  const base = {
    id: full.id,
    label: full.label,
    tier: full.tier,
    finding: full.finding,
    affected: full.affected,
  }
  return full.tier === 'pass' ? base : { ...base, why: full.why, fix: full.fix }
}

function toDigestPage(page: PageAnalysis): DigestPage {
  const facts = page.facts
  return {
    url: page.url,
    path: page.path,
    status: facts?.status ?? 0,
    inlinks: facts?.inlinks ?? 0,
    depth: facts?.depth ?? null,
    errors: page.errors ?? 0,
    warnings: page.warnings ?? 0,
    notices: page.notices ?? 0,
    title: (facts?.title ?? '').replace(/\s+/g, ' ').trim(),
    h1: facts?.h1 ?? '',
    description: facts?.description ?? '',
  }
}

/**
 * A long path cut to its distinguishing end, so rows that share a prefix do
 * not all read the same once truncated.
 */
export function shortPath(path: string, max = 30): string {
  if (path.length <= max) return path
  const tail = path.split('/').filter(Boolean).slice(-2).join('/')
  return `…/${tail}`
}

const TIER_RANK: Record<IssueTier, number> = {
  error: 0,
  warning: 1,
  notice: 2,
  pass: 3,
}

export function sampleDigest() {
  const report = hydrateReport(sample.report as unknown as SEOReport)
  const checks = report.aggregatedChecks.map(toDigestCheck)

  const counts: Record<IssueTier, number> = {
    error: 0,
    warning: 0,
    notice: 0,
    pass: 0,
  }
  for (const check of checks) counts[check.tier]++

  const scores = new Map(
    (report.categoryScores ?? []).map((entry) => [entry.category, entry.score])
  )
  const areas: DigestArea[] = (Object.keys(CATEGORY_LABELS) as CheckCategory[])
    .map((key) => {
      const own = report.aggregatedChecks
        .filter((check) => check.category === key)
        .map(toAreaCheck)
        .sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier])
      return {
        key,
        label: CATEGORY_LABELS[key],
        score: scores.get(key) ?? null,
        passed: own.filter((check) => check.tier === 'pass').length,
        checks: own,
      }
    })
    .filter((area) => area.checks.length > 0)

  const links = report.links
  return {
    host: hostOf(sample.domainUrl),
    scannedOn: formatDate(sample.scannedAt),
    pagesScanned: report.pagesScanned,
    score: report.summary.score,
    grade: report.summary.grade as Grade,
    counts,
    checksRun: checks.length,
    /** The plain-language summary the report itself opens with. */
    verdict: reportVerdict(report),
    indexable: report.indexability?.indexable ?? 0,
    /** Errors and warnings in the report's own priority order. */
    priorities: checks.filter(
      (check) => check.tier === 'error' || check.tier === 'warning'
    ),
    areas,
    pages: report.pageAnalysis.map(toDigestPage),
    links: {
      internal: links?.internalLinks ?? 0,
      broken: links?.brokenTotal ?? 0,
      redirected: links?.redirectedTotal ?? 0,
      orphans: links?.orphansTotal ?? 0,
      maxDepth: links?.maxDepth ?? 0,
      /** Pages at each click depth; index 0 is the start page. */
      depthHistogram: links?.depthHistogram ?? [],
      topLinked: (links?.topLinked ?? []).slice(0, 4),
    },
    coverage: {
      crawled: report.coverage?.crawled ?? report.pagesScanned,
      discovered: report.coverage?.discovered ?? report.pagesScanned,
      hitLimit: report.coverage?.stopReason === 'cap',
    },
  }
}

export type SampleDigest = ReturnType<typeof sampleDigest>
