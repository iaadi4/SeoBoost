import * as cheerio from 'cheerio'
import { evaluateAiSnippetEligible } from '@/lib/ai-search'
import { snapshotFromParsed, type PageMetaSnapshot } from '@/lib/cross-page'
import type {
  CheckCategory,
  CheckResult,
  CheckStatus,
  HreflangEntry,
  PageLink,
  PageSchemaFacts,
  PageSocialFacts,
} from '@/lib/report-types'
import { clipText } from '@/lib/json-safe'
import { simhash } from '@/lib/simhash'
import {
  nodeTypes,
  parseStructuredData,
  validateStructuredData,
  type SchemaIssue,
} from '@/lib/structured-data'

/** Content-derived facts from one HTML document (no network knowledge). */
export interface PageContentFacts {
  noindex: boolean
  nofollow: boolean
  /** Resolved absolute canonical, '' when none is declared. */
  canonical: string
  title: string
  description: string
  h1: string
  wordCount: number
  simhash: string
  lang: string
  hreflang: HreflangEntry[]
  images: number
  imagesMissingAlt: number
  schema?: PageSchemaFacts
  social?: PageSocialFacts
}

export interface AnalysePageResult {
  url: string
  path: string
  checks: CheckResult[]
  /** Unique same-site link targets (absolute URLs). */
  outboundLinks: string[]
  /** Same-site links with anchor text, first occurrence per target. */
  links: PageLink[]
  /** Unique external http(s) link targets. */
  externalLinks: string[]
  /** Raw title / description / canonical / H1 from this page's HTML */
  meta: PageMetaSnapshot
  facts: PageContentFacts
}

// ─────────────────────────────────────────────────────────────────────────────
// CHECK BUILDER
// ─────────────────────────────────────────────────────────────────────────────

interface CheckExtra {
  snippet?: string
  reference?: string
  wcag?: string
  effort?: 'low' | 'medium' | 'high'
  impact?: 'low' | 'medium' | 'high'
}

function check(
  id: string,
  label: string,
  category: CheckCategory,
  status: CheckStatus,
  value: string,
  message: string,
  whyItMatters: string,
  howToFix: string,
  extra: CheckExtra = {}
): CheckResult {
  return {
    id,
    label,
    category,
    status,
    value,
    message,
    whyItMatters,
    howToFix,
    ...extra,
  }
}

function absoluteUrl(raw: string, base: string): string {
  try {
    return new URL(raw, base).href
  } catch {
    return raw
  }
}

/** `Link: <https://example.com/a>; rel="canonical"` → the URL, else ''. */
export function canonicalFromLinkHeader(header: string | undefined): string {
  if (!header) return ''
  for (const part of header.split(/,(?=\s*<)/)) {
    const match = part.match(/<([^>]+)>\s*;(.*)/)
    if (match && /rel\s*=\s*"?[^";]*\bcanonical\b/i.test(match[2])) {
      return match[1].trim()
    }
  }
  return ''
}

const VALUED_ROBOTS_DIRECTIVE =
  /^(max-snippet|max-image-preview|max-video-preview|unavailable_after)$/

/**
 * X-Robots-Tag may scope directives to one crawler ("otherbot: noindex").
 * Returns only the directives that apply to every crawler or to Googlebot.
 */
export function robotsHeaderDirectives(header: string): string {
  let scope = ''
  const applied: string[] = []
  for (const raw of header.toLowerCase().split(',')) {
    let token = raw.trim()
    if (!token) continue
    const colon = token.indexOf(':')
    if (colon > 0) {
      const name = token.slice(0, colon).trim()
      if (!VALUED_ROBOTS_DIRECTIVE.test(name)) {
        scope = name
        token = token.slice(colon + 1).trim()
      }
    }
    if (!token) continue
    if (scope === '' || scope === 'googlebot') applied.push(token)
  }
  return applied.join(', ')
}

/**
 * The individual directives in a robots `content` value. A directive with a
 * value (`max-snippet:-1`, `max-image-preview: none`) stays one token, so its
 * value is never mistaken for a directive of its own.
 */
export function robotsDirectiveTokens(content: string): Set<string> {
  const joined = content.toLowerCase().replace(/\s*:\s*/g, ':')
  return new Set(joined.split(/[,\s]+/).filter(Boolean))
}

