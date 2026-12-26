import { notFound } from 'next/navigation'
import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { glossaryTerms } from '@/lib/glossary-data'
import { ClosingCta, PageHero } from '@/components/page-shell'
import { Metadata } from 'next'
import { JsonLd, breadcrumbList } from '@/lib/json-ld'
import { SITE_ORIGIN } from '@/lib/site'
import { SiteFooter, SiteHeader } from '@/components/site-chrome'

interface TermPageProps {
  params: Promise<{
    term: string
  }>
}

export async function generateMetadata({
  params,
}: TermPageProps): Promise<Metadata> {
  const resolvedParams = await params
  const termData = glossaryTerms.find((t) => t.slug === resolvedParams.term)

  if (!termData) {
    notFound()
  }

  return {
    title: `${termData.title} | SEO Glossary`,
    description: termData.description,
    alternates: {
      canonical: `/glossary/${termData.slug}`,
    },
    openGraph: {
      title: `${termData.title} Explained`,
      description: termData.description,
      type: 'article',
      url: `/glossary/${termData.slug}`,
    },
  }
}

export async function generateStaticParams() {
  return glossaryTerms.map((term) => ({
    term: term.slug,
  }))
}

export default async function TermPage({ params }: TermPageProps) {
  const resolvedParams = await params
  const termData = glossaryTerms.find((t) => t.slug === resolvedParams.term)

  if (!termData) {
    notFound()
  }

  const articleJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: `What is ${termData.title}? SEO Definition & Best Practices`,
    description: termData.description,
    author: {
      '@type': 'Organization',
      name: 'SEO Boost',
      url: SITE_ORIGIN,
    },
  }

  const others = glossaryTerms.filter((t) => t.slug !== termData.slug)

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-background text-foreground">
      <JsonLd
        data={breadcrumbList([
          { name: 'Home', path: '/' },
          { name: 'Glossary', path: '/glossary' },
          { name: termData.title },
        ])}
      />
      <JsonLd data={articleJsonLd} />
      <SiteHeader overlay />

      <main id="main-content" className="flex-1">
        <PageHero
          overlap
          width="max-w-4xl"
          crumbs={[
            { label: 'Home', href: '/' },
            { label: 'Glossary', href: '/glossary' },
            { label: termData.title },
          ]}
          tag={`${termData.category} SEO`}
          title={termData.title}
          intro={termData.description}
        />

        <article className="relative z-10 -mt-24 sm:-mt-32">
          <div className="container mx-auto max-w-4xl px-4 sm:px-6">
            <div className="bento px-6 py-2 sm:px-12 sm:py-6">
              <div
                className="seo-prose max-w-none"
                dangerouslySetInnerHTML={{ __html: termData.content }}
              />
            </div>
          </div>
        </article>

        <section className="py-20 sm:py-24">
          <div className="container mx-auto max-w-4xl px-4 sm:px-6">
            <div className="flex items-end justify-between gap-4">
              <h2 className="font-display text-2xl sm:text-3xl">Keep learning</h2>
              <Link
                href="/glossary"
                className="text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                All terms
              </Link>
            </div>
            <ul className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2">
              {others.slice(0, 2).map((term) => (
                <li key={term.slug} className="min-w-0">
                  <Link
                    href={`/glossary/${term.slug}`}
                    className="bento group flex h-full flex-col p-6 transition-[transform,box-shadow,border-color] duration-200 outline-none hover:-translate-y-0.5 hover:border-primary/35 focus-visible:border-primary focus-visible:ring-4 focus-visible:ring-primary/20 sm:p-7"
                  >
                    <h3 className="font-display text-xl">{term.title}</h3>
                    <p className="mt-2 line-clamp-2 flex-1 text-[15px] leading-relaxed text-muted-foreground">
                      {term.description}
                    </p>
                    <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
                      Read the guide
                      <ArrowRight
                        aria-hidden
                        className="size-4 transition-transform group-hover:translate-x-0.5"
                      />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <ClosingCta
          title="Check this on your own site"
          body="An audit reads every page it can reach and tells you which ones get this right, with the fix for the ones that do not."
        />
      </main>
      <SiteFooter />
    </div>
  )
}
