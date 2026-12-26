import { Check, ChevronRight } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { CheckExplorer } from '@/components/marketing/check-explorer'
import { ScanUrlForm } from '@/components/marketing/scan-url-form'
import { BrowserFrame, Shot } from '@/components/marketing/shot'
import {
  ClosingCta,
  InkBackdrop,
  SectionHeading,
} from '@/components/page-shell'
import { SiteFooter, SiteHeader } from '@/components/site-chrome'
import {
  HOBBY_BULLETS,
  PRO_BULLETS,
  SCANNER_CATEGORY_COUNT,
  SCANNER_CHECK_COUNT,
} from '@/lib/claims'
import {
  FREE_SCAN_LIMIT,
  HOBBY_MAX_PAGES,
  PRO_MAX_PAGES,
} from '@/lib/crawl-limits'
import { JsonLd, softwareApplicationJsonLd } from '@/lib/json-ld'
import { sampleDigest } from '@/lib/sample-digest'
import { SITE_ORIGIN } from '@/lib/site'
import { cn } from '@/lib/utils'
import coverageShot from '@/public/shots/coverage.png'
import issueShot from '@/public/shots/issue.png'
import linksDepthShot from '@/public/shots/links-depth.png'
import linksTotalsShot from '@/public/shots/links-totals.png'
import overviewShot from '@/public/shots/overview.png'
import pageDetailShot from '@/public/shots/page-detail.png'
import pagesShot from '@/public/shots/pages.png'
import scoreShot from '@/public/shots/score.png'
import { isSignedIn } from '@/utils/supabase/signed-in'

function HomeJsonLd() {
  return (
    <JsonLd
      data={softwareApplicationJsonLd(
        `HTML technical SEO audits: up to ${HOBBY_MAX_PAGES} pages on Hobby or ${PRO_MAX_PAGES} on Pro, ${SCANNER_CHECK_COUNT} checks across ${SCANNER_CATEGORY_COUNT} categories, A–F health score and a fix list.`
      )}
    />
  )
}

/** How a screenshot sits on its panel: a soft edge and a shadow, no frame. */
const SHOT =
  'shadow-[0_30px_70px_-28px_rgb(22_20_90/0.45),0_0_0_1px_rgb(22_20_90/0.07)]'

/**
 * One feature: what it is in a sentence, then a real screenshot of that part
 * of the report. The picture is drawn near full size and runs off the edge
 * of the panel instead of being shrunk until it cannot be read.
 */
function Feature({
  title,
  body,
  children,
  className,
  tone = 'light',
}: {
  title: string
  body: string
  children: React.ReactNode
  className?: string
  tone?: 'light' | 'dark'
}) {
  return (
    <article
      className={cn(
        'relative isolate flex min-w-0 flex-col overflow-hidden rounded-[1.75rem] lg:h-[35rem]',
        tone === 'dark'
          ? 'ink'
          : 'border border-[#e3e4f2] bg-[linear-gradient(165deg,#e9eaff_0%,#f1f2fb_38%,#f8f8fc_100%)]',
        className
      )}
    >
      {tone === 'dark' && <InkBackdrop />}
      <div className="px-6 pt-7 sm:px-9 sm:pt-9">
        <h3
          className={cn(
            'font-display text-xl sm:text-2xl',
            tone === 'dark' && 'text-white'
          )}
        >
          {title}
        </h3>
        <p
          className={cn(
            'mt-2 max-w-md text-[15px] leading-relaxed',
            tone === 'dark' ? 'text-white/65' : 'text-muted-foreground'
          )}
        >
          {body}
        </p>
      </div>
      <div className="relative mt-8 h-80 min-h-0 sm:h-96 lg:h-auto lg:flex-1">
        {children}
      </div>
    </article>
  )
}

