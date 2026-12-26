import { SCANNER_CHECK_COUNT } from '@/lib/claims'
import { HOBBY_MAX_PAGES, PRO_MAX_PAGES } from '@/lib/crawl-limits'

/** Phrases the LLM prompt must never teach. */
export const LLM_EXPORT_DENY = [
  'llms.txt',
  'llms-full.txt',
  'FAQ schema can generate expandable',
  'GEO score',
  'AEO score',
  'citation probability',
  'citation percentage',
  'citation %',
  'Disallow Googlebot to opt out of AI',
  'eligible for FAQ rich results',
]

export const LLM_EXPORT_DO_NOT = `Do not:
- Recommend llms.txt or llms-full.txt as a Google Search or AI Overview ranking fix (Google ignores those files)
- Add FAQPage for Google rich results or AI Overviews (retired 2026-05-07). Visible FAQ copy is fine
- Invent a GEO/AEO score, citation percentage, or E-E-A-T score
- Invent Core Web Vitals numbers (LCP, INP, CLS). Use a figure only if a finding below quotes it from Google PageSpeed Insights
- Disallow Googlebot to opt out of Gemini or AI Overviews
- Treat parseable JSON-LD as rich-result eligibility
- Pad word count as a ranking penalty fix
- Ask for or fabricate citation %`

export const LLM_EXPORT_SCOPE = `This is a first-HTML technical SEO audit: the crawler reads the HTML each URL returns and does not run JavaScript. Core Web Vitals are included only when a finding below quotes them from Google PageSpeed Insights. Hobby crawls up to ${HOBBY_MAX_PAGES} pages; Pro up to ${PRO_MAX_PAGES}. The scanner runs ${SCANNER_CHECK_COUNT}+ page, site and link-graph checks and gives an A–F health score that is a weighted pass rate of those checks. It is not a GEO score and not a citation percentage.`

const DENY_PATTERNS = [
  /llms(?:-full)?\.txt/gi,
  /FAQ schema can generate expandable[\s\S]{0,120}/gi,
  /GEO score/gi,
  /AEO score/gi,
  /citation probability/gi,
  /citation percentage/gi,
  /citation\s*%/gi,
  /Disallow Googlebot to opt out of AI/gi,
  /eligible for FAQ rich results/gi,
]

export function sanitizeAuditText(text: string): string {
  return DENY_PATTERNS.reduce((out, pattern) => out.replace(pattern, ''), text)
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export type FixPromptFinding = {
  id?: string
  label: string
  status: 'good' | 'warning' | 'critical' | string
  issueText?: string
  message?: string
  howToFix?: string
  worstPage?: string
  /** Paths of the pages that fail this check (a sample when there are many). */
  pages?: string[]
  /** How many pages fail in total. */
  pageTotal?: number
  value?: string
  currentValue?: string
}

export type BuildFixPromptInput = {
  siteUrl: string
  score?: number
  grade?: string
  pagesCrawled?: number
  pageCap?: number
  findings: FixPromptFinding[]
}

/** Drop our own marketing host if a caller passes it as the audited site. */
export function publicAuditSiteUrl(raw: string): string {
  try {
    const u = new URL(raw)
    if (/(^|\.)seoboost\.app$/i.test(u.hostname)) return 'https://example.com'
    return `${u.origin}${u.pathname === '/' ? '' : u.pathname}`
  } catch {
    return 'https://example.com'
  }
}

export function findingsFromAggregated(
  rows: Array<{
    id?: string
    label: string
    status: 'good' | 'warning' | 'critical' | string
    issueText?: string
    howToFix?: string
    worstPage?: string
    currentValue?: string
    issueCount?: number
    pageBreakdown?: Array<{ path: string }>
  }>
): FixPromptFinding[] {
  return rows
    .filter((row) => row.status !== 'good')
    .map((row) => ({
      id: row.id,
      label: row.label,
      status: row.status,
      issueText: row.issueText,
      howToFix: row.howToFix,
      worstPage: row.worstPage,
      pages: row.pageBreakdown?.slice(0, PROMPT_PAGE_SAMPLE).map((page) => page.path),
      pageTotal: row.issueCount,
      currentValue: row.currentValue,
    }))
}

/** Affected pages listed per finding in the prompt. */
const PROMPT_PAGE_SAMPLE = 12

function formatFinding(finding: FixPromptFinding): string {
  const issue = sanitizeAuditText(finding.issueText || finding.message || '')
  const fix = finding.howToFix ? sanitizeAuditText(finding.howToFix) : ''
  const value = finding.value || finding.currentValue
  const lines = [
    `- **${finding.label}** (${finding.status}): ${issue || 'See documented fix.'}`,
  ]
  if (value) lines.push(`  Evidence: ${sanitizeAuditText(value)}`)
  const pages = finding.pages ?? []
  if (pages.length > 1) {
    const total = Math.max(finding.pageTotal ?? 0, pages.length)
    const more = total - pages.length
    lines.push(`  Pages (${total}): ${pages.join(', ')}${more > 0 ? ` (+${more} more)` : ''}`)
  } else if (finding.worstPage || pages[0]) {
    lines.push(`  Page: ${finding.worstPage || pages[0]}`)
  }
  if (fix) lines.push(`  Documented fix: ${fix}`)
  return lines.join('\n')
}

/**
 * Pasteable editor prompt from failing findings.
 * Report UI can import this; it must not ask the model to invent CWV or citation %.
 */
export function buildEditorFixPrompt(input: BuildFixPromptInput): string {
  const siteUrl = publicAuditSiteUrl(input.siteUrl)
  const failed = input.findings.filter((f) => f.status !== 'good')
  const cap =
    input.pageCap ??
    `${HOBBY_MAX_PAGES} Hobby / ${PRO_MAX_PAGES} Pro`
  const crawled =
    typeof input.pagesCrawled === 'number' ? String(input.pagesCrawled) : 'not recorded'
  const scoreBit =
    typeof input.score === 'number'
      ? `Health score ${input.score}/100${input.grade ? ` (${input.grade})` : ''} is a weighted pass rate of the audit's checks, not a GEO score.`
      : 'No health score was exported. Do not invent one.'

  if (failed.length === 0) {
    return [
      `You are the site owner's editor for ${siteUrl}.`,
      '',
      LLM_EXPORT_SCOPE,
      scoreBit,
      `Pages fetched: ${crawled} (cap ${cap}).`,
      '',
      'No failed or warning HTML checks were exported. Say that and stop.',
      'Do not invent issues, Core Web Vitals numbers, a GEO score, or a citation %.',
      '',
      LLM_EXPORT_DO_NOT,
    ].join('\n')
  }

  return [
    `You are the site owner's editor (markup, templates, robots.txt, meta tags) for ${siteUrl}.`,
    'Fix only the listed findings. Do not invent measurements.',
    '',
    LLM_EXPORT_SCOPE,
    scoreBit,
    `Pages fetched: ${crawled} (cap ${cap}).`,
    '',
    'Failed / warning findings:',
    failed.map(formatFinding).join('\n'),
    '',
    'For each finding:',
    '1. Restate the evidence in one line. Do not invent new measurements.',
    "2. Give the exact first-HTML, robots, or meta change. Use the site's existing stack if obvious; do not assume Next.js.",
    '3. Skip anything that needs field Core Web Vitals, a citation %, or ChatGPT scraping.',
    '',
    LLM_EXPORT_DO_NOT,
  ].join('\n')
}
