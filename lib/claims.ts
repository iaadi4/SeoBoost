export type Measurement = 'html' | 'crux' | 'psi' | 'none'

export type FeatureKind = 'audit' | 'product'

/**
 * Unique check IDs the scanner can emit (page + domain).
 * Other lanes should import this list instead of inventing counts.
 */
export const CHECK_IDS = [
  'aggregate-rating',
  'ai-bots-robots',
  'ai-extractable-text',
  'ai-snippet-eligible',
  'anchor-text',
  'aria',
  'breadcrumb-schema',
  'broken-external-links',
  'broken-internal-links',
  'caching',
  'canonical',
  'canonical-conflicts',
  'canonical-gaps',
  'canonical-target',
  'charset',
  'click-depth',
  'compression',
  'cwv-cls',
  'cwv-field-data',
  'cwv-inp',
  'cwv-lcp',
  'description',
  'description-length',
  'doctype',
  'duplicate-content',
  'duplicate-descriptions',
  'duplicate-h1',
  'duplicate-titles',
  'external-link-security',
  'faq-schema',
  'favicon',
  'fetch-error',
  'form-labels',
  'h1',
  'heading-hierarchy',
  'host-redirects',
  'hreflang',
  'hreflang-reciprocity',
  'hsts',
  'html-lang',
  'http-status',
  'img-alt',
  'img-dimensions',
  'internal-links',
  'lab-performance',
  'lazy-loading',
  'llms-txt',
  'meta-refresh',
  'meta-robots',
  'mixed-content',
  'nofollow-internal-links',
  'og-tags',
  'orphan-pages',
  'page-size',
  'placeholder-links',
  'readability',
  'redirect-chain',
  'redirected-internal-links',
  'render-blocking',
  'resource-hints',
  'robots-txt',
  'schema',
  'security-headers',
  'semantic-html',
  'sitemap',
  'sitemap-coverage',
  'sitemap-errors',
  'sitemap-lastmod',
  'skip-nav',
  'soft-404',
  'ssl',
  'title',
  'title-length',
  'twitter-cards',
  'url-structure',
  'video-schema',
  'viewport',
  'word-count',
] as const

export type CheckId = (typeof CHECK_IDS)[number]

export const CHECK_CATEGORIES = [
  'meta',
  'content',
  'technical',
  'performance',
  'social',
  'accessibility',
  'security',
  'links',
  'images',
  'structured-data',
  'ai-search',
  'domain',
] as const

export type ClaimCheckCategory = (typeof CHECK_CATEGORIES)[number]

/**
 * Checks that only run when the deployment has a PageSpeed Insights key
 * (`PAGESPEED_API_KEY`). They are left out of the public check count.
 */
export const OPTIONAL_CHECK_IDS = [
  'cwv-cls',
  'cwv-field-data',
  'cwv-inp',
  'cwv-lcp',
  'lab-performance',
] as const satisfies readonly CheckId[]

/** Unique check IDs that fire on every deployment (page + site + domain). */
export const SCANNER_CHECK_COUNT = CHECK_IDS.length - OPTIONAL_CHECK_IDS.length
export const SCANNER_CATEGORY_COUNT = CHECK_CATEGORIES.length

export interface FeatureClaim {
  userLabel: string
  free: boolean | string
  pro: boolean | string
  kind: FeatureKind
  checkIds: CheckId[]
  measurement: Measurement
  /** Row is only shown when this capability is configured on the deployment. */
  requires?: 'pagespeed'
}

/**
 * Single Hobby/Pro matrix. Audit rows must map to real scanner check ids.
 * Do not add GEO or AI Overview rows: nothing here measures them.
 */
