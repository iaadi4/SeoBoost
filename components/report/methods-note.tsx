import { SCANNER_CHECK_COUNT } from '@/lib/claims'

/** What the audit does and does not measure. Shown under every report. */
export function MethodsNote({
  hasFieldData = false,
}: {
  hasFieldData?: boolean
}) {
  return (
    <footer className="mt-12 border-t border-border pt-6 text-sm leading-relaxed text-muted-foreground">
      <h2 className="mb-2 font-medium text-foreground">How this audit works</h2>
      <div className="max-w-prose space-y-2">
        <p>
          The crawler starts at the homepage and the XML sitemap, follows
          internal links, and reads the HTML each URL returns. It runs up to{' '}
          {SCANNER_CHECK_COUNT} checks, then builds the link graph to find
          broken links, orphan pages and click depth. It obeys robots.txt and
          does not run JavaScript, so content that only appears after scripts
          load is not seen.
        </p>
        <p>
          The score is a weighted pass rate: each check counts by how much it
          affects search visibility and by the share of pages that pass it. It
          is a measure of technical health, not a prediction of rankings.{' '}
          {hasFieldData
            ? 'Core Web Vitals come from Google PageSpeed Insights.'
            : 'Core Web Vitals were not measured in this scan.'}{' '}
          AI search checks report whether crawlers are allowed in and can read
          the page; nothing here measures how often a site is cited.
        </p>
      </div>
    </footer>
  )
}