export function analysePage(
  urlStr: string,
  html: string,
  responseHeaders: Record<string, string> = {},
  domainUrl: URL = new URL(urlStr),
  /**
   * The address the document was served from, when it differs from the
   * record's `urlStr` (a trailing slash, say). Relative URLs resolve
   * against this one, as they do in a browser.
   */
  baseUrl: string = urlStr
): AnalysePageResult {
  const url = new URL(urlStr)
  let path = url.pathname || '/'
  if (path !== '/' && path.endsWith('/')) path = path.slice(0, -1)

  const $ = cheerio.load(html)
  const checks: CheckResult[] = []

  // ── META: Title ────────────────────────────────────────────────────────────
  const title = $('title').first().text().trim()
  const titleLen = title.length
  if (titleLen === 0) {
    checks.push(
      check(
        'title',
        'Title tag',
        'meta',
        'critical',
        'Missing',
        'No <title> tag found',
        'The title is the clickable headline of a search result and one of the main things Google uses to understand what a page is about. Without one, Google invents a headline from other text on the page.',
        'Add a unique <title> to every page that says what the page is, with the brand name at the end.',
        {
          snippet: '<title>What this page is about – Brand Name</title>',
          reference:
            'https://developers.google.com/search/docs/appearance/title-link',
          effort: 'low',
          impact: 'high',
        }
      )
    )
  } else {
    checks.push(
      check(
        'title',
        'Title tag',
        'meta',
        'good',
        title,
        `Title present (${titleLen} chars)`,
        'The title is the clickable headline of a search result and a primary signal of what the page is about.',
        'Keep each title unique and specific to its page.'
      )
    )

    if (titleLen < 20) {
      checks.push(
        check(
          'title-length',
          'Title length',
          'meta',
          'warning',
          `${titleLen} chars`,
          `Title is very short (${titleLen} chars): "${title}"`,
          'A title of a word or two rarely says enough for a searcher to pick this result over the others. Length is not a ranking factor; the point is a headline that describes the page.',
          'Say what the page offers in a few more words, then the brand name.',
          {
            snippet: `<title>${title} – what this page covers | Brand</title>`,
            reference:
              'https://developers.google.com/search/docs/appearance/title-link',
            effort: 'low',
            impact: 'low',
          }
        )
      )
    } else if (titleLen > 65) {
      checks.push(
        check(
          'title-length',
          'Title length',
          'meta',
          'warning',
          `${titleLen} chars`,
          `Title is ${titleLen} chars and will usually be cut off around 60–65 in results`,
          'Google shortens long titles to fit the result width (about 580px on desktop), so the end of the title is replaced by "…". Anything important there is lost.',
          'Put the words that matter in the first 60 characters and move the brand name to the end.',
          {
            snippet: `<title>${clipText(title, 58).trimEnd()} – Brand</title>`,
            reference:
              'https://developers.google.com/search/docs/appearance/title-link',
            effort: 'low',
            impact: 'low',
          }
        )
      )
    } else {
      checks.push(
        check(
          'title-length',
          'Title length',
          'meta',
          'good',
          `${titleLen} chars`,
          `Title fits in a search result without truncation (${titleLen} chars)`,
          'Titles of roughly 20–65 characters display in full on most result pages.',
          'No action needed.'
        )
      )
    }
  }

  // ── META: Description ──────────────────────────────────────────────────────
  const desc = $('meta[name="description"]').attr('content')?.trim() ?? ''
  const descLen = desc.length
  if (descLen === 0) {
    checks.push(
      check(
        'description',
        'Meta description',
        'meta',
        'critical',
        'Missing',
        'No meta description found',
        'Google often uses the meta description as the snippet under the title. Without one it picks a passage from the page, which may not be the one you would choose. The description is not a ranking factor; it affects how the result reads.',
        'Write one or two sentences that summarise the page for someone deciding whether to click.',
        {
          snippet:
            '<meta name="description" content="One or two sentences that say what this page offers.">',
          reference:
            'https://developers.google.com/search/docs/appearance/snippet',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  } else {
    checks.push(
      check(
        'description',
        'Meta description',
        'meta',
        'good',
        descLen > 42 ? `${clipText(desc, 42)}…` : desc,
        `Meta description present (${descLen} chars)`,
        'Google often shows the meta description as the snippet under the title.',
        'Keep each description unique and specific to its page.'
      )
    )

    if (descLen < 50) {
      checks.push(
        check(
          'description-length',
          'Description length',
          'meta',
          'warning',
          `${descLen} chars`,
          `Description is short (${descLen} chars) and leaves most of the snippet unused`,
          'A very short description gives searchers little to go on, and Google is more likely to replace it with text from the page.',
          'Expand it to one or two full sentences (roughly 120–158 characters).',
          {
            reference:
              'https://developers.google.com/search/docs/appearance/snippet',
            effort: 'low',
            impact: 'low',
          }
        )
      )
    } else if (descLen > 160) {
      checks.push(
        check(
          'description-length',
          'Description length',
          'meta',
          'warning',
          `${descLen} chars`,
          `Description is ${descLen} chars and will usually be cut off around 155–160`,
          'Snippets are truncated to fit the result (about 920px on desktop), so the end of a long description is replaced by "…".',
          'Put the key point in the first 155 characters.',
          {
            snippet: `<meta name="description" content="${clipText(desc, 155).trimEnd()}">`,
            reference:
              'https://developers.google.com/search/docs/appearance/snippet',
            effort: 'low',
            impact: 'low',
          }
        )
      )
    } else {
      checks.push(
        check(
          'description-length',
          'Description length',
          'meta',
          'good',
          `${descLen} chars`,
          `Description fits in a search snippet without truncation (${descLen} chars)`,
          'Descriptions of roughly 50–160 characters usually display in full.',
          'No action needed.'
        )
      )
    }
  }

  // ── META: Canonical ────────────────────────────────────────────────────────
  const canonicalTags = $('link[rel="canonical"]')
    .map((_, el) => $(el).attr('href')?.trim() ?? '')
    .get()
    .filter(Boolean)
  const headerCanonical = canonicalFromLinkHeader(responseHeaders['link'])
  const canonical = canonicalTags[0] ?? headerCanonical
  const resolvedCanonical = canonical ? absoluteUrl(canonical, baseUrl) : ''
  // Normalise www. prefix and trailing slash before comparing.
  // Strip scheme, www, and default ports to avoid false warnings.
  const normaliseCanonUrl = (u: string) =>
    u
      .replace(/#.*$/, '') // fragments never canonicalise
      .replace(/\/+$/, '') // strip all trailing slashes
      .replace(/^http:\/\//, 'https://') // normalise scheme
      .replace(/^https?:\/\/www\./, 'https://') // strip www
      .replace(/:80(\/|$)/, '$1') // strip default port 80
      .replace(/:443(\/|$)/, '$1') // strip default port 443

  const cleanPageUrl = normaliseCanonUrl(urlStr)
  const cleanCanon = normaliseCanonUrl(resolvedCanonical)
  const distinctCanonicals = new Set(
    [...canonicalTags, headerCanonical]
      .filter(Boolean)
      .map((c) => normaliseCanonUrl(absoluteUrl(c, baseUrl)))
  )
  const canonicalOnlyInBody =
    canonicalTags.length > 0 &&
    !headerCanonical &&
    $('head link[rel="canonical"]').length === 0

  if (distinctCanonicals.size > 1) {
    checks.push(
      check(
        'canonical',
        'Canonical URL',
        'meta',
        'critical',
        `${distinctCanonicals.size} different canonicals`,
        'Page declares conflicting canonical URLs',
        'When a page names more than one canonical URL — in several tags, or a tag that disagrees with the Link header — Google ignores all of them and picks a canonical itself.',
        'Emit exactly one rel=canonical per page. Check for a layout-level tag duplicating a page-level one, or a plugin adding its own.',
        {
          snippet: `<link rel="canonical" href="${urlStr}">`,
          reference:
            'https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls',
          effort: 'low',
          impact: 'high',
        }
      )
    )
  } else if (canonicalOnlyInBody) {
    checks.push(
      check(
        'canonical',
        'Canonical URL',
        'meta',
        'warning',
        canonical,
        'rel=canonical is outside <head>',
        'Google only honours rel=canonical inside <head>. A tag in <body> — often caused by an element that closes the head early — is ignored.',
        'Move the canonical link into <head>, before any element that is not valid there (such as a <div>, <img>, or an unclosed <noscript>).',
        {
          snippet: `<head>\n  <link rel="canonical" href="${urlStr}">\n</head>`,
          reference:
            'https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls',
          effort: 'low',
          impact: 'high',
        }
      )
    )
  } else if (!canonical) {
    checks.push(
      check(
        'canonical',
        'Canonical URL',
        'meta',
        'warning',
        'Missing',
        'No canonical tag found',
        'Without canonicals, search engines may index multiple URL variants (www vs non-www, trailing slash, query parameters), splitting link equity across duplicates.',
        'Add a self-referencing canonical tag to every indexable page.',
        {
          snippet: `<link rel="canonical" href="${urlStr}">`,
          reference:
            'https://developers.google.com/search/docs/crawling-indexing/canonicalization',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  } else if (cleanCanon !== cleanPageUrl) {
    checks.push(
      check(
        'canonical',
        'Canonical URL',
        'meta',
        'warning',
        resolvedCanonical,
        'Canonical points to a different URL',
        'This page asks search engines to index another URL in its place. That is correct for duplicates and parameter variants, and a serious problem if this page is meant to rank on its own.',
        'Confirm the target is intentional. If this page should be indexed, make the canonical self-referencing.',
        {
          snippet: `<link rel="canonical" href="${urlStr}">`,
          reference:
            'https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls',
          effort: 'low',
          impact: 'high',
        }
      )
    )
  } else {
    checks.push(
      check(
        'canonical',
        'Canonical URL',
        'meta',
        'good',
        canonical,
        'Valid self-referencing canonical',
        'Self-canonical prevents duplicate content dilution and consolidates link equity.',
        'Ensure all inbound links point to the canonical URL to avoid PageRank fragmentation.'
      )
    )
  }

  // ── META: Robots ───────────────────────────────────────────────────────────
  const robotsMeta =
    $('meta[name="robots"]').attr('content')?.toLowerCase() ?? ''
  const xRobotsHeader = (responseHeaders['x-robots-tag'] ?? '').toLowerCase()
  // Directives scoped to another crawler ("otherbot: noindex") do not apply.
  const xRobotsApplied = robotsHeaderDirectives(xRobotsHeader)
  const googleBotMeta =
    $('meta[name="googlebot"]').attr('content')?.toLowerCase() ?? ''
  const robotsCombined = `${robotsMeta} ${xRobotsApplied}`.trim()
  const indexDirectives = `${robotsCombined} ${googleBotMeta}`
  // Whole directives only: `max-image-preview:none` is not `none`.
  const directives = robotsDirectiveTokens(indexDirectives)
  const noindex = directives.has('noindex') || directives.has('none')
  const nofollow = directives.has('nofollow') || directives.has('none')

  if (noindex) {
    checks.push(
      check(
        'meta-robots',
        'Meta robots',
        'meta',
        'critical',
        indexDirectives.trim() || robotsMeta,
        'Page is noindex — excluded from search results',
        'noindex removes the page from search results. That is right for login, cart, and thank-you pages, and costs all organic traffic when it lands on a page that should rank.',
        'If this page should appear in search, remove the noindex directive. Check <meta name="robots">, <meta name="googlebot">, and the X-Robots-Tag response header.',
        {
          snippet:
            '<!-- Remove or change to: -->\n<meta name="robots" content="index, follow">',
          reference:
            'https://developers.google.com/search/docs/crawling-indexing/block-indexing',
          effort: 'low',
          impact: 'high',
        }
      )
    )
  } else if (nofollow) {
    checks.push(
      check(
        'meta-robots',
        'Meta robots',
        'meta',
        'warning',
        robotsCombined,
        'Page-level nofollow tells crawlers not to follow any link on this page',
        'A page-level nofollow applies to every link on the page, internal ones included, so pages that are only linked from here may not be discovered or credited.',
        'Remove the page-level nofollow and add rel="nofollow" to the specific links that need it.',
        {
          snippet: '<a href="/page" rel="nofollow">Specific link</a>',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  } else {
    checks.push(
      check(
        'meta-robots',
        'Meta robots',
        'meta',
        'good',
        robotsCombined || 'Default (index, follow)',
        'No indexing restrictions detected',
        'The page can be indexed and its links followed.',
        'Review robots directives before any major site migration or launch.'
      )
    )
  }

  const bingBotMeta =
    $('meta[name="bingbot"]').attr('content')?.toLowerCase() ?? ''
  const dataNosnippetOnMain =
    $('main[data-nosnippet], article[data-nosnippet]').length > 0 ||
    $('main').closest('[data-nosnippet]').length > 0

  checks.push(
    evaluateAiSnippetEligible({
      robotsMeta,
      xRobotsHeader,
      googleBotMeta,
      bingBotMeta,
      dataNosnippetOnMain,
    })
  )

  // ── META: URL Structure ────────────────────────────────────────────────────
  // Check for truly problematic characters: whitespace, brackets, braces, and
  // raw percent signs. Valid Unicode letters are SEO-neutral.
  const decodedPath = (() => {
    try {
      return decodeURIComponent(path)
    } catch {
      return path
    }
  })()
  const hasSpecialChars = /[\s{}|\\^`<>%]/.test(decodedPath)
  const urlDepth = path.split('/').filter(Boolean).length

  const hasUppercase = /[A-Z]/.test(path)
  const hasUnderscores = path.includes('_')

  const urlIssues = [
    hasUppercase && 'uppercase letters',
    hasUnderscores && 'underscores (use hyphens)',
    hasSpecialChars && 'special characters',
  ].filter(Boolean) as string[]

  if (urlIssues.length > 0) {
    checks.push(
      check(
        'url-structure',
        'URL structure',
        'meta',
        'warning',
        path,
        `URL contains: ${urlIssues.join(', ')}`,
        'Non-canonical URL formats cause duplicate content and split link equity between variants. Google also treats underscores as word-joiners, not word-separators, so under_score becomes underscore.',
        'Use lowercase letters, hyphens, and forward slashes only. Implement 301 redirects from old URLs.',
        {
          snippet:
            '<!-- Bad -->\n/My_Product_Page\n/Category/SUB_CATEGORY\n\n<!-- Good -->\n/my-product-page\n/category/sub-category',
          effort: 'medium',
          impact: 'medium',
        }
      )
    )
  } else if (urlDepth > 4) {
    checks.push(
      check(
        'url-structure',
        'URL structure',
        'meta',
        'warning',
        path,
        `Deep URL nesting (${urlDepth} levels)`,
        "URLs more than 4 levels deep receive less crawl budget and may receive lower priority in Google's index.",
        'Flatten your URL architecture. Important pages should be reachable within 3 clicks from the homepage.',
        { effort: 'high', impact: 'low' }
      )
    )
  } else {
    checks.push(
      check(
        'url-structure',
        'URL structure',
        'meta',
        'good',
        path,
        'Clean, SEO-friendly URL',
        'Descriptive hyphenated URLs aid crawling and serve as anchor text when shared as bare links.',
        'Keep URLs short (3–5 words), descriptive, and keyword-rich.'
      )
    )
  }

  // ── CONTENT: H1 ────────────────────────────────────────────────────────────
  const h1Els = $('h1')
  const h1Count = h1Els.length
  const h1Text = h1Els.first().text().trim()

  if (h1Count === 0) {
    checks.push(
      check(
        'h1',
        'H1 heading',
        'content',
        'critical',
        'Missing',
        'No H1 tag found',
        "The H1 is Google's clearest signal for a page's primary topic. Without it, the algorithm must infer the topic from other signals — weakening keyword relevance.",
        'Add exactly one H1 near the top of the main content, containing the primary keyword.',
        {
          snippet: '<h1>Your Primary Keyword Phrase</h1>',
          effort: 'low',
          impact: 'high',
        }
      )
    )
  } else if (h1Count > 1) {
    checks.push(
      check(
        'h1',
        'H1 heading',
        'content',
        'warning',
        `${h1Count} H1 tags`,
        `${h1Count} H1 tags found — only one recommended`,
        "Multiple H1s create conflicting topic signals and dilute the page's primary keyword focus.",
        'Keep one H1. Convert additional H1s to H2 or H3 subheadings.',
        {
          snippet:
            '<h1>Main Topic</h1>\n<h2>Subtopic A</h2>\n<h2>Subtopic B</h2>',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  } else if (h1Text.length > 70) {
    checks.push(
      check(
        'h1',
        'H1 heading',
        'content',
        'warning',
        `${clipText(h1Text, 40)}…`,
        `H1 is very long (${h1Text.length} chars)`,
        'Very long H1s are hard for users to scan and may dilute keyword focus.',
        'Keep the H1 under 70 characters. Lead with the primary keyword.',
        { effort: 'low', impact: 'low' }
      )
    )
  } else {
    checks.push(
      check(
        'h1',
        'H1 heading',
        'content',
        'good',
        h1Text.length > 50 ? `${clipText(h1Text, 50)}…` : h1Text,
        'Single, well-sized H1',
        'Clear H1 establishes the page topic for users and search engines.',
        'Ensure the H1 keyword matches or closely mirrors the title tag.'
      )
    )
  }

  // ── CONTENT: Heading Hierarchy ─────────────────────────────────────────────
  const h2Count = $('h2').length
  const h3Count = $('h3').length
  const h4Count = $('h4').length
  const skippedLevels =
    (h1Count > 0 && h3Count > 0 && h2Count === 0) ||
    (h2Count > 0 && h4Count > 0 && h3Count === 0)

  if (skippedLevels) {
    checks.push(
      check(
        'heading-hierarchy',
        'Heading hierarchy',
        'content',
        'warning',
        `H1:${h1Count} H2:${h2Count} H3:${h3Count} H4:${h4Count}`,
        'Heading levels are skipped in the document outline',
        "Skipped heading levels (e.g. H1 → H3) break the document outline, hurt screen-reader navigation, and confuse Google's understanding of content hierarchy and related subtopics.",
        'Ensure headings follow strict nesting: H1 → H2 → H3. Never skip a level.',
        {
          reference:
            'https://www.w3.org/WAI/tutorials/page-structure/headings/',
          wcag: '1.3.1 Level A',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  } else if (h2Count === 0 && h1Count > 0) {
    checks.push(
      check(
        'heading-hierarchy',
        'Heading hierarchy',
        'content',
        'warning',
        `H1:${h1Count} H2:0`,
        'No H2 subheadings — content lacks semantic structure',
        'Without H2s, long-form content has no semantic sections. Crawlers struggle to identify subtopics for indexing, and users cannot scan the page structure.',
        'Add H2 subheadings every 200–300 words, each containing a secondary or LSI keyword.',
        { effort: 'low', impact: 'medium' }
      )
    )
  } else {
    checks.push(
      check(
        'heading-hierarchy',
        'Heading hierarchy',
        'content',
        'good',
        `H1:${h1Count} H2:${h2Count} H3:${h3Count}`,
        'Logical heading structure',
        "Proper heading hierarchy aids accessibility and Google's topic modelling.",
        'Front-load secondary keywords in H2s to strengthen topical coverage.'
      )
    )
  }

  // ── CONTENT: Word Count ────────────────────────────────────────────────────
  const bodyClone = $('body').clone()
  // Strip JSON-LD, templates, and picture elements.
  bodyClone
    .find(
      'script, style, noscript, svg, nav, footer, header, aside, template, picture,' +
        ' [class*="sidebar"]'
    )
    .remove()
  const bodyText = bodyClone.text().replace(/\s+/g, ' ').trim()
  // Filter tokens that contain at least one letter or digit.
  const wordCount = bodyText
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length
  const textFingerprint = simhash(bodyText)

  if (wordCount < 100) {
    checks.push(
      check(
        'word-count',
        'Content length',
        'content',
        'critical',
        `${wordCount} words`,
        'Very little visible text in the first HTML (< 100 words)',
        'Word count is a coverage heuristic, not a Google ranking penalty. A short first HTML may be a CSR shell that crawlers cannot extract.',
        'If this URL is meant to be a document, put the answer in server-rendered HTML. Do not pad words to hit a number.',
        {
          reference:
            'https://developers.google.com/search/docs/fundamentals/creating-helpful-content',
          effort: 'high',
          impact: 'high',
        }
      )
    )
  } else if (wordCount < 300) {
    checks.push(
      check(
        'word-count',
        'Content length',
        'content',
        'warning',
        `${wordCount} words`,
        'Short first-HTML text (< 300 words)',
        'Word count is not a ranking penalty. Short pages can rank; empty or client-only pages cannot be extracted.',
        'Add unique, useful copy in the initial HTML if the page is informational. Do not treat 300 words as a Google requirement.',
        { effort: 'medium', impact: 'medium' }
      )
    )
  } else {
    checks.push(
      check(
        'word-count',
        'Content length',
        'content',
        'good',
        `${wordCount} words`,
        'First HTML has substantial visible text',
        'Length is a coverage heuristic, not a ranking factor.',
        'Prefer unique evidence over padding.'
      )
    )
  }

  const mainText = $('main, article').text().replace(/\s+/g, ' ').trim()
  const looksLikeCsr = $('#root, #app').length > 0 && wordCount < 40
  if (
    wordCount < 20 ||
    looksLikeCsr ||
    (mainText.length < 40 && wordCount < 40)
  ) {
    checks.push(
      check(
        'ai-extractable-text',
        'First-HTML extractable text',
        'ai-search',
        'warning',
        `${wordCount} words in first HTML`,
        'static HTML only — little extractable text in the first response',
        'AI search crawlers (OAI-SearchBot, PerplexityBot, Claude-SearchBot) and this scanner read the HTTP response. Text that appears only after JavaScript cannot be cited. This is an eligibility heuristic, not a GEO score.',
        'Put the definitional answer in a Server Component <article> or <main> so it ships in the first HTML. Do not hide the H1 behind client-only islands.',
        { effort: 'medium', impact: 'high' }
      )
    )
  } else {
    checks.push(
      check(
        'ai-extractable-text',
        'First-HTML extractable text',
        'ai-search',
        'good',
        `${wordCount} words in first HTML`,
        'First HTML has extractable main text',
        'AI engines cite text they can fetch. Visible first-HTML copy is the citability gate — still SEO (indexed + snippet-eligible), not a special GEO ranking system.',
        'Keep the answer in the initial HTML as the page grows.'
      )
    )
  }

  // ── CONTENT: Readability ───────────────────────────────────────────────────
  const paraCount = $('p').length
  const hasBulletLists = $('ul li, ol li').length > 3
  if (wordCount >= 300 && paraCount < 3) {
    checks.push(
      check(
        'readability',
        'Text structure',
        'content',
        'warning',
        `${paraCount} paragraphs`,
        `${wordCount} words in fewer than 3 paragraphs`,
        'Long text with almost no paragraph breaks is hard to scan. This is a reader-experience hint, not a ranking signal.',
        'Break the copy into short paragraphs under descriptive subheadings, and use lists for steps or comparisons.',
        { effort: 'medium', impact: 'low' }
      )
    )
  } else {
    checks.push(
      check(
        'readability',
        'Text structure',
        'content',
        'good',
        `${paraCount} paragraphs${hasBulletLists ? ', lists ✓' : ''}`,
        'Text is broken into paragraphs',
        'Short paragraphs and lists make a page easier to scan.',
        'Keep one idea per paragraph.'
      )
    )
  }

  // ── TECHNICAL: Doctype ─────────────────────────────────────────────────────
  const hasDoctype = html
    .substring(0, 200)
    .toLowerCase()
    .includes('<!doctype html>')
  if (!hasDoctype) {
    checks.push(
      check(
        'doctype',
        'Doctype declaration',
        'technical',
        'warning',
        'Missing',
        'Missing HTML5 DOCTYPE',
        'Without DOCTYPE, browsers render in quirks mode — a legacy compatibility mode with inconsistent CSS and JS behaviour that can break modern web features.',
        'Add <!DOCTYPE html> as the very first line of every HTML document — before any whitespace.',
        {
          snippet:
            '<!DOCTYPE html>\n<html lang="en">\n  <head>…</head>\n  <body>…</body>\n</html>',
          effort: 'low',
          impact: 'low',
        }
      )
    )
  } else {
    checks.push(
      check(
        'doctype',
        'Doctype declaration',
        'technical',
        'good',
        'HTML5',
        'Valid HTML5 DOCTYPE',
        'Standards mode ensures consistent browser rendering.',
        'No action needed.'
      )
    )
  }

  // ── TECHNICAL: Charset ─────────────────────────────────────────────────────
  const charset =
    $('meta[charset]').attr('charset') ??
    $('meta[http-equiv="Content-Type"]').attr('content') ??
    ''

  if (!charset.toLowerCase().includes('utf-8')) {
    checks.push(
      check(
        'charset',
        'Character encoding',
        'technical',
        'warning',
        charset || 'Missing',
        charset ? 'Non-UTF-8 charset' : 'No charset declaration',
        'Without UTF-8 charset declaration, browsers may misinterpret character encoding, garbling international characters, emojis, and special symbols — harming UX across global audiences.',
        'Declare UTF-8 as the very first element inside <head>, before any other tags.',
        {
          snippet:
            '<head>\n  <meta charset="utf-8">  <!-- Must be first -->\n  <title>…</title>\n</head>',
          effort: 'low',
          impact: 'low',
        }
      )
    )
  } else {
    checks.push(
      check(
        'charset',
        'Character encoding',
        'technical',
        'good',
        'UTF-8',
        'UTF-8 charset correctly declared',
        'UTF-8 supports all Unicode characters and is the web standard.',
        'Ensure charset meta appears before any non-ASCII content in <head>.'
      )
    )
  }

  // ── TECHNICAL: Viewport ────────────────────────────────────────────────────
  const viewport = $('meta[name="viewport"]').attr('content') ?? ''
  const viewportIssues: string[] = []
  if (!viewport) {
    checks.push(
      check(
        'viewport',
        'Mobile viewport',
        'technical',
        'critical',
        'Missing',
        'No viewport meta tag',
        'Google uses mobile-first indexing. Without a viewport tag, your page is rendered at desktop width on mobile — producing a broken layout that Google will rank poorly.',
        'Add the standard viewport meta tag.',
        {
          snippet:
            '<meta name="viewport" content="width=device-width, initial-scale=1">',
          reference: 'https://web.dev/responsive-web-design-basics/',
          effort: 'low',
          impact: 'high',
        }
      )
    )
  } else {
    if (!viewport.includes('width=device-width'))
      viewportIssues.push('missing width=device-width')
    if (
      viewport.includes('user-scalable=no') ||
      viewport.includes('maximum-scale=1')
    ) {
      viewportIssues.push('disables zoom (WCAG failure)')
    }
    if (viewportIssues.length > 0) {
      checks.push(
        check(
          'viewport',
          'Mobile viewport',
          'technical',
          'warning',
          viewport,
          `Viewport issues: ${viewportIssues.join('; ')}`,
          viewportIssues.some((i) => i.includes('zoom'))
            ? 'Preventing zoom fails WCAG 1.4.4 (Resize Text, Level AA) and blocks accessibility for low-vision users.'
            : 'Viewport without width=device-width may not scale correctly on all mobile devices.',
          'Use the standard viewport value without user-scalable restrictions.',
          {
            snippet:
              '<meta name="viewport" content="width=device-width, initial-scale=1">',
            wcag: '1.4.4 Level AA',
            effort: 'low',
            impact: 'medium',
          }
        )
      )
    } else {
      checks.push(
        check(
          'viewport',
          'Mobile viewport',
          'technical',
          'good',
          viewport,
          'Mobile viewport correctly configured',
          "Proper viewport enables Google's mobile-first indexing to correctly render the page.",
          'Use responsive CSS (media queries, flexbox, grid) to ensure a good mobile experience.'
        )
      )
    }
  }

  // ── TECHNICAL: HTML lang ───────────────────────────────────────────────────
  const htmlLang = $('html').attr('lang') ?? ''
  // Check for missing or empty lang attribute.
  if (!htmlLang || htmlLang.trim() === '') {
    checks.push(
      check(
        'html-lang',
        'HTML lang attribute',
        'accessibility',
        'warning',
        htmlLang === '' ? 'Empty' : 'Missing',
        htmlLang === ''
          ? 'lang attribute is empty'
          : 'No lang attribute on <html>',
        'Without a lang attribute, screen readers default to the OS language, potentially mispronouncing content in the wrong language. It also fails WCAG 3.1.1 (Level A).',
        'Add the lang attribute to the <html> element.',
        {
          snippet: '<html lang="en">',
          wcag: '3.1.1 Level A',
          reference:
            'https://www.w3.org/WAI/WCAG21/Understanding/language-of-page',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  } else {
    checks.push(
      check(
        'html-lang',
        'HTML lang attribute',
        'accessibility',
        'good',
        htmlLang,
        `Language declared: ${htmlLang}`,
        'Correct lang attribute enables screen readers to use the right pronunciation engine.',
        'For multilingual pages, use lang attributes on individual elements where the language changes.'
      )
    )
  }

  // ── TECHNICAL: Compression ─────────────────────────────────────────────────
  const contentEncoding = responseHeaders['content-encoding'] ?? ''
  const isCompressed = /gzip|br|zstd/.test(contentEncoding)
  const isCdnEdge = !!(
    responseHeaders['x-vercel-id'] ||
    responseHeaders['cf-ray'] ||
    responseHeaders['x-vercel-cache'] ||
    responseHeaders['x-cache']
  )
  const htmlSizeKb = Math.round(html.length / 1024)

  if (!isCompressed && !isCdnEdge && htmlSizeKb > 20) {
    checks.push(
      check(
        'compression',
        'HTTP compression',
        'technical',
        'warning',
        `${htmlSizeKb} KB (uncompressed)`,
        'Response served without compression',
        'Uncompressed responses transfer every raw byte of HTML, CSS and JS. This can inflate TTFB, which is a supporting diagnostic for LCP, not a ranking Core Web Vital.',
        'Enable Brotli (preferred) or gzip compression on your CDN or web server.',
        {
          snippet:
            '# Nginx\ngzip on;\ngzip_types text/html text/css application/javascript;\n\n# Or enable Brotli via CDN (Cloudflare, Vercel, etc.)\n# Next.js on Vercel enables Brotli automatically',
          effort: 'low',
          impact: 'high',
        }
      )
    )
  } else {
    checks.push(
      check(
        'compression',
        'HTTP compression',
        'technical',
        'good',
        isCompressed
          ? contentEncoding
          : isCdnEdge
            ? 'CDN edge (Brotli/gzip)'
            : `${htmlSizeKb} KB`,
        isCompressed
          ? `Compressed with ${contentEncoding}`
          : isCdnEdge
            ? 'Edge CDN applies compression for end users'
            : 'Small page — compression not critical',
        'Compression reduces transfer size and improves TTFB.',
        'Brotli typically compresses 15–25% better than gzip for text content.'
      )
    )
  }

  // ── TECHNICAL: Caching Headers ─────────────────────────────────────────────
  const cacheControl = responseHeaders['cache-control'] ?? ''
  const etag = responseHeaders['etag'] ?? ''
  const lastModified = responseHeaders['last-modified'] ?? ''
  const hasRevalidation = !!etag || !!lastModified

  if (!cacheControl && !hasRevalidation) {
    checks.push(
      check(
        'caching',
        'Browser caching',
        'technical',
        'warning',
        'No cache headers',
        'No Cache-Control or revalidation headers',
        'Without caching headers, browsers re-download all assets on every visit — increasing load times for returning users and wasting server bandwidth, indirectly hurting Core Web Vitals.',
        'Set Cache-Control headers. Use long max-age with immutable for versioned assets, short max-age for HTML.',
        {
          snippet:
            '# next.config.js headers\n{\n  source: "/:all*(svg|jpg|jpeg|png|gif|ico|css|js)",\n  headers: [\n    { key: "Cache-Control", value: "public, max-age=31536000, immutable" }\n  ]\n}\n# For HTML pages:\n{ key: "Cache-Control", value: "public, s-maxage=3600, stale-while-revalidate=86400" }',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  } else if (cacheControl.includes('no-store')) {
    checks.push(
      check(
        'caching',
        'Browser caching',
        'technical',
        'warning',
        'no-store',
        'Caching explicitly disabled (no-store)',
        'no-store forces a full download on every visit, degrading performance for returning users.',
        'Only use no-store for sensitive pages (checkout, admin). Use appropriate max-age for public pages.',
        { effort: 'low', impact: 'medium' }
      )
    )
  } else {
    checks.push(
      check(
        'caching',
        'Browser caching',
        'technical',
        'good',
        cacheControl ||
          (hasRevalidation ? 'ETag/Last-Modified present' : 'Configured'),
        'Caching headers configured',
        'Proper caching reduces load times for returning visitors and lowers server load.',
        'Use stale-while-revalidate for a balance of freshness and performance.'
      )
    )
  }

  // ── TECHNICAL: Page Size ───────────────────────────────────────────────────
  if (htmlSizeKb > 500) {
    checks.push(
      check(
        'page-size',
        'HTML size',
        'technical',
        'critical',
        `${htmlSizeKb} KB`,
        `Very large HTML (${htmlSizeKb} KB)`,
        'Excessively large HTML documents delay TTFB and DOM parsing, which can worsen LCP. INP is the responsiveness vital; this HTML-size check is a hint, not a field CWV grade.',
        'Minify HTML. Extract large inline CSS/JS to external files. Lazy-load non-critical content. Consider streaming SSR.',
        { effort: 'high', impact: 'high' }
      )
    )
  } else if (htmlSizeKb > 150) {
    checks.push(
      check(
        'page-size',
        'HTML size',
        'technical',
        'warning',
        `${htmlSizeKb} KB`,
        `Large HTML payload (${htmlSizeKb} KB)`,
        'Large HTML payloads slow initial page loads and can hurt Core Web Vitals.',
        'Minify HTML output and audit for large inline scripts or styles that could be externalised.',
        { effort: 'medium', impact: 'medium' }
      )
    )
  } else {
    checks.push(
      check(
        'page-size',
        'HTML size',
        'technical',
        'good',
        `${htmlSizeKb} KB`,
        'HTML size is reasonable',
        'A lean HTML document parses faster and improves TTFB.',
        'Monitor with Lighthouse or WebPageTest as you add features.'
      )
    )
  }

  // ── PERFORMANCE: Lazy Loading ──────────────────────────────────────────────
  const allImgs = $('img')
  const imgCount = allImgs.length
  const lazyCount = allImgs.filter(
    (_, el) => $(el).attr('loading') === 'lazy'
  ).length
  const fetchHighPriority = allImgs.filter(
    (_, el) => $(el).attr('fetchpriority') === 'high'
  ).length

  if (imgCount > 3 && lazyCount === 0) {
    checks.push(
      check(
        'lazy-loading',
        'Lazy loading',
        'performance',
        'warning',
        `0 / ${imgCount} images lazy`,
        'No native lazy loading on any images',
        'Without lazy loading, all images — including those far below the fold — are fetched on page load. This inflates initial payload size and can worsen LCP. TTI is not a Core Web Vital.',
        'Add loading="lazy" to all below-the-fold images. Keep hero / LCP images as eager and add fetchpriority="high".',
        {
          snippet:
            '<!-- LCP hero image (above fold) -->\n<img src="hero.jpg" alt="…" loading="eager" fetchpriority="high" width="1200" height="630">\n\n<!-- Below fold -->\n<img src="content.jpg" alt="…" loading="lazy" width="800" height="400">',
          effort: 'low',
          impact: 'high',
        }
      )
    )
  } else if (imgCount > 0) {
    const lcpWarning = imgCount > 3 && fetchHighPriority === 0
    checks.push(
      check(
        'lazy-loading',
        'Lazy loading',
        'performance',
        lcpWarning ? 'warning' : 'good',
        `${lazyCount} / ${imgCount} lazy`,
        lcpWarning
          ? 'Lazy loading present but no fetchpriority="high" on LCP image'
          : 'Lazy loading properly implemented',
        'Proper lazy loading improves LCP by reducing initial payload.',
        lcpWarning
          ? 'Add fetchpriority="high" to your hero/LCP image to ensure it loads as early as possible.'
          : 'Ensure the LCP image is never lazy loaded.',
        {
          snippet:
            '<img src="hero.jpg" alt="…" fetchpriority="high" loading="eager">',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  }

  // ── PERFORMANCE: Render-Blocking Resources ─────────────────────────────────
  const inlineScriptCount = $(
    'script:not([src])' +
      ':not([type="application/ld+json"])' +
      ':not([type="module"])' +
      ':not([id="__NEXT_DATA__"])' +
      ':not([data-next-page])' +
      ':not([nonce])'
  ).filter((_, el) => {
    const content = $(el).html() ?? ''
    return (
      !content.includes('self.__next') &&
      !content.includes('__NEXT_') &&
      !content.includes('webpackChunk')
    )
  }).length
  const inlineStyleCount = $('style').length
  const blockingLinkCount = $(
    'link[rel="stylesheet"]:not([media]):not([onload])'
  ).length

  const renderBlockingScore =
    inlineScriptCount + inlineStyleCount + (blockingLinkCount > 2 ? 1 : 0)
  if (renderBlockingScore > 8) {
    checks.push(
      check(
        'render-blocking',
        'Render-blocking resources',
        'performance',
        'warning',
        `${inlineScriptCount} inline scripts, ${inlineStyleCount} inline styles`,
        'Heavy inline JS/CSS may block HTML parsing',
        'Large inline scripts block browser HTML parsing. Extensive inline styles prevent Critical CSS optimisation. Both can inflate FCP (a diagnostic) and LCP (a Core Web Vital). This is an HTML hint, not a field CWV measurement.',
        'Extract inline JS/CSS to external files with proper caching. Use Critical CSS for above-fold styles only. Defer or async non-critical scripts.',
        {
          snippet:
            '<!-- Defer non-critical JS -->\n<script src="app.js" defer></script>\n\n<!-- Non-blocking stylesheet -->\n<link rel="preload" href="styles.css" as="style" onload="this.onload=null;this.rel=\'stylesheet\'">',
          effort: 'medium',
          impact: 'high',
        }
      )
    )
  } else {
    checks.push(
      check(
        'render-blocking',
        'Render-blocking resources',
        'performance',
        'good',
        `${inlineScriptCount} inline scripts, ${inlineStyleCount} inline styles`,
        'Inline resource usage looks reasonable',
        'Minimal inline JS/CSS allows the browser to parse and render HTML faster.',
        "Audit remaining render-blocking resources with Chrome Lighthouse's Performance tab."
      )
    )
  }

  // ── PERFORMANCE: Resource Hints ────────────────────────────────────────────
  const preconnectCount = $('link[rel="preconnect"]').length
  const preloadCount = $('link[rel="preload"]').length
  const hasThirdParty =
    /fonts\.googleapis\.com|cdn\.|gtm\.js|googletagmanager|analytics|clarity\.ms|hotjar|intercom/.test(
      html
    )

  if (hasThirdParty && preconnectCount === 0) {
    checks.push(
      check(
        'resource-hints',
        'Resource hints',
        'performance',
        'warning',
        'Third-party resources detected, no hints',
        'Third-party resources present but no preconnect/preload hints',
        'Without preconnect, the browser must complete DNS + TCP + TLS for each third-party origin before downloading resources. This sequence adds 200–500ms of latency to LCP.',
        'Add preconnect hints for critical third-party origins (fonts, analytics, CDN).',
        {
          snippet:
            '<!-- In <head>, early as possible -->\n<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link rel="dns-prefetch" href="https://www.google-analytics.com">',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  } else {
    checks.push(
      check(
        'resource-hints',
        'Resource hints',
        'performance',
        preconnectCount > 0 || preloadCount > 0 ? 'good' : 'good',
        `${preconnectCount} preconnect, ${preloadCount} preload`,
        preconnectCount > 0
          ? 'Resource hints configured'
          : 'No third-party origins detected',
        'Preconnect and preload reduce latency for critical resources.',
        'Avoid over-preloading — limit to 2–3 truly critical above-fold resources.'
      )
    )
  }

  // ── IMAGES: Alt Text ───────────────────────────────────────────────────────
  let missingAlt = 0,
    missingDims = 0,
    sizedCandidates = 0
  allImgs.each((_, el) => {
    const alt = $(el).attr('alt')
    const w = $(el).attr('width')
    const h = $(el).attr('height')
    if (alt === undefined) missingAlt++
    // next/image `fill` and CSS aspect-ratio reserve space without attributes.
    const reservesSpace =
      $(el).attr('data-nimg') === 'fill' ||
      /aspect-ratio/i.test($(el).attr('style') ?? '')
    if (!reservesSpace) {
      sizedCandidates++
      if (!w || !h) missingDims++
    }
  })

  if (missingAlt > 0) {
    checks.push(
      check(
        'img-alt',
        'Image alt text',
        'images',
        missingAlt > 3 ? 'critical' : 'warning',
        `${missingAlt} / ${imgCount} missing alt`,
        `${missingAlt} image(s) have no alt attribute`,
        'Alt text is how search engines and screen readers understand an image. An image without an alt attribute fails WCAG 1.1.1 and is far less likely to appear in image search.',
        'Describe what each meaningful image shows. Use alt="" (empty) for purely decorative images so assistive technology skips them.',
        {
          snippet:
            '<!-- Meaningful image -->\n<img src="product.jpg" alt="Red leather sofa, mid-century style" width="800" height="600">\n\n<!-- Decorative -->\n<img src="divider.png" alt="" width="1200" height="4">',
          reference:
            'https://developers.google.com/search/docs/appearance/google-images',
          wcag: '1.1.1 Level A',
          effort: 'medium',
          impact: 'medium',
        }
      )
    )
  } else {
    checks.push(
      check(
        'img-alt',
        'Image alt text',
        'images',
        'good',
        imgCount === 0 ? 'No images' : `${imgCount} images, all have alt`,
        imgCount === 0
          ? 'No images found on this page'
          : 'Every image has an alt attribute',
        'Descriptive alt text helps image search and accessibility.',
        'Keep alt text specific to what the image shows.'
      )
    )
  }

  // ── IMAGES: Dimensions ─────────────────────────────────────────────────────
  if (sizedCandidates > 0) {
    if (
      missingDims >= 3 ||
      (missingDims > 0 && missingDims >= sizedCandidates * 0.5)
    ) {
      checks.push(
        check(
          'img-dimensions',
          'Image dimensions',
          'images',
          'warning',
          `${missingDims} / ${sizedCandidates} missing width/height`,
          `${missingDims} image(s) have no width and height attributes`,
          'Without width and height the browser cannot reserve space before an image loads, so content jumps as it arrives. That movement is what Cumulative Layout Shift measures.',
          'Add the intrinsic width and height to each <img>; CSS can still scale it. In Next.js, next/image sets them for you.',
          {
            snippet:
              '<img src="hero.jpg" alt="Description" width="1200" height="630">',
            reference:
              'https://web.dev/articles/optimize-cls#images-without-dimensions',
            effort: 'low',
            impact: 'medium',
          }
        )
      )
    } else {
      checks.push(
        check(
          'img-dimensions',
          'Image dimensions',
          'images',
          'good',
          missingDims === 0
            ? `${sizedCandidates} images sized`
            : `${missingDims} / ${sizedCandidates} missing`,
          missingDims === 0
            ? 'Every image declares width and height'
            : 'Most images declare width and height',
          'Declared dimensions let the browser reserve space and avoid layout shift.',
          'Set width and height on new images as you add them.'
        )
      )
    }
  }

  // ── SOCIAL: Open Graph ─────────────────────────────────────────────────────
  const ogTitle = $('meta[property="og:title"]').attr('content') ?? ''
  const ogDesc = $('meta[property="og:description"]').attr('content') ?? ''
  const ogImage = $('meta[property="og:image"]').attr('content') ?? ''
  const ogType = $('meta[property="og:type"]').attr('content') ?? ''

  const ogSiteName = $('meta[property="og:site_name"]').attr('content') ?? ''
  const cardImage =
    ogImage || ($('meta[name="twitter:image"]').attr('content') ?? '')
  const clip = (value: string, max: number) => clipText(value.trim(), max)
  const socialFacts: PageSocialFacts | undefined =
    ogTitle || ogDesc || cardImage
      ? {
          title: clip(ogTitle, 200) || undefined,
          description: clip(ogDesc, 300) || undefined,
          image: cardImage
            ? absoluteUrl(cardImage.trim(), baseUrl).slice(0, 500) || undefined
            : undefined,
          siteName: clip(ogSiteName, 80) || undefined,
        }
      : undefined

  const missingOg = [
    !ogTitle && 'og:title',
    !ogDesc && 'og:description',
    !ogImage && 'og:image',
    !ogType && 'og:type',
  ].filter(Boolean) as string[]

  if (missingOg.length >= 2) {
    checks.push(
      check(
        'og-tags',
        'Open Graph tags',
        'social',
        'warning',
        `Missing: ${missingOg.join(', ')}`,
        `${missingOg.length} core OG tags missing`,
        'Open Graph controls exactly how your page appears when shared on Facebook, LinkedIn, Slack, Discord, and most messaging apps. Without it, platforms select random images and text — reducing engagement and CTR.',
        'Add all four core OG tags. og:image should be 1200×630px minimum.',
        {
          snippet: `<meta property="og:title" content="${title || 'Page Title'}">\n<meta property="og:description" content="${clipText(desc, 120) || 'Description'}">\n<meta property="og:image" content="https://example.com/og-image.jpg">\n<meta property="og:type" content="website">\n<meta property="og:url" content="${urlStr}">`,
          reference: 'https://ogp.me/',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  } else if (missingOg.length === 1) {
    checks.push(
      check(
        'og-tags',
        'Open Graph tags',
        'social',
        'warning',
        `Missing: ${missingOg[0]}`,
        `OG tags nearly complete — missing ${missingOg[0]}`,
        'Social previews require all four core OG tags to display reliably across every platform.',
        `Add the missing ${missingOg[0]} tag.`,
        {
          snippet: `<meta property="${missingOg[0]}" content="[Add value here]">`,
          effort: 'low',
          impact: 'low',
        }
      )
    )
  } else {
    checks.push(
      check(
        'og-tags',
        'Open Graph tags',
        'social',
        'good',
        ogImage ? `Image set, type=${ogType || '?'}` : 'Complete',
        'All core Open Graph tags present',
        'Rich social previews increase CTR from shared links.',
        "Test with Facebook's Sharing Debugger and LinkedIn's Post Inspector to verify image dimensions."
      )
    )
  }

  // ── SOCIAL: Twitter / X Cards ──────────────────────────────────────────────
  const twCard = $('meta[name="twitter:card"]').attr('content') ?? ''
  const twImage = $('meta[name="twitter:image"]').attr('content') ?? ''

  if (!twCard) {
    checks.push(
      check(
        'twitter-cards',
        'Twitter / X cards',
        'social',
        'warning',
        'Missing',
        'No twitter:card meta tag',
        'Without Twitter Card tags, X/Twitter shows plain text links without images. Visual cards receive significantly more engagement and clicks.',
        'Add Twitter Card tags. Use summary_large_image for blog posts and landing pages.',
        {
          snippet:
            '<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:title" content="Page Title">\n<meta name="twitter:description" content="Description">\n<meta name="twitter:image" content="https://example.com/tw-card.jpg">',
          reference:
            'https://developer.twitter.com/en/docs/twitter-for-websites/cards/overview/abouts-cards',
          effort: 'low',
          impact: 'low',
        }
      )
    )
  } else if (!twImage && twCard !== 'summary') {
    checks.push(
      check(
        'twitter-cards',
        'Twitter / X cards',
        'social',
        'warning',
        `card=${twCard}`,
        'Twitter card present but no image',
        'Cards without images get significantly less engagement on X/Twitter.',
        'Add twitter:image pointing to a 1200×675px image.',
        {
          snippet:
            '<meta name="twitter:image" content="https://example.com/tw-image.jpg">',
          effort: 'low',
          impact: 'low',
        }
      )
    )
  } else {
    checks.push(
      check(
        'twitter-cards',
        'Twitter / X cards',
        'social',
        'good',
        `card=${twCard}`,
        'Twitter / X Card complete',
        'Tweets linking to this page will show rich image cards.',
        'Use twitter:card="summary_large_image" for maximum visual impact on X/Twitter.'
      )
    )
  }

  // ── META: hreflang ─────────────────────────────────────────────────────────
  const hreflangTags = $('link[rel="alternate"][hreflang]')
  const hreflang: HreflangEntry[] = []
  hreflangTags.each((_, el) => {
    const lang = ($(el).attr('hreflang') ?? '').trim()
    const href = ($(el).attr('href') ?? '').trim()
    if (lang && href)
      hreflang.push({
        lang,
        href: absoluteUrl(href, baseUrl).replace(/#.*$/, ''),
      })
  })
  if (hreflangTags.length > 0) {
    const hasXDefault = hreflang.some(
      (entry) => entry.lang.toLowerCase() === 'x-default'
    )
    if (!hasXDefault) {
      checks.push(
        check(
          'hreflang',
          'Hreflang tags',
          'meta',
          'warning',
          `${hreflangTags.length} tags, no x-default`,
          'hreflang tags present but no x-default fallback',
          'x-default tells search engines which version to show visitors whose language or region is not listed. It is recommended rather than required.',
          'Add <link rel="alternate" hreflang="x-default"> pointing to your default or language-selector URL.',
          {
            snippet:
              '<link rel="alternate" hreflang="x-default" href="https://example.com/">',
            reference:
              'https://developers.google.com/search/docs/specialty/international/localized-versions',
            effort: 'low',
            impact: 'low',
          }
        )
      )
    } else {
      checks.push(
        check(
          'hreflang',
          'Hreflang tags',
          'meta',
          'good',
          `${hreflangTags.length} tags + x-default`,
          'hreflang includes an x-default fallback',
          'Correct hreflang helps search engines serve the right language or regional version.',
          'Every alternate must list the full set, including itself.'
        )
      )
    }
  }

  // ── ACCESSIBILITY: Skip Navigation ────────────────────────────────────────
  const firstHashLink = $('a[href^="#"]').first()
  const hasSkipNav =
    firstHashLink.text().toLowerCase().includes('skip') ||
    firstHashLink.attr('aria-label')?.toLowerCase().includes('skip') ||
    $('[class*="skip-"]').length > 0 ||
    $('a[href="#main"], a[href="#content"], a[href="#main-content"]').length >
      0 ||
    $('a.sr-only[href="#main-content"], a[href="#main-content"].sr-only')
      .length > 0

  if (!hasSkipNav) {
    checks.push(
      check(
        'skip-nav',
        'Skip navigation link',
        'accessibility',
        'warning',
        'Missing',
        'No skip-to-content link found',
        'WCAG 2.4.1 (Level A) requires a mechanism to skip repeated navigation. Without it, keyboard and screen-reader users must tab through every nav item on every page.',
        'Add a visually-hidden skip link as the very first focusable element on the page.',
        {
          snippet:
            '<!-- In layout.tsx / _document -->\n<a\n  href="#main-content"\n  className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 bg-white px-4 py-2 z-50"\n>\n  Skip to main content\n</a>\n<main id="main-content">…</main>',
          wcag: '2.4.1 Level A',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  } else {
    checks.push(
      check(
        'skip-nav',
        'Skip navigation link',
        'accessibility',
        'good',
        'Present',
        'Skip navigation link found',
        'Skip links satisfy WCAG 2.4.1 and improve keyboard navigation efficiency.',
        'Ensure the skip link becomes visible on focus for sighted keyboard users using :focus styles.'
      )
    )
  }

  // ── ACCESSIBILITY: Semantic HTML ───────────────────────────────────────────
  const hasMain = $('main').length > 0
  const hasNav = $('nav').length > 0
  const hasHeaderEl = $('header').length > 0
  const hasFooterEl = $('footer').length > 0
  const missingLandmarks = [
    !hasMain && '<main>',
    !hasNav && '<nav>',
    !hasHeaderEl && '<header>',
    !hasFooterEl && '<footer>',
  ].filter(Boolean) as string[]

  if (missingLandmarks.length >= 2) {
    checks.push(
      check(
        'semantic-html',
        'Semantic HTML landmarks',
        'accessibility',
        'warning',
        `Missing: ${missingLandmarks.join(', ')}`,
        `Missing semantic landmarks: ${missingLandmarks.join(', ')}`,
        'Semantic HTML5 landmark elements let screen readers jump directly to navigation, main content, and footer. Without them, assistive technology users must navigate linearly through the entire page.',
        'Replace generic <div> containers with semantic elements.',
        {
          snippet:
            '<header>\n  <nav aria-label="Main navigation">…</nav>\n</header>\n<main id="main-content">\n  <article>…</article>\n  <aside aria-label="Related content">…</aside>\n</main>\n<footer>…</footer>',
          wcag: '1.3.1 Level A',
          effort: 'medium',
          impact: 'medium',
        }
      )
    )
  } else {
    checks.push(
      check(
        'semantic-html',
        'Semantic HTML landmarks',
        'accessibility',
        'good',
        `main:${hasMain ? '✓' : '✗'} nav:${hasNav ? '✓' : '✗'} header:${hasHeaderEl ? '✓' : '✗'} footer:${hasFooterEl ? '✓' : '✗'}`,
        'Semantic landmark elements present',
        'Semantic landmarks improve accessibility and give search engines structural signals.',
        'Add aria-label to distinguish multiple <nav> or <section> elements.'
      )
    )
  }

  // ── ACCESSIBILITY: Form Labels ─────────────────────────────────────────────
  const forms = $('form')
  if (forms.length > 0) {
    // Include <select> and <textarea>.
    const inputs = $(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]),' +
        'select, textarea'
    ).length
    const labelledByFor = $('label[for]').length
    const ariaLabelled = $('[aria-label], [aria-labelledby], [title]').filter(
      'input, select, textarea'
    ).length
    const unlabelled = Math.max(0, inputs - labelledByFor - ariaLabelled)

    if (unlabelled > 0) {
      checks.push(
        check(
          'form-labels',
          'Form accessibility',
          'accessibility',
          'warning',
          `${unlabelled} / ${inputs} inputs unlabelled`,
          `${unlabelled} form input(s) lack accessible labels`,
          'Unlabelled inputs fail WCAG 1.3.1 and 4.1.2 (both Level A). Screen readers cannot announce what the field is for, making the form completely unusable for blind users.',
          'Add <label for="id"> or aria-label to every form input.',
          {
            snippet:
              '<!-- Visible label -->\n<label htmlFor="email">Email address</label>\n<input type="email" id="email" name="email" autoComplete="email" />\n\n<!-- Or aria-label for icon-only inputs -->\n<input type="search" aria-label="Search products" />',
            wcag: '1.3.1 Level A, 4.1.2 Level A',
            effort: 'medium',
            impact: 'medium',
          }
        )
      )
    } else {
      checks.push(
        check(
          'form-labels',
          'Form accessibility',
          'accessibility',
          'good',
          `${forms.length} form(s) with labels`,
          'Form inputs appear to have accessible labels',
          'Labelled inputs satisfy WCAG 1.3.1 and improve usability for all users.',
          'Also add autocomplete attributes to common fields for improved UX and accessibility.'
        )
      )
    }
  }

  // ── ACCESSIBILITY: ARIA Usage ──────────────────────────────────────────────
  const ariaCount = $(
    '[role], [aria-label], [aria-labelledby], [aria-describedby]'
  ).length
  if (ariaCount === 0 && wordCount > 200) {
    checks.push(
      check(
        'aria',
        'ARIA usage',
        'accessibility',
        'warning',
        '0 ARIA attributes',
        'No ARIA roles or labels detected on a content-rich page',
        'Complex interactive components (menus, modals, tabs, accordions) require ARIA attributes to be operable by screen readers. Without them, keyboard-only and screen-reader users cannot interact with dynamic UI.',
        'Add ARIA roles and labels to interactive components. First preference: use semantic HTML with built-in ARIA semantics.',
        {
          snippet:
            '<nav aria-label="Main navigation">\n<button aria-expanded="false" aria-controls="dropdown-menu">\n  Products\n</button>\n<ul id="dropdown-menu" role="menu" hidden>…</ul>',
          wcag: '4.1.2 Level A',
          reference: 'https://www.w3.org/TR/wai-aria-1.2/',
          effort: 'medium',
          impact: 'medium',
        }
      )
    )
  } else {
    checks.push(
      check(
        'aria',
        'ARIA usage',
        'accessibility',
        ariaCount > 0 ? 'good' : 'good',
        ariaCount > 0 ? `${ariaCount} ARIA attributes` : 'Semantic HTML used',
        ariaCount > 0
          ? 'ARIA attributes present'
          : 'Semantic HTML provides implicit ARIA semantics',
        'Proper ARIA usage ensures interactive components are accessible to assistive technologies.',
        'Validate with axe DevTools or WAVE accessibility checker. Avoid redundant ARIA on native semantic elements.'
      )
    )
  }

  // ── STRUCTURED DATA: Schema Markup ────────────────────────────────────────
  const structured = parseStructuredData($)
  const validation = validateStructuredData(structured, { pageUrl: urlStr })
  // Top-level entities only: nested ListItem / Offer / ImageObject are noise here.
  const rootTypes = [...new Set(structured.rootNodes.flatMap(nodeTypes))]
  const typeList = (rootTypes.length > 0 ? rootTypes : structured.types).join(
    ', '
  )
  const shortTypes =
    typeList.length > 55 ? `${clipText(typeList, 55)}…` : typeList
  const isBreadcrumbIssue = (issue: SchemaIssue) =>
    issue.type === 'BreadcrumbList'
  // Retired features (FAQ, HowTo, sitelinks search box) are harmless leftovers.
  const isRetiredNote = (issue: SchemaIssue) =>
    /harmless but unused/i.test(issue.message)
  // Google wants ratings before it shows a software-app result. Reporting that
  // as an error pushes sites toward inventing reviews, so it is a note only.
  const isRatingGate = (issue: SchemaIssue) =>
    /aggregateRating/.test(issue.property ?? '') &&
    /review/.test(issue.property ?? '')
  const schemaErrors = validation.errors.filter(
    (i) => !isBreadcrumbIssue(i) && !isRatingGate(i)
  )
  const crumbIssues = [...validation.errors, ...validation.warnings].filter(
    isBreadcrumbIssue
  )
  const schemaWarnings = validation.warnings.filter(
    (i) => !isBreadcrumbIssue(i) && !isRetiredNote(i)
  )
  const listIssues = (issues: SchemaIssue[], max = 3) =>
    issues
      .slice(0, max)
      .map((i) => i.message)
      .join('; ') +
    (issues.length > max ? `; +${issues.length - max} more` : '')
  const eligibleNote =
    validation.eligibleFeatures.length > 0
      ? ` Required properties are present for: ${validation.eligibleFeatures.join(', ')}.`
      : ''
  const schemaReference =
    validation.reports.find((r) => r.issues.some((i) => i.severity === 'error'))
      ?.reference ??
    validation.reports.find((r) => r.issues.length > 0)?.reference ??
    'https://developers.google.com/search/docs/appearance/structured-data/search-gallery'

  if (
    structured.blocks === 0 &&
    (structured.hasMicrodata || structured.hasRdfa)
  ) {
    const found = structured.microdataTypes.join(', ') || 'RDFa'
    checks.push(
      check(
        'schema',
        'Structured data markup',
        'structured-data',
        'good',
        `Microdata: ${found.length > 44 ? `${clipText(found, 44)}…` : found}`,
        `Structured data is present as ${structured.hasMicrodata ? 'microdata' : 'RDFa'} (${found}); property validation here covers JSON-LD only`,
        'Google reads microdata and RDFa as well as JSON-LD. This audit validates required properties for JSON-LD, so inline markup is detected but not checked field by field.',
        'Confirm the markup in the Rich Results Test. Moving to JSON-LD makes it easier to maintain and to validate.',
        { reference: 'https://search.google.com/test/rich-results' }
      )
    )
  } else if (structured.blocks === 0) {
    checks.push(
      check(
        'schema',
        'Structured data markup',
        'structured-data',
        'warning',
        'None detected',
        'No JSON-LD structured data found in the first HTML',
        'JSON-LD can describe Organization, WebSite, Article, Product, or BreadcrumbList. Parse success is not Google rich-result eligibility. FAQPage is not a 2026 Google rich result or an AI Overview lever.',
        'Add JSON-LD appropriate to the page type in a server <script type="application/ld+json">: Organization + WebSite on the homepage; Article on posts; Product on product pages. Do not add FAQPage to chase SERP or AIO features.',
        {
          snippet:
            '<script type="application/ld+json">\n{\n  "@context": "https://schema.org",\n  "@type": "Organization",\n  "name": "Your Company",\n  "url": "https://example.com",\n  "logo": "https://example.com/logo.png"\n}\n</script>',
          reference:
            'https://developers.google.com/search/docs/appearance/structured-data',
          effort: 'medium',
          impact: 'medium',
        }
      )
    )
  } else if (structured.parseErrors > 0) {
    checks.push(
      check(
        'schema',
        'Structured data markup',
        'structured-data',
        'critical',
        `${structured.parseErrors} invalid JSON-LD block${structured.parseErrors === 1 ? '' : 's'}`,
        `${structured.parseErrors} of ${structured.blocks} JSON-LD block(s) contain invalid JSON and are ignored by search engines`,
        'A JSON-LD block that does not parse is discarded whole: none of the entities inside it count. The usual causes are a trailing comma, an unescaped quote in a text field, or template output cut off mid-object.',
        'Paste the block into a JSON validator, fix the syntax error, then confirm it in the Rich Results Test.',
        {
          reference: 'https://search.google.com/test/rich-results',
          effort: 'low',
          impact: 'high',
        }
      )
    )
  } else if (schemaErrors.length > 0) {
    checks.push(
      check(
        'schema',
        'Structured data markup',
        'structured-data',
        'critical',
        `${schemaErrors.length} required propert${schemaErrors.length === 1 ? 'y' : 'ies'} missing`,
        `${listIssues(schemaErrors)}`,
        `Google only shows a rich result when every required property for that type is present and valid. With one missing, the markup is read but the enhanced listing is not shown.${eligibleNote}`,
        'Add the missing required properties using values that match what is visible on the page, then confirm in the Rich Results Test.',
        { reference: schemaReference, effort: 'low', impact: 'high' }
      )
    )
  } else if (crumbIssues.length > 0 || schemaWarnings.length > 0) {
    const issues = [...crumbIssues, ...schemaWarnings]
    checks.push(
      check(
        'schema',
        'Structured data markup',
        'structured-data',
        'warning',
        `${issues.length} recommended fix${issues.length === 1 ? '' : 'es'}`,
        `${shortTypes} parsed; ${listIssues(issues)}`,
        `Required properties are in place, but recommended ones are missing. Google treats these as non-critical: the markup still counts, with less detail available for the listing.${eligibleNote}`,
        'Fill in the recommended properties where you have real values for them. Leave out any you would have to invent.',
        { reference: schemaReference, effort: 'low', impact: 'low' }
      )
    )
  } else {
    checks.push(
      check(
        'schema',
        'Structured data markup',
        'structured-data',
        'good',
        shortTypes || `${structured.blocks} block(s)`,
        `${structured.blocks} JSON-LD block(s) parsed with required properties present: ${clipText(typeList, 60)}`,
        'Parsed JSON-LD plus required properties is an eligibility heuristic, not a Google confirmation that rich results will show.',
        'Re-test in the Rich Results Test UI after each schema change. Do not add FAQPage for Google rich results or AI Overviews.'
      )
    )
  }

  if (structured.types.includes('BreadcrumbList')) {
    if (crumbIssues.length > 0) {
      checks.push(
        check(
          'breadcrumb-schema',
          'Breadcrumb schema',
          'structured-data',
          'warning',
          `${crumbIssues.length} issue${crumbIssues.length === 1 ? '' : 's'}`,
          listIssues(crumbIssues),
          'Google’s BreadcrumbList type needs at least two items, each with a position and a name. A 1-item Home list is not eligible and should not sit on every page.',
          'Use a page-local trail with ≥2 items that matches visible breadcrumb nav, or omit BreadcrumbList on the homepage.',
          {
            reference:
              'https://developers.google.com/search/docs/appearance/structured-data/breadcrumb',
            effort: 'low',
            impact: 'medium',
          }
        )
      )
    } else {
      checks.push(
        check(
          'breadcrumb-schema',
          'Breadcrumb schema',
          'structured-data',
          'good',
          'Valid trail',
          'BreadcrumbList has ≥2 ListItems with positions and names',
          'Breadcrumb markup must match a real path. Presence alone is not eligibility.',
          'Keep JSON-LD in sync with visible breadcrumb HTML.'
        )
      )
    }
  } else if (path !== '/') {
    checks.push(
      check(
        'breadcrumb-schema',
        'Breadcrumb schema',
        'structured-data',
        'warning',
        'Missing',
        'No BreadcrumbList schema on inner page',
        'A BreadcrumbList with ≥2 ListItems can replace a raw URL in SERPs. A missing list is a hint, not a ranking defect.',
        'Add a page-local BreadcrumbList with at least two items if you show a visible trail.',
        {
          snippet:
            '<script type="application/ld+json">\n{\n  "@context": "https://schema.org",\n  "@type": "BreadcrumbList",\n  "itemListElement": [\n    {"@type": "ListItem", "position": 1, "name": "Home", "item": "https://example.com"},\n    {"@type": "ListItem", "position": 2, "name": "Page"}\n  ]\n}\n</script>',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  }

  const hasRatingNode = structured.nodes.some((n) => {
    const types = nodeTypes(n)
    return (
      types.some((t) => /AggregateRating$|Review$/.test(t)) ||
      n.aggregateRating != null ||
      n.review != null
    )
  })
  if (hasRatingNode) {
    const visibleRating =
      $('[itemprop="ratingValue"], [itemprop="review"]').length > 0 ||
      /★|⭐/.test(bodyText) ||
      /\b\d(?:\.\d)?\s*(?:\/|out of)\s*5\b/i.test(bodyText) ||
      /\b\d+\s+reviews?\b/i.test(bodyText)
    if (!visibleRating) {
      checks.push(
        check(
          'aggregate-rating',
          'Visible ratings',
          'structured-data',
          'critical',
          'AggregateRating without on-page reviews',
          'JSON-LD ships aggregateRating or Review but the HTML has no visible rating or review text',
          'Google review-snippet rules require ratings to be visible and from real users. Invented ratingCount is a structured-data spam / manual-action path.',
          'Remove aggregateRating until real reviews are rendered on the page. Do not invent ratingValue or ratingCount.',
          {
            reference:
              'https://developers.google.com/search/docs/appearance/structured-data/review-snippet',
            effort: 'low',
            impact: 'high',
          }
        )
      )
    } else {
      checks.push(
        check(
          'aggregate-rating',
          'Visible ratings',
          'structured-data',
          'good',
          'Rating text visible',
          'Rating markup matches visible review text',
          'Ratings in JSON-LD must match what users can see.',
          'Keep counts in sync with the on-page reviews.'
        )
      )
    }
  }

  if (structured.types.includes('FAQPage')) {
    checks.push(
      check(
        'faq-schema',
        'FAQPage markup',
        'structured-data',
        'good',
        'FAQPage present',
        'FAQPage markup is unused by Google Search since 2026-05-07 and is not an AI Overview lever',
        'Google removed FAQ rich results. Unused FAQPage is harmless; it is not a SERP or AIO ranking tactic. Visible FAQ copy is fine.',
        'Keep visible Q&A for humans. Do not add FAQPage to chase rich results or AI Overviews.',
        {
          reference: 'https://developers.google.com/search/updates',
          effort: 'low',
          impact: 'low',
        }
      )
    )
  }

  // ── STRUCTURED DATA: VideoObject ────────────────────────────────────────────
  const videoCount = $(
    'iframe[src*="youtube"], iframe[src*="vimeo"], video'
  ).length
  if (videoCount > 0) {
    if (!structured.types.includes('VideoObject')) {
      checks.push(
        check(
          'video-schema',
          'Video schema',
          'structured-data',
          'warning',
          `${videoCount} video(s), no schema`,
          'Video content without VideoObject schema',
          'VideoObject markup tells Google the title, thumbnail and upload date of a video, which it needs before the page can appear in video results. It only applies when the video is the main content of the page.',
          'Add VideoObject JSON-LD with name, thumbnailUrl and uploadDate on pages where a video is the main content.',
          {
            snippet:
              '<script type="application/ld+json">\n{\n  "@context": "https://schema.org",\n  "@type": "VideoObject",\n  "name": "Video title",\n  "description": "Video description",\n  "thumbnailUrl": "https://example.com/thumb.jpg",\n  "uploadDate": "2026-01-15",\n  "duration": "PT5M30S",\n  "contentUrl": "https://example.com/video.mp4"\n}\n</script>',
            reference:
              'https://developers.google.com/search/docs/appearance/structured-data/video',
            effort: 'medium',
            impact: 'low',
          }
        )
      )
    } else {
      checks.push(
        check(
          'video-schema',
          'Video schema',
          'structured-data',
          'good',
          `${videoCount} video(s) with schema`,
          'VideoObject schema present',
          'VideoObject markup gives Google the details it needs to list the video.',
          'Keep name, thumbnailUrl and uploadDate accurate; add duration and contentUrl or embedUrl when available.'
        )
      )
    }
  }

  const schemaFacts: PageSchemaFacts | undefined =
    structured.blocks > 0 || structured.hasMicrodata || structured.hasRdfa
      ? {
          types: (rootTypes.length > 0
            ? rootTypes
            : structured.types.length > 0
              ? structured.types
              : structured.microdataTypes
          ).slice(0, 20),
          eligible: validation.eligibleFeatures,
          issues: [...validation.errors, ...validation.warnings]
            .slice(0, 15)
            .map((i) => ({
              type: i.type,
              severity: isRatingGate(i) ? ('warning' as const) : i.severity,
              property: i.property,
              message: isRatingGate(i)
                ? `${i.message}. Only add ratings that real users left and that are shown on the page`
                : i.message,
            })),
        }
      : undefined

  // ── LINKS: Internal ────────────────────────────────────────────────────────
  const allLinks = $('a[href]')
  let internalCount = 0,
    externalCount = 0
  let genericAnchors = 0,
    brokenAnchors = 0,
    unsafeExternal = 0
  const outboundLinks: string[] = []
  const linkByTarget = new Map<string, PageLink>()
  const externalTargets = new Set<string>()
  const genericAnchorWords = new Set([
    'click here',
    'here',
    'read more',
    'learn more',
    'this',
    'link',
    'more',
    'page',
    'continue',
  ])
  // Relative hrefs resolve against <base href> when present, else the page URL.
  const linkBase =
    absoluteUrl($('base[href]').first().attr('href') ?? '', baseUrl) || baseUrl

  allLinks.each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim()
    const rel = ($(el).attr('rel') ?? '').toLowerCase()
    const anchorRaw =
      $(el).text().replace(/\s+/g, ' ').trim() ||
      ($(el).attr('aria-label') ?? '').trim() ||
      ($(el).find('img[alt]').first().attr('alt') ?? '').trim()
    const anchorText = anchorRaw.toLowerCase()

    if (!href || /^(mailto|tel|sms|data|blob):/i.test(href)) return
    if (href === '#' || /^javascript:/i.test(href)) {
      brokenAnchors++
      return
    }
    if (href.startsWith('#')) return
    if (genericAnchorWords.has(anchorText)) genericAnchors++

    try {
      const u = new URL(href, linkBase)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return
      const uHost = u.hostname.replace(/^www\./, '')
      const dHost = domainUrl.hostname.replace(/^www\./, '')
      u.hash = ''

      if (uHost === dHost) {
        internalCount++
        outboundLinks.push(u.href)
        if (!linkByTarget.has(u.href)) {
          const link: PageLink = { to: u.href, anchor: clipText(anchorRaw, 120) }
          if (/\bnofollow\b/.test(rel)) link.nofollow = true
          linkByTarget.set(u.href, link)
        }
      } else {
        externalCount++
        externalTargets.add(u.href)
        const opensNewTab = $(el).attr('target') === '_blank'
        if (
          opensNewTab &&
          !rel.includes('noopener') &&
          !rel.includes('noreferrer')
        ) {
          unsafeExternal++
        }
      }
    } catch {
      /* malformed href — skip */
    }
  })

  if (internalCount === 0 && path !== '/') {
    checks.push(
      check(
        'internal-links',
        'Internal links',
        'links',
        'warning',
        '0 internal links',
        'No internal links found on this page',
        'A page with no links out to the rest of the site is a dead end: visitors have nowhere to go next and crawlers find nothing new from it.',
        'Link to the most relevant related pages from the body copy, using anchor text that says what the destination is.',
        {
          snippet:
            '<a href="/related-page">Descriptive name of the linked page</a>',
          effort: 'medium',
          impact: 'medium',
        }
      )
    )
  } else if (internalCount < 3 && wordCount > 300) {
    checks.push(
      check(
        'internal-links',
        'Internal links',
        'links',
        'warning',
        `${internalCount} link${internalCount === 1 ? '' : 's'}`,
        `Only ${internalCount} internal link(s) for a content-rich page`,
        'Long pages with few internal links leave readers without a next step and give crawlers fewer paths to related content.',
        'Link to related pages where the copy mentions them. There is no target number; add links where they help a reader.',
        { effort: 'low', impact: 'medium' }
      )
    )
  } else {
    checks.push(
      check(
        'internal-links',
        'Internal links',
        'links',
        'good',
        `${internalCount} links`,
        'Internal linking looks healthy',
        'Internal links help visitors and crawlers reach related pages.',
        'Keep anchor text descriptive. Avoid generic "click here" anchors.'
      )
    )
  }

  // ── LINKS: Anchor Text Quality ─────────────────────────────────────────────
  if (genericAnchors > 2) {
    checks.push(
      check(
        'anchor-text',
        'Anchor text quality',
        'links',
        'warning',
        `${genericAnchors} generic anchor${genericAnchors > 1 ? 's' : ''}`,
        `${genericAnchors} link(s) use generic anchor text`,
        'Anchor text is how search engines and screen-reader users learn what a link leads to. "Click here" and "read more" say nothing about the destination.',
        'Replace generic anchors with a short description of the destination page.',
        {
          snippet:
            '<!-- ✗ Generic -->\n<a href="/seo-guide">Click here</a>\n\n<!-- ✓ Descriptive -->\n<a href="/seo-guide">How to run a technical SEO audit</a>',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  } else {
    checks.push(
      check(
        'anchor-text',
        'Anchor text quality',
        'links',
        'good',
        genericAnchors === 0 ? 'All descriptive' : `${genericAnchors} generic`,
        'Anchor text quality is good',
        'Descriptive anchor text tells readers and search engines what the linked page is about.',
        'Write anchors for people first; describe the destination in a few words.'
      )
    )
  }

  // ── LINKS: External Security ───────────────────────────────────────────────
  if (unsafeExternal > 0) {
    checks.push(
      check(
        'external-link-security',
        'External link security',
        'links',
        'warning',
        `${unsafeExternal} / ${externalCount} unsafe`,
        `${unsafeExternal} external link(s) missing rel="noopener"`,
        'External links opening in new tabs without rel="noopener noreferrer" expose users to reverse tabnapping — a vulnerability where the linked page can manipulate the originating tab.',
        'Add rel="noopener noreferrer" to all external links that open in a new tab.',
        {
          snippet:
            '<a href="https://external.com" target="_blank" rel="noopener noreferrer">\n  External link\n</a>',
          effort: 'low',
          impact: 'low',
        }
      )
    )
  } else if (externalCount > 0) {
    checks.push(
      check(
        'external-link-security',
        'External link security',
        'links',
        'good',
        `${externalCount} external links`,
        'External links use correct security rel attributes',
        'noopener/noreferrer protects users from reverse tabnapping.',
        'Link to authoritative sources to support E-E-A-T signals for your domain.'
      )
    )
  }

  // ── LINKS: Placeholder Anchors ─────────────────────────────────────────────
  if (brokenAnchors > 2) {
    checks.push(
      check(
        'placeholder-links',
        'Placeholder links',
        'links',
        'warning',
        `${brokenAnchors} placeholder link${brokenAnchors > 1 ? 's' : ''}`,
        `${brokenAnchors} link(s) use href="#" or javascript:void`,
        'Placeholder links frustrate users and waste crawl budget on non-functional anchor elements.',
        'Replace with real href values or use <button> elements for JavaScript-triggered actions.',
        {
          snippet:
            '<!-- ✗ Placeholder -->\n<a href="#">Open dialog</a>\n\n<!-- ✓ Use a button -->\n<button type="button" onClick={handleOpen}>Open dialog</button>',
          effort: 'low',
          impact: 'low',
        }
      )
    )
  }

  // ── SECURITY: Mixed Content ────────────────────────────────────────────────
  if (url.protocol === 'https:') {
    const insecureActive = $(
      'script[src^="http://"], iframe[src^="http://"], link[rel="stylesheet"][href^="http://"]'
    ).length
    const insecurePassive = $(
      'img[src^="http://"], video[src^="http://"], audio[src^="http://"], source[src^="http://"]'
    ).length
    if (insecureActive > 0) {
      checks.push(
        check(
          'mixed-content',
          'Mixed content',
          'security',
          'critical',
          `${insecureActive} blocked resource(s)`,
          `${insecureActive} script, stylesheet, or iframe loaded over http://`,
          'Browsers block insecure scripts, stylesheets, and iframes on an HTTPS page, so whatever they provide silently fails to load.',
          'Load every resource over https://. If the host has no HTTPS version, self-host the file or replace it.',
          {
            snippet:
              '<!-- Before -->\n<script src="http://cdn.example.com/app.js"></script>\n\n<!-- After -->\n<script src="https://cdn.example.com/app.js"></script>',
            reference: 'https://web.dev/articles/what-is-mixed-content',
            effort: 'low',
            impact: 'high',
          }
        )
      )
    } else if (insecurePassive > 0) {
      checks.push(
        check(
          'mixed-content',
          'Mixed content',
          'security',
          'warning',
          `${insecurePassive} insecure media URL(s)`,
          `${insecurePassive} image, video, or audio URL uses http://`,
          'Browsers try to upgrade insecure media to HTTPS and drop it when that fails, which shows as a broken image or player.',
          'Change each media URL to https://.',
          {
            reference: 'https://web.dev/articles/what-is-mixed-content',
            effort: 'low',
            impact: 'medium',
          }
        )
      )
    } else {
      checks.push(
        check(
          'mixed-content',
          'Mixed content',
          'security',
          'good',
          'None',
          'No http:// subresources in the HTML',
          'An HTTPS page that loads only HTTPS resources is fully secure.',
          'Keep new embeds and scripts on https://.'
        )
      )
    }
  }

  // ── TECHNICAL: Meta Refresh ────────────────────────────────────────────────
  const metaRefresh =
    $('meta[http-equiv]')
      .filter(
        (_, el) => ($(el).attr('http-equiv') ?? '').toLowerCase() === 'refresh'
      )
      .first()
      .attr('content') ?? ''
  if (/url\s*=/i.test(metaRefresh)) {
    checks.push(
      check(
        'meta-refresh',
        'Meta refresh redirect',
        'technical',
        'warning',
        clipText(metaRefresh, 60),
        'Page redirects with a meta refresh tag',
        'Search engines follow meta refresh redirects, but they are slower for visitors and a weaker signal than a server redirect.',
        'Replace the meta refresh with a 301 or 308 server redirect.',
        {
          snippet:
            '// next.config.ts\nasync redirects() {\n  return [{ source: "/old", destination: "/new", permanent: true }]\n}',
          reference:
            'https://developers.google.com/search/docs/crawling-indexing/301-redirects',
          effort: 'low',
          impact: 'medium',
        }
      )
    )
  }

  // ── TECHNICAL: Favicon ─────────────────────────────────────────────────────
  const faviconLinks = $(
    'link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="shortcut icon"]'
  )
  const hasModernFavicon =
    faviconLinks.filter((_, el) => {
      const href = $(el).attr('href') ?? ''
      return (
        /\.(png|svg)$/i.test(href) || $(el).attr('rel') === 'apple-touch-icon'
      )
    }).length > 0

  if (faviconLinks.length === 0) {
    checks.push(
      check(
        'favicon',
        'Favicon',
        'technical',
        'warning',
        'Missing',
        'No favicon link tags found',
        'Favicons appear in browser tabs, bookmarks, search results on some devices, and PWA home screens. Missing them signals an unpolished site.',
        'Add a complete multi-format favicon setup.',
        {
          snippet:
            '<link rel="icon" href="/favicon.ico" sizes="32x32">\n<link rel="icon" href="/icon.svg" type="image/svg+xml">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n<link rel="manifest" href="/manifest.webmanifest">',
          effort: 'low',
          impact: 'low',
        }
      )
    )
  } else if (!hasModernFavicon) {
    checks.push(
      check(
        'favicon',
        'Favicon',
        'technical',
        'warning',
        'Legacy ICO only',
        'Only legacy .ico favicon — no SVG or PNG',
        'High-DPI screens and Apple devices require SVG or 180×180 PNG favicons for crisp display.',
        'Add an SVG favicon for modern browsers and an Apple touch icon.',
        {
          snippet:
            '<link rel="icon" href="/icon.svg" type="image/svg+xml">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
          effort: 'low',
          impact: 'low',
        }
      )
    )
  } else {
    checks.push(
      check(
        'favicon',
        'Favicon',
        'technical',
        'good',
        'Modern formats',
        'Favicon configured with modern formats',
        'SVG and PNG favicons display crisply across all screen densities and devices.',
        'Add a web app manifest for PWA home screen icon support.'
      )
    )
  }

  return {
    url: urlStr,
    path,
    checks,
    outboundLinks: [...new Set(outboundLinks)],
    links: [...linkByTarget.values()],
    externalLinks: [...externalTargets],
    meta: snapshotFromParsed({
      url: urlStr,
      path,
      title,
      description: desc,
      canonical: resolvedCanonical,
      h1: h1Text,
    }),
    facts: {
      noindex,
      nofollow,
      canonical: resolvedCanonical,
      title,
      description: desc,
      h1: h1Text,
      wordCount,
      simhash: textFingerprint,
      lang: htmlLang.trim(),
      hreflang,
      images: imgCount,
      imagesMissingAlt: missingAlt,
      schema: schemaFacts,
      social: socialFacts,
    },
  }
}