export const FEATURE_CLAIMS: FeatureClaim[] = [
  {
    userLabel: 'Scans (total / monthly)',
    free: '3 lifetime',
    pro: 'Unlimited',
    kind: 'product',
    checkIds: [],
    measurement: 'html',
  },
  {
    userLabel: 'Pages crawled per scan',
    free: '50',
    pro: '500',
    kind: 'product',
    checkIds: [],
    measurement: 'html',
  },
  {
    userLabel: 'SEO Health Score (A–F grade)',
    free: true,
    pro: true,
    kind: 'audit',
    checkIds: ['title', 'description', 'canonical', 'h1', 'duplicate-titles', 'duplicate-descriptions', 'duplicate-h1'],
    measurement: 'html',
  },
  {
    userLabel: 'Title, meta & canonical checks',
    free: true,
    pro: true,
    kind: 'audit',
    checkIds: ['title', 'title-length', 'description', 'description-length', 'canonical', 'meta-robots', 'duplicate-titles', 'duplicate-descriptions', 'canonical-gaps', 'canonical-conflicts'],
    measurement: 'html',
  },
  {
    userLabel: 'Social (OG + Twitter Cards)',
    free: true,
    pro: true,
    kind: 'audit',
    checkIds: ['og-tags', 'twitter-cards'],
    measurement: 'html',
  },
  {
    userLabel: 'Content & heading analysis',
    free: true,
    pro: true,
    kind: 'audit',
    checkIds: ['h1', 'heading-hierarchy', 'duplicate-h1'],
    measurement: 'html',
  },
  {
    userLabel: 'Accessibility (WCAG hints)',
    free: false,
    pro: true,
    kind: 'audit',
    checkIds: ['html-lang', 'skip-nav', 'semantic-html', 'form-labels', 'aria'],
    measurement: 'html',
  },
  {
    userLabel: 'Performance hints (HTML only)',
    free: false,
    pro: true,
    kind: 'audit',
    checkIds: ['lazy-loading', 'render-blocking', 'resource-hints'],
    measurement: 'html',
  },
  {
    userLabel: 'HTTP status, redirects & soft 404s',
    free: true,
    pro: true,
    kind: 'audit',
    checkIds: ['http-status', 'redirect-chain', 'fetch-error', 'soft-404', 'host-redirects', 'meta-refresh', 'mixed-content'],
    measurement: 'html',
  },
  {
    userLabel: 'Security headers audit',
    free: false,
    pro: true,
    kind: 'audit',
    checkIds: ['ssl', 'hsts', 'security-headers'],
    measurement: 'html',
  },
  {
    userLabel: 'Structured data / JSON-LD',
    free: false,
    pro: true,
    kind: 'audit',
    checkIds: ['schema', 'breadcrumb-schema', 'aggregate-rating', 'faq-schema', 'video-schema'],
    measurement: 'html',
  },
  {
    userLabel: 'Internal link hints',
    free: false,
    pro: true,
    kind: 'audit',
    checkIds: ['internal-links', 'anchor-text', 'placeholder-links'],
    measurement: 'html',
  },
  {
    userLabel: 'Image optimisation insights',
    free: false,
    pro: true,
    kind: 'audit',
    checkIds: ['img-alt', 'img-dimensions'],
    measurement: 'html',
  },
  {
    userLabel: 'Link graph: broken links, orphan pages, click depth',
    free: true,
    pro: true,
    kind: 'audit',
    checkIds: ['broken-internal-links', 'redirected-internal-links', 'orphan-pages', 'click-depth', 'nofollow-internal-links', 'broken-external-links'],
    measurement: 'html',
  },
  {
    userLabel: 'Indexability & canonical target audit',
    free: true,
    pro: true,
    kind: 'audit',
    checkIds: ['meta-robots', 'canonical', 'canonical-target', 'canonical-gaps', 'canonical-conflicts'],
    measurement: 'html',
  },
  {
    userLabel: 'Sitemap vs crawl audit',
    free: true,
    pro: true,
    kind: 'audit',
    checkIds: ['sitemap', 'sitemap-errors', 'sitemap-coverage', 'sitemap-lastmod'],
    measurement: 'html',
  },
  {
    userLabel: 'Near-duplicate content detection',
    free: true,
    pro: true,
    kind: 'audit',
    checkIds: ['duplicate-content'],
    measurement: 'html',
  },
  {
    userLabel: 'Hreflang return-tag validation',
    free: true,
    pro: true,
    kind: 'audit',
    checkIds: ['hreflang', 'hreflang-reciprocity'],
    measurement: 'html',
  },
  {
    userLabel: 'Core Web Vitals (Chrome field data via PageSpeed Insights)',
    free: true,
    pro: true,
    kind: 'audit',
    checkIds: ['cwv-lcp', 'cwv-inp', 'cwv-cls', 'cwv-field-data', 'lab-performance'],
    measurement: 'psi',
    requires: 'pagespeed',
  },
  {
    userLabel: 'AI search eligibility (heuristic)',
    free: false,
    pro: true,
    kind: 'audit',
    checkIds: ['ai-snippet-eligible', 'ai-bots-robots', 'ai-extractable-text'],
    measurement: 'html',
  },
  {
    userLabel: 'Per-page details with search result preview',
    free: true,
    pro: true,
    kind: 'product',
    checkIds: [],
    measurement: 'html',
  },
  {
    userLabel: 'Score history and scan-to-scan comparison',
    free: true,
    pro: true,
    kind: 'product',
    checkIds: [],
    measurement: 'html',
  },
  {
    userLabel: 'Shareable read-only report link',
    free: true,
    pro: true,
    kind: 'product',
    checkIds: [],
    measurement: 'html',
  },
  {
    userLabel: 'CSV and JSON export (issues, pages, links)',
    free: true,
    pro: true,
    kind: 'product',
    checkIds: [],
    measurement: 'html',
  },
  {
    userLabel: 'Copy failed checks as a prompt',
    free: false,
    pro: true,
    kind: 'product',
    checkIds: ['title', 'schema'],
    measurement: 'html',
  },
  {
    userLabel: 'Export report to PDF',
    free: false,
    pro: true,
    kind: 'product',
    checkIds: [],
    measurement: 'html',
  },
]

/** Rows that hold on this deployment: optional lanes drop out when unconfigured. */
export function activeFeatureClaims(
  env: Record<string, string | undefined> = process.env
): FeatureClaim[] {
  return FEATURE_CLAIMS.filter(
    (row) => row.requires !== 'pagespeed' || Boolean(env.PAGESPEED_API_KEY?.trim())
  )
}

export const HOBBY_BULLETS = [
  '3 scans total',
  'Up to 50 pages per scan',
  'Full SEO Health Score (A–F)',
  'Meta, title & canonical checks',
  'Open Graph & Twitter Cards',
  'Content & heading analysis',
]

export const PRO_BULLETS = [
  'Unlimited scans',
  '500 pages crawled per scan (sitemap-seeded)',
  'HTML SEO checks (title, meta, headings)',
  'Performance hints (lazy-load, render-blocking)',
  'Accessibility (WCAG) hints',
  'Security headers analysis',
  'JSON-LD required-property checks',
  'Image alt & dimension hints',
  'AI search eligibility heuristics (not a GEO score)',
  'Copy failed checks as a prompt',
  'PDF report export',
]
