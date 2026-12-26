# SeoBoost

A technical SEO site audit. It crawls a site, builds the internal link graph, runs its checks on every page, and produces a report you can act on: issues by severity, every crawled URL, broken links and orphan pages, per-page details, and what changed since the last scan.

Built with Next.js (App Router), Prisma on Postgres, Supabase Auth and DodoPayments.

## What a scan does

1. **Resolves the site.** The URL is checked against private and internal address ranges, then the homepage is fetched. If it redirects to another origin (for example `example.com` to `www.example.com`), that origin is the one crawled.
2. **Reads robots.txt and the sitemap.** Sitemaps are found through `Sitemap:` lines, the usual paths and sitemap index files. robots.txt is obeyed with an RFC 9309 matcher, using the rules for `SeoBoostBot` when present.
3. **Crawls.** Starting from the homepage and sitemap URLs, it follows internal links up to the plan limit (50 URLs on Hobby, 500 on Pro), four requests at a time, dropping to one at a time if the server answers 429 or 503 or if robots.txt sets a Crawl-delay. Pages are read as HTML; JavaScript is not run.
4. **Records every URL**, not only the ones that return a page: redirects (with their target), errors, non-HTML responses and URLs blocked by robots.txt each get a row.
5. **Analyses the crawl as a whole**: link graph, sitemap against what was crawled, duplicate titles and near-duplicate content, hreflang return links, canonical targets.
6. **Optionally measures speed.** With `PAGESPEED_API_KEY` set, the homepage is sent to Google PageSpeed Insights for Core Web Vitals (real-user data when Google has it) and a Lighthouse lab run.
7. **Scores and stores the report.**

A scan keeps running after the browser tab is closed: the work happens in the request's `after()` phase and hands itself to a fresh invocation before the function time limit.

## What it checks

| Area | Examples |
| :-- | :-- |
| Crawling and indexing | HTTP status, redirect chains, soft 404s, noindex, robots.txt blocks, canonical targets |
| Site setup | robots.txt, XML sitemap, HTTP to HTTPS and www redirects |
| Links | Broken internal links with the page they sit on, links to redirects, orphan pages, click depth, a sample of outbound links |
| Sitemap | Listed URLs that redirect, error or are noindex; indexable pages left out; `lastmod` that carries no information |
| Titles and meta | Title, description, their length, canonical, hreflang and its return links, duplicates across pages |
| Content | H1, heading order, thin pages, near-duplicate pages |
| Structured data | JSON-LD parsed and validated against the properties Google requires for each rich result type |
| Social previews | Open Graph and Twitter card tags |
| Performance | HTML size, compression, caching, render-blocking resources, lazy loading; Core Web Vitals when PageSpeed is configured |
| Images | Alt text, declared dimensions |
| Accessibility | `lang`, landmarks, form labels, skip link |
| Security | HTTPS, HSTS, mixed content, security headers |
| AI search | Whether AI crawlers are allowed in and whether the page's text is readable without JavaScript |

The full list of check ids is in `lib/claims.ts`, and a test fails if the scanner emits an id that is not listed there.

## Scoring

The score is a weighted pass rate, not a count of deductions.

- Every check has a weight from 0 to 10 (`CHECK_WEIGHTS` in `lib/scoring.ts`). A missing title weighs 10; a title that is a little long weighs 2.
- A passing check earns full credit, a warning half, a failure none.
- A page-level check contributes the share of pages that pass it, so one bad page among five hundred moves the score less than the same problem on every page.
- The site score is the weighted mean, from 0 to 100. Grades: A from 90, B from 80, C from 70, D from 60, F below.
- A few conditions cap the score whatever else passes: the homepage cannot be fetched, the homepage is noindex or blocked, robots.txt blocks the whole site, the site is not on HTTPS, or no crawled page can be indexed.

Each finding is shown as an **error**, **warning** or **notice** depending on its status and weight. Pages that are deliberately kept out of the index (noindex on a login page, for example) are not marked down for missing search-appearance tags.

