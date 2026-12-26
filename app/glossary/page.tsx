import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { glossaryTerms } from '@/lib/glossary-data'
import { ClosingCta, PageHero } from '@/components/page-shell'
import { Metadata } from 'next'
import { JsonLd, breadcrumbList } from '@/lib/json-ld'
import { SiteFooter, SiteHeader } from '@/components/site-chrome'

export const metadata: Metadata = {
  title: 'SEO Glossary',
  description:
    'SEO glossary explaining essential search engine optimization terms, technical concepts, and best practices.',
  alternates: {
    canonical: '/glossary',
  },
}

export default function GlossaryIndex() {
  return (
    <div className="flex min-h-screen flex-col overflow-x-clip bg-background text-foreground">
      <SiteHeader overlay />
      <JsonLd
        data={breadcrumbList([
          { name: 'Home', path: '/' },
          { name: 'Glossary' },
        ])}
      />
      <main id="main-content" className="flex-1">
        <PageHero
          overlap
          crumbs={[{ label: 'Home', href: '/' }, { label: 'Glossary' }]}
          title="SEO glossary"
          intro="Canonicals, snippets, robots rules and first HTML: the terms behind the checks in a SeoBoost report, explained plainly."
        />

        <section className="relative z-10 -mt-24 pb-24 sm:-mt-32 sm:pb-32">
          <div className="container mx-auto max-w-6xl px-4 sm:px-6">
            <ul className="grid grid-cols-1 gap-5 md:grid-cols-2">
              {glossaryTerms.map((term) => (
                <li key={term.slug} className="min-w-0">
                  <Link
                    href={`/glossary/${term.slug}`}
                    className="bento group flex h-full flex-col p-7 transition-[transform,box-shadow,border-color] duration-200 outline-none hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-[0_1px_2px_rgb(16_18_60/0.04),0_28px_56px_-28px_rgb(42_38_201/0.4)] focus-visible:border-primary focus-visible:ring-4 focus-visible:ring-primary/20 sm:p-8"
                  >
                    <span className="self-start rounded-full bg-primary/[0.07] px-2.5 py-1 text-xs font-medium text-primary">
                      {term.category}
                    </span>
                    <h2 className="mt-5 font-display text-2xl">{term.title}</h2>
                    <p className="mt-3 flex-1 text-[15px] leading-relaxed text-muted-foreground">
                      {term.description}
                    </p>
                    <span className="mt-7 inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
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
          title="See how your own site does"
          body="Knowing the term is step one. An audit shows which of these your pages get right."
        />
      </main>
      <SiteFooter />
    </div>
  )
}
