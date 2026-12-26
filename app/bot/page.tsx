import type { Metadata } from 'next'
import Link from 'next/link'
import { PageHero } from '@/components/page-shell'
import { SiteFooter, SiteHeader } from '@/components/site-chrome'
import { CRAWLER_USER_AGENT } from '@/lib/scanner'

export const metadata: Metadata = {
  title: 'SeoBoostBot crawler',
  description:
    'What SeoBoostBot is, why it visited your site, how fast it crawls, and how to slow it down or block it with robots.txt.',
  alternates: { canonical: '/bot' },
}

const BLOCK_RULE = `User-agent: SeoBoostBot
Disallow: /`

const PARTIAL_RULE = `User-agent: SeoBoostBot
Disallow: /checkout/
Disallow: /account/`

function Code({ children }: { children: string }) {
  return (
    <pre className="ink mt-4 overflow-x-auto rounded-2xl p-5 font-mono text-[13px] leading-relaxed text-white/85">
      <code>{children}</code>
    </pre>
  )
}

function Part({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <section className="py-8 first:pt-0 last:pb-0">
      <h2 className="font-display text-2xl">{title}</h2>
      <div className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
        {children}
      </div>
    </section>
  )
}

const inlineCode =
  'rounded-md bg-muted px-1.5 py-0.5 font-mono text-[13px] text-foreground'
const textLink =
  'font-medium text-primary underline-offset-4 hover:underline'

export default function BotPage() {
  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-background text-foreground">
      <SiteHeader overlay />
      <main id="main-content" className="flex-1">
        <PageHero
          overlap
          width="max-w-4xl"
          crumbs={[{ label: 'Home', href: '/' }, { label: 'Crawler' }]}
          title="SeoBoostBot"
          intro="SeoBoostBot is the crawler behind SeoBoost site audits. If it shows up in your logs, someone asked for a technical SEO audit of your site, most often the site's owner or the agency working on it."
        />

        <article className="relative z-10 -mt-24 pb-24 sm:-mt-32 sm:pb-32">
          <div className="container mx-auto max-w-4xl px-4 sm:px-6">
            <div className="bento divide-y divide-border p-6 sm:p-12">
              <Part title="How to recognise it">
                <p>Every request carries this user agent:</p>
                <Code>{CRAWLER_USER_AGENT}</Code>
              </Part>

              <Part title="What it does">
                <ul className="list-disc space-y-2.5 pl-5 marker:text-primary/50">
                  <li>
                    Reads robots.txt first and follows it. Rules for{' '}
                    <code className={inlineCode}>SeoBoostBot</code> take
                    priority over rules for{' '}
                    <code className={inlineCode}>*</code>.
                  </li>
                  <li>
                    Fetches the homepage, the XML sitemap and pages linked from
                    them, on one site per audit, up to 50 or 500 URLs depending
                    on the plan.
                  </li>
                  <li>
                    Makes at most four requests at a time. It drops to one at a
                    time, about a second apart, if the server answers 429 or
                    503 or if robots.txt sets a Crawl-delay.
                  </li>
                  <li>
                    Only reads. It does not submit forms, log in or run
                    JavaScript, and it stays on the audited site, apart from a
                    HEAD or GET status check on a small sample of outbound
                    links.
                  </li>
                  <li>
                    Runs when someone starts an audit. There is no background
                    schedule and no search index: pages are read to produce one
                    report for that person.
                  </li>
                </ul>
              </Part>

              <Part title="Blocking it">
                <p>
                  Add this to robots.txt to keep SeoBoostBot off the whole
                  site:
                </p>
                <Code>{BLOCK_RULE}</Code>
                <p className="mt-5">Or keep it out of particular sections:</p>
                <Code>{PARTIAL_RULE}</Code>
                <p className="mt-5">
                  The change takes effect on the next audit. Blocked URLs are
                  listed in the report as skipped, and are never fetched.
                </p>
              </Part>

              <Part title="Something wrong?">
                <p>
                  If the crawler is misbehaving on your site, write to{' '}
                  <a href="mailto:hello@seoboost.app" className={textLink}>
                    hello@seoboost.app
                  </a>{' '}
                  with the affected hostname and a few log lines. To see what
                  an audit produces, open the{' '}
                  <Link href="/sample-report" className={textLink}>
                    sample report
                  </Link>
                  .
                </p>
              </Part>
            </div>
          </div>
        </article>
      </main>
      <SiteFooter />
    </div>
  )
}