const ANSWERS: { question: string; answer: React.ReactNode }[] = [
  {
    question: 'Does it run JavaScript?',
    answer:
      'No. It reads the HTML your server sends, before any script runs. If a page only gets its content from JavaScript, the report shows it as thin, which is worth knowing: that is also what a crawler gets on its first pass.',
  },
  {
    question: 'How much of my site does it crawl?',
    answer: `Up to ${HOBBY_MAX_PAGES} pages per scan on Hobby and ${PRO_MAX_PAGES} on Pro, starting from the homepage and the sitemap. If the crawl reaches the limit before it runs out of URLs, the report says so and tells you how many it found.`,
  },
  {
    question: 'Will the crawl put load on my server?',
    answer: (
      <>
        It makes at most four requests at a time, slows to one if your server
        answers 429 or 503 or sets a Crawl-delay, and never fetches a URL that
        robots.txt disallows.{' '}
        <Link
          href="/bot"
          className="text-primary underline-offset-4 hover:underline"
        >
          How the crawler behaves
        </Link>
        .
      </>
    ),
  },
  {
    question: 'Is the score a prediction of my rankings?',
    answer:
      'No. It is a weighted pass rate: checks that affect crawling and indexing count most, and a site that cannot be indexed is capped however clean the rest is. The AI search checks are heuristics on robots rules and snippet controls, not a GEO score.',
  },
  {
    question: 'Does it track keywords or backlinks?',
    answer:
      'No. SeoBoost is a technical audit of your own site: what can be crawled, what can be indexed, how pages link to each other and how they are marked up.',
  },
  {
    question: 'Who can see my report?',
    answer:
      'Only you. You can create a read-only link for a client or a developer, and switch it off again whenever you like.',
  },
]

const EXTRAS = [
  {
    title: 'See what changed',
    body: 'Each scan lists what was fixed and what is new since the last one.',
  },
  {
    title: 'Share it or export it',
    body: 'A read-only link for a client, or CSV and JSON for your own tools.',
  },
  {
    title: 'Scans finish without you',
    body: 'Close the tab. The report will be on your dashboard.',
  },
]

const STEPS = [
  {
    title: 'Enter your domain',
    body: 'Create a free account and paste the address. That is the whole setup.',
  },
  {
    title: 'SeoBoostBot crawls it',
    body: `It reads robots.txt and your sitemap, then follows internal links, up to ${HOBBY_MAX_PAGES} URLs on Hobby or ${PRO_MAX_PAGES} on Pro.`,
  },
  {
    title: 'Work through the report',
    body: 'Start with the errors. Scan again after you ship fixes to see what was resolved and what is new.',
  },
]