## The report

- **Overview**: a plain-language verdict, what to fix first, score by area, what was crawled, and the change since the previous scan of the same site.
- **Issues**: every failing check with why it matters, how to fix it and the affected URLs.
- **Pages**: every crawled URL with status, indexability, depth, inlinks and issue counts. Opening one shows its search result preview, failing checks, structured data, and the pages linking to it.
- **Links**: click-depth distribution, most-linked pages, broken links, links to redirects, orphan pages.
- **Performance**: Core Web Vitals and the lab run, when collected.

Reports can be exported as CSV (issues, pages, links) or JSON, printed to PDF, copied as a fix prompt for a coding assistant, and shared through a read-only link at `/r/<token>` that the owner can turn off.

`/sample-report` shows a real report built from the bundled scan in `data/sample-report/`.

The product pictures on the landing page and the sign-in screens (`public/shots/`) are screenshots of that page, not drawings. After changing the report UI or the sample scan, take them again with the app running:

```bash
node scripts/capture-marketing-shots.mjs http://localhost:3000
```

## Running it locally

```bash
pnpm install
pnpm dev
```

Environment variables (in `.env`):

| Variable | Needed for |
| :-- | :-- |
| `DATABASE_URL` | Postgres connection used by the app |
| `DIRECT_URL` | Postgres connection used by Prisma migrations |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Sign-in |
| `DODO_PAYMENTS_API_KEY`, `DODO_PAYMENTS_WEBHOOK_SECRET`, `NEXT_PUBLIC_DODO_PRODUCT_ID` | Billing |
| `NEXT_PUBLIC_APP_URL` | Canonical origin in metadata (optional) |
| `PAGESPEED_API_KEY` | Core Web Vitals in reports (optional) |

Without `PAGESPEED_API_KEY` the scan skips the speed measurement, the Performance tab is not shown, and the pricing table leaves the Core Web Vitals row out. Google rejects unauthenticated PageSpeed requests from servers, so a key is needed in practice. One can be created in Google Cloud under "PageSpeed Insights API".

### Database

```bash
pnpm exec prisma migrate deploy
```

The migration `20261226120000_scan_pages_and_report_summary` adds the `ScanPage` table (one row per crawled URL), summary columns and the share token on `DomainReport`, and a scan counter on `User`. It only adds things, and it must be applied before deploying code from this version, because the app reads the new columns.

Reports created before this version are still readable; they open in the earlier layout with a note suggesting a rescan.

## The crawler

Requests identify themselves as:

```
SeoBoostBot/3.0 (+https://boost-seo.vercel.app/bot)
```

`/bot` explains the crawler to site owners and how to block it. Requests to private, loopback and link-local addresses are refused, including after redirects (`lib/url-safety.ts`).

## Project layout

| Path | What lives there |
| :-- | :-- |
| `lib/scanner.ts` | Crawl session, ticks, final report assembly |
| `lib/page-analysis.ts` | Per-page checks |
| `lib/domain-checks.ts` | robots.txt, sitemap discovery, HTTPS and host redirects, security headers |
| `lib/link-graph.ts`, `lib/site-checks.ts`, `lib/cross-page.ts` | Whole-crawl analysis |
| `lib/structured-data.ts` | JSON-LD parsing and rich-result validation |
| `lib/cwv.ts` | PageSpeed Insights |
| `lib/scoring.ts` | Weights, tiers, grades, score caps |
| `lib/scan-job.ts` | Background runner, page storage, handover between invocations |
| `lib/report-*.ts` | Storage format, access rules, export, comparison, view helpers |
| `components/report/` | The report interface |
| `lib/claims.ts` | Check inventory and the pricing feature table, kept honest by `tests/claims/` |

## Tests

```bash
pnpm test        # unit tests (vitest)
pnpm run check   # eslint and tsc
pnpm test:e2e    # Playwright checks of the public pages' HTML
```
