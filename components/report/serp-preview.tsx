import type { PageFacts } from '@/lib/report-types'
import { hostOf, serpBreadcrumb, truncateForSerp } from '@/lib/report-view'

/** How the page is likely to appear as a Google result. */
export function SerpPreview({
  url,
  facts,
}: {
  url: string
  facts: Pick<PageFacts, 'title' | 'h1' | 'description'>
}) {
  const title = facts.title || facts.h1
  const titleCut = title ? truncateForSerp(title, 'title') : ''
  const description = facts.description
    ? truncateForSerp(facts.description, 'description')
    : ''
  return (
    <div>
      <div className="rounded-2xl border border-border bg-white p-4">
        <p className="flex items-center gap-2 text-xs text-[#4d5156]">
          <span className="flex size-6 items-center justify-center rounded-full bg-[#f1f3f4] text-[10px] font-medium uppercase text-[#5f6368]">
            {hostOf(url)
              .replace(/^www\./, '')
              .charAt(0)}
          </span>
          <span className="min-w-0 truncate">{serpBreadcrumb(url)}</span>
        </p>
        <p className="mt-1.5 text-lg leading-snug text-[#1a0dab]">
          {titleCut || (
            <span className="italic text-[#70757a]">
              No title. Google will write its own.
            </span>
          )}
        </p>
        <p className="mt-1 text-sm leading-relaxed text-[#4d5156]">
          {description || (
            <span className="italic text-[#70757a]">
              No meta description. Google will pick a passage from the page.
            </span>
          )}
        </p>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        An approximation. Google can rewrite titles and snippets to fit the
        search.
        {facts.title && ` Title ${facts.title.length} characters`}
        {facts.title && facts.description && ','}
        {facts.description &&
          ` description ${facts.description.length} characters`}
        {(facts.title || facts.description) && '.'}
      </p>
    </div>
  )
}