export default async function Home() {
  const signedIn = await isSignedIn()

  const digest = sampleDigest()
  const sampleAddress = `${new URL(SITE_ORIGIN).host}/sample-report`
  const formHint = signedIn
    ? 'Starts a scan on your account.'
    : `Free for ${FREE_SCAN_LIMIT} audits. No credit card.`

  const stats = [
    { value: SCANNER_CHECK_COUNT, label: 'checks in every audit' },
    {
      value: SCANNER_CATEGORY_COUNT,
      label: 'areas, from indexing to security',
    },
    { value: PRO_MAX_PAGES, label: 'pages per crawl on Pro' },
    { value: 4, label: 'requests at a time, at most' },
  ]

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-background font-sans">
      <SiteHeader signedIn={signedIn} overlay />
      <HomeJsonLd />
      <main id="main-content" className="flex-1">
        {/* ── Hero ──────────────────────────────────────────────────────── */}
        <section
          data-ink
          className="ink relative isolate -mt-16 overflow-hidden pt-16"
        >
          <InkBackdrop />

          <div className="container mx-auto max-w-6xl px-4 pt-14 sm:px-6 sm:pt-24">
            <div className="mx-auto flex max-w-5xl flex-col items-center text-center">
              <Link
                href="/sample-report"
                className="rise group inline-flex items-center gap-2.5 rounded-full border border-white/15 bg-white/[0.06] py-1 pr-3 pl-1 text-sm text-white/80 backdrop-blur transition-colors hover:bg-white/10 hover:text-white"
              >
                <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-white">
                  Live sample
                </span>
                <span className="whitespace-nowrap">
                  See a real audit
                  <span className="hidden sm:inline">
                    {' '}
                    of a {digest.pagesScanned}-page shop
                  </span>
                </span>
                <ChevronRight
                  aria-hidden
                  className="size-4 transition-transform group-hover:translate-x-0.5"
                />
              </Link>

              <h1 className="rise rise-1 text-fade mt-7 text-balance font-display text-[2.6rem] leading-[1.05] tracking-[-0.032em] sm:text-6xl lg:text-[4.25rem]">
                Audit your whole site <br className="hidden lg:block" />
                the way a search engine reads it
              </h1>
              <p className="rise rise-1 mt-6 max-w-2xl text-lg leading-relaxed text-pretty text-white/65 sm:text-xl">
                SeoBoost crawls up to {PRO_MAX_PAGES} pages, runs{' '}
                {SCANNER_CHECK_COUNT} checks on what it finds and hands you a
                graded report: broken links, orphan pages, indexing problems,
                and what to fix first.
              </p>
              <ScanUrlForm
                signedIn={signedIn}
                tone="dark"
                className="rise rise-2 mt-10 text-center"
                hint={formHint}
              />
            </div>

            <div className="rise rise-3 relative mx-auto mt-14 max-w-5xl sm:mt-20">
              <div
                aria-hidden
                className="absolute -inset-x-24 -top-20 -z-10 h-[480px] rounded-[50%] bg-[conic-gradient(from_180deg_at_50%_50%,#5850ff,#8b5cf6,#38bdf8,#5850ff)] opacity-35 blur-[120px]"
              />
              {/* Phones get the score card at full size, not a tiny desktop. */}
              <Link
                href="/sample-report"
                aria-label={`Open the sample report for ${digest.host}`}
                className="bezel mx-auto block w-fit [mask-image:linear-gradient(to_bottom,#000_72%,transparent)] md:hidden"
              >
                <Shot
                  src={scoreShot}
                  width={320}
                  priority
                  alt={`The sample report for ${digest.host}: score ${digest.score} out of 100, grade ${digest.grade}, with ${digest.counts.error} errors and ${digest.counts.warning} warnings`}
                  className="rounded-[14px]"
                />
              </Link>
              <Link
                href="/sample-report"
                aria-label={`Open the sample report for ${digest.host}`}
                className="bezel hidden [mask-image:linear-gradient(to_bottom,#000_72%,transparent)] md:block"
              >
                <BrowserFrame address={sampleAddress}>
                  <div className="max-h-[640px] overflow-hidden lg:max-h-[720px]">
                    <Image
                      src={overviewShot}
                      alt={`The sample report for ${digest.host}: score ${digest.score} out of 100, grade ${digest.grade}, the issues to fix first and the score for each area`}
                      sizes="(min-width: 1024px) 1008px, 96vw"
                      quality={90}
                      placeholder="blur"
                      priority
                      className="block h-auto w-full"
                    />
                  </div>
                </BrowserFrame>
              </Link>
            </div>
          </div>

          <div className="relative border-t border-white/10 bg-[#06071b]/60 backdrop-blur">
            <dl className="container mx-auto grid max-w-6xl grid-cols-2 px-4 sm:px-6 lg:grid-cols-4">
              {stats.map((stat, index) => (
                <div
                  key={stat.label}
                  className={cn(
                    'px-2 py-8 sm:px-6 sm:py-10',
                    index % 2 === 1 && 'border-l border-white/10',
                    index > 1 && 'border-t border-white/10 lg:border-t-0',
                    index === 2 && 'lg:border-l lg:border-white/10'
                  )}
                >
                  <dd className="text-fade font-display text-4xl tabular-nums sm:text-5xl">
                    {stat.value}
                  </dd>
                  <dt className="mt-2 text-sm text-white/55">{stat.label}</dt>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* ── What one audit gives you ──────────────────────────────────── */}
        <section id="features" className="scroll-mt-20 py-24 sm:py-32">
          <div className="container mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading title="One crawl. Everything a search engine would notice.">
              These are screenshots of a real audit of {digest.host}, not
              illustrations. Your report has the same parts, about your site.
            </SectionHeading>

            <div className="mt-14 grid grid-cols-1 gap-5 lg:grid-cols-12">
              <Feature
                className="lg:col-span-7"
                title="Every issue comes with the fix"
                body="Each issue explains why it matters, shows the fix as code, and names every page it affects."
              >
                <Shot
                  src={issueShot}
                  width={800}
                  alt="An opened issue in the report, Mixed content: why it matters, how to fix it, a before and after code example, and the list of the 50 affected pages"
                  className={cn(SHOT, 'ml-6 rounded-tl-2xl sm:ml-9')}
                />
              </Feature>

              <Feature
                tone="dark"
                className="lg:col-span-5"
                title="A score you can explain"
                body="A weighted pass rate, not a mystery number. Problems that block crawling and indexing count the most."
              >
                <Shot
                  fluid
                  src={scoreShot}
                  width={360}
                  alt={`The score card from the report: ${digest.score} out of 100, grade ${digest.grade}, a one-line verdict and the counts of errors, warnings, notices and passed checks`}
                  className="mx-auto rounded-[20px] shadow-[0_30px_80px_-20px_rgb(88_80_255/0.7)]"
                  wrapClassName="px-6 sm:px-9"
                />
              </Feature>

              <Feature
                className="lg:col-span-5"
                title="The link graph, not just a link count"
                body="Broken links with the page they sit on, orphan pages, redirect hops, and how many clicks each page is from home."
              >
                <div className="mx-6 flex flex-col items-center gap-4 sm:mx-9">
                  <Shot
                    fluid
                    src={linksDepthShot}
                    width={400}
                    alt="The click depth chart from the report: 1 page at the homepage and 49 pages one click away"
                    className={cn(SHOT, 'rounded-[20px]')}
                  />
                  <Shot
                    fluid
                    src={linksTotalsShot}
                    width={400}
                    alt="Link totals from the report: 2,401 internal links, 0 broken, 0 to redirects, 0 orphan pages, deepest page 1 click from the homepage"
                    className={cn(SHOT, 'rounded-[20px]')}
                  />
                </div>
              </Feature>

              <Feature
                className="lg:col-span-7"
                title="Every URL the crawl touched"
                body="Redirects, errors and pages blocked by robots.txt are recorded, not skipped. Sort and filter by status, issues, depth or inbound links."
              >
                <Shot
                  src={pagesShot}
                  width={800}
                  alt="The pages table from the report: each crawled URL with its title, indexability, HTTP status, issue counts, score, depth, inbound links and word count"
                  className={cn(SHOT, 'ml-6 rounded-tl-[21px] sm:ml-9')}
                />
              </Feature>

              <Feature
                className="lg:col-span-6"
                title="Each page as a search result"
                body="Open any URL for its issues, tags and inbound links, and a preview built from its real title and description."
              >
                <Shot
                  fluid
                  src={pageDetailShot}
                  width={460}
                  alt="The details of one page in the report: its address, HTTP status and page score, how it would look in search results, and the issues found on it"
                  className={cn(SHOT, 'mx-auto rounded-t-2xl')}
                  wrapClassName="px-6 sm:px-9"
                />
              </Feature>

              <Feature
                className="lg:col-span-6"
                title="Honest about what it missed"
                body="When a crawl stops at the plan limit, the report says so and counts what is left."
              >
                <Shot
                  fluid
                  src={coverageShot}
                  width={400}
                  alt="The coverage panel from the report: all 50 crawled URLs indexable, with a note that the crawl stopped at the 50-URL limit with 531 more URLs found"
                  className={cn(SHOT, 'mx-auto rounded-[22px]')}
                  wrapClassName="px-6 sm:px-9"
                />
              </Feature>
            </div>

            <dl className="mt-14 grid grid-cols-1 gap-x-10 gap-y-8 sm:grid-cols-3">
              {EXTRAS.map((item) => (
                <div key={item.title} className="border-t border-border pt-5">
                  <dt className="font-semibold">{item.title}</dt>
                  <dd className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">
                    {item.body}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* ── The checks ────────────────────────────────────────────────── */}
        <section
          id="checks"
          data-ink
          className="ink relative isolate scroll-mt-16 overflow-hidden py-24 sm:py-32"
        >
          <InkBackdrop className="opacity-80" />
          <div className="container mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading
              tone="dark"
              title={`${SCANNER_CHECK_COUNT} checks across ${SCANNER_CATEGORY_COUNT} areas`}
            >
              Here is how the sample site did on the {digest.checksRun} checks
              that applied to it. Open a failed check to read the explanation
              your own report would give you.
            </SectionHeading>
            <div className="bezel mt-14">
              <CheckExplorer areas={digest.areas} />
            </div>
          </div>
        </section>

        {/* ── How it works ──────────────────────────────────────────────── */}
        <section className="py-24 sm:py-32">
          <div className="container mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading title="From domain to fix list in three steps">
              No snippet to install and no access to grant. An audit usually
              takes a minute or two.
            </SectionHeading>

            <ol className="mt-14 grid grid-cols-1 gap-x-10 gap-y-10 md:grid-cols-3">
              {STEPS.map((step, index) => (
                <li
                  key={step.title}
                  className="border-t border-foreground/15 pt-6"
                >
                  <p
                    aria-hidden
                    className="font-display text-5xl tracking-[-0.04em] text-primary/25 tabular-nums"
                  >
                    {index + 1}
                  </p>
                  <h3 className="mt-5 font-display text-xl">{step.title}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
                    {step.body}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ── Straight answers ──────────────────────────────────────────── */}
        <section className="border-y border-border bg-card py-24 sm:py-32">
          <div className="container mx-auto grid max-w-6xl grid-cols-1 gap-12 px-4 *:min-w-0 sm:px-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-20">
            <SectionHeading
              align="left"
              title="What it does, and what it does not"
            >
              A technical audit is one tool among several. These are the limits,
              stated up front.
            </SectionHeading>
            <div className="divide-y divide-border border-y border-border">
              {ANSWERS.map((item) => (
                <details key={item.question} className="group">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-[17px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/40 [&::-webkit-details-marker]:hidden">
                    {item.question}
                    <span
                      aria-hidden
                      className="relative size-4 shrink-0 text-muted-foreground transition-transform before:absolute before:inset-x-0 before:top-1/2 before:h-0.5 before:-translate-y-1/2 before:bg-current after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-current group-open:rotate-45"
                    />
                  </summary>
                  <p className="max-w-2xl pb-6 text-[15px] leading-relaxed text-muted-foreground">
                    {item.answer}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* ── Pricing in brief ──────────────────────────────────────────── */}
        <section id="pricing" className="scroll-mt-20 py-24 sm:py-32">
          <div className="container mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading title="Free to try. $9 a month when you need more.">
              Hobby gives you {FREE_SCAN_LIMIT} scans of up to {HOBBY_MAX_PAGES}{' '}
              pages. Pro crawls up to {PRO_MAX_PAGES} pages as often as you
              like.
            </SectionHeading>

            <div className="mx-auto mt-14 grid max-w-4xl grid-cols-1 items-start gap-5 md:grid-cols-2">
              <div className="bento flex flex-col p-7 sm:p-9">
                <h3 className="text-lg font-semibold">Hobby</h3>
                <p className="mt-4 flex items-baseline gap-2">
                  <span className="font-display text-6xl">$0</span>
                  <span className="text-muted-foreground">
                    for {FREE_SCAN_LIMIT} scans
                  </span>
                </p>
                <ul className="mt-8 mb-9 flex-1 space-y-3 text-[15px]">
                  {HOBBY_BULLETS.map((bullet) => (
                    <li key={bullet} className="flex gap-3">
                      <Check
                        className="mt-1 size-4 shrink-0 text-index"
                        aria-hidden
                      />
                      {bullet}
                    </li>
                  ))}
                </ul>
                <Link
                  href="/sign-up"
                  className="inline-flex h-12 items-center justify-center rounded-xl border border-input bg-card text-[15px] font-semibold transition-colors hover:bg-muted"
                >
                  Start free
                </Link>
              </div>

              <div className="ink relative isolate flex flex-col overflow-hidden rounded-3xl p-7 shadow-[0_30px_80px_-30px_rgb(72_64_255/0.7)] sm:p-9">
                <div
                  aria-hidden
                  className="absolute inset-0 -z-10 bg-[radial-gradient(80%_60%_at_80%_0%,rgb(88_80_255/0.55),transparent_70%)]"
                />
                <h3 className="text-lg font-semibold">Pro</h3>
                <p className="mt-4 flex items-baseline gap-2">
                  <span className="font-display text-6xl">$9</span>
                  <span className="text-white/60">a month</span>
                </p>
                <ul className="mt-8 mb-9 flex-1 space-y-3 text-[15px] text-white/85">
                  {PRO_BULLETS.map((bullet) => (
                    <li key={bullet} className="flex gap-3">
                      <Check
                        className="mt-1 size-4 shrink-0 text-[#8fe3b0]"
                        aria-hidden
                      />
                      {bullet}
                    </li>
                  ))}
                </ul>
                <Link
                  href="/pricing"
                  className="inline-flex h-12 items-center justify-center rounded-xl bg-white text-[15px] font-semibold text-[#06071b] transition-colors hover:bg-white/90"
                >
                  Get Pro
                </Link>
              </div>
            </div>
            <p className="mt-8 text-center text-sm text-muted-foreground">
              <Link
                href="/pricing"
                className="text-primary underline-offset-4 hover:underline"
              >
                Compare every feature on the pricing page
              </Link>
            </p>
          </div>
        </section>

        <ClosingCta signedIn={signedIn} />
      </main>
      <SiteFooter />
    </div>
  )
}
