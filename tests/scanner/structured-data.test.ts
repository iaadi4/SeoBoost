import * as cheerio from 'cheerio'
import { describe, expect, it } from 'vitest'
import {
  nodeTypes,
  parseStructuredData,
  validateStructuredData,
  type SchemaTypeReport,
  type StructuredDataValidation,
} from '@/lib/structured-data'

const PAGE_URL = 'https://example.com/page'

const ld = (data: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(data)}</script>`

const page = (head: string, body = '<h1>Title</h1>') =>
  `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`

function parseHtml(markup: string) {
  return parseStructuredData(cheerio.load(markup))
}

function runHtml(markup: string) {
  const parsed = parseHtml(markup)
  return {
    parsed,
    result: validateStructuredData(parsed, { pageUrl: PAGE_URL }),
  }
}

/** Parse + validate one or more JSON-LD blocks. */
function run(...blocks: unknown[]) {
  return runHtml(page(blocks.map(ld).join('\n')))
}

const schema = (
  type: string | string[],
  props: Record<string, unknown> = {}
) => ({
  '@context': 'https://schema.org',
  '@type': type,
  ...props,
})

function reportFor(
  result: StructuredDataValidation,
  type: string
): SchemaTypeReport {
  const report = result.reports.find((r) => r.type === type)
  if (!report) {
    throw new Error(
      `no report for ${type}; got ${result.reports.map((r) => r.type).join(', ')}`
    )
  }
  return report
}

const errorProps = (result: StructuredDataValidation) =>
  result.errors.map((issue) => issue.property)
const warningProps = (result: StructuredDataValidation) =>
  result.warnings.map((issue) => issue.property)

const validArticle = {
  headline: 'How to audit structured data',
  image: ['https://example.com/cover.jpg'],
  datePublished: '2026-01-05T08:00:00+00:00',
  dateModified: '2026-02-01',
  author: {
    '@type': 'Person',
    name: 'Jane Doe',
    url: 'https://example.com/authors/jane',
  },
}

const validOffer = {
  '@type': 'Offer',
  price: '19.99',
  priceCurrency: 'USD',
  availability: 'https://schema.org/InStock',
}

const validProduct = {
  name: 'Trail Shoe',
  image: 'https://example.com/shoe.jpg',
  description: 'A light trail running shoe.',
  sku: 'TS-1',
  brand: { '@type': 'Brand', name: 'Acme' },
  offers: validOffer,
}

const crumb = (position: number, name: string, item?: string) => ({
  '@type': 'ListItem',
  position,
  name,
  ...(item === undefined ? {} : { item }),
})

describe('parseStructuredData', () => {
  it('returns an empty result for a page without structured data', () => {
    const { parsed, result } = runHtml(page('<title>Nothing here</title>'))
    expect(parsed.blocks).toBe(0)
    expect(parsed.parseErrors).toBe(0)
    expect(parsed.nodes).toEqual([])
    expect(parsed.rootNodes).toEqual([])
    expect(parsed.types).toEqual([])
    expect(parsed.hasMicrodata).toBe(false)
    expect(parsed.hasRdfa).toBe(false)
    expect(result.reports).toEqual([])
    expect(result.errors).toEqual([])
    expect(result.eligibleFeatures).toEqual([])
  })

  it('skips whitespace-only blocks and tolerates type attribute variations', () => {
    const parsed = parseHtml(
      page(
        `<script type="application/ld+json">  \n </script>
         <script type="Application/LD+JSON; charset=utf-8">${JSON.stringify(schema('WebPage'))}</script>`
      )
    )
    expect(parsed.blocks).toBe(1)
    expect(parsed.types).toEqual(['WebPage'])
  })

  it('counts an invalid JSON block while a second valid block still parses', () => {
    const parsed = parseHtml(
      page(
        `<script type="application/ld+json">{ "@context": "https://schema.org", "@type": "Article", }</script>
         ${ld(schema('Organization', { name: 'Acme' }))}`
      )
    )
    expect(parsed.blocks).toBe(2)
    expect(parsed.parseErrors).toBe(1)
    expect(parsed.types).toEqual(['Organization'])
  })

  it('retries leniently for comment / CDATA wrappers and trailing semicolons', () => {
    const json = JSON.stringify(schema('Organization', { name: 'Acme' }))
    const parsed = parseHtml(
      page(
        `<script type="application/ld+json"><!-- ${json} --></script>
         <script type="application/ld+json">//<![CDATA[
           ${json}
         //]]></script>
         <script type="application/ld+json">${json};</script>`
      )
    )
    expect(parsed.blocks).toBe(3)
    expect(parsed.parseErrors).toBe(0)
    expect(parsed.rootNodes).toHaveLength(3)
  })

  it('flattens @graph members into root nodes', () => {
    const { parsed, result } = run({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Organization',
          '@id': 'https://example.com/#org',
          name: 'Acme',
          url: 'https://example.com/',
          logo: 'https://example.com/logo.png',
          sameAs: ['https://x.com/acme'],
        },
        {
          '@type': 'WebSite',
          '@id': 'https://example.com/#website',
          name: 'Acme',
          url: 'https://example.com/',
          publisher: { '@id': 'https://example.com/#org' },
        },
        {
          '@type': 'WebPage',
          '@id': 'https://example.com/page',
          name: 'Page',
          isPartOf: { '@id': 'https://example.com/#website' },
        },
      ],
    })
    expect(parsed.rootNodes).toHaveLength(3)
    expect(parsed.types).toEqual(['Organization', 'WebSite', 'WebPage'])
    expect(result.errors).toEqual([])
    expect(result.warnings).toEqual([])
    expect(result.reports.map((r) => r.eligibility)).toEqual([
      'eligible',
      'no-rich-result',
      'no-rich-result',
    ])
    expect(result.eligibleFeatures).toEqual(['Organization'])
  })

  it('handles a top-level array of entities', () => {
    const { parsed, result } = run([
      schema('Organization', { name: 'Acme' }),
      schema('Person', { name: 'Jane' }),
    ])
    expect(parsed.blocks).toBe(1)
    expect(parsed.rootNodes).toHaveLength(2)
    expect(parsed.types).toEqual(['Organization', 'Person'])
    expect(result.reports.map((r) => r.type)).toEqual([
      'Organization',
      'Person',
    ])
  })

  it('normalises @type strings, arrays and IRI prefixes', () => {
    expect(nodeTypes({ '@type': 'Product' })).toEqual(['Product'])
    expect(nodeTypes({ '@type': ['Product', 'Car', 'Product'] })).toEqual([
      'Product',
      'Car',
    ])
    expect(nodeTypes({ '@type': 'https://schema.org/Article' })).toEqual([
      'Article',
    ])
    expect(nodeTypes({ '@type': 'http://schema.org/Article' })).toEqual([
      'Article',
    ])
    expect(nodeTypes({ '@type': 'schema:Article' })).toEqual(['Article'])
    expect(nodeTypes({ name: 'no type' })).toEqual([])
    expect(nodeTypes({ '@type': 42 })).toEqual([])
  })

  it('collects nested typed nodes without treating them as roots', () => {
    const { parsed } = run(
      schema('Product', {
        ...validProduct,
        aggregateRating: {
          '@type': 'AggregateRating',
          ratingValue: 4.5,
          reviewCount: 12,
        },
      })
    )
    expect(parsed.rootNodes).toHaveLength(1)
    expect(parsed.types).toEqual([
      'Product',
      'Brand',
      'Offer',
      'AggregateRating',
    ])
    expect(parsed.nodes).toHaveLength(4)
    expect(new Set(parsed.nodes).size).toBe(4)
  })

  it('detects microdata and extracts schema.org type names', () => {
    const parsed = parseHtml(
      page(
        '',
        `<div itemscope itemtype="https://schema.org/Product">
           <span itemprop="name">Shoe</span>
           <div itemprop="offers" itemscope itemtype="http://schema.org/Offer"></div>
         </div>
         <div itemscope itemtype="https://example.org/Other"></div>`
      )
    )
    expect(parsed.hasMicrodata).toBe(true)
    expect(parsed.microdataTypes).toEqual(['Product', 'Offer'])
    expect(parsed.blocks).toBe(0)
  })

  it('detects RDFa with a schema.org vocab', () => {
    const parsed = parseHtml(
      page(
        '',
        '<div vocab="https://schema.org/" typeof="Person"><span property="name">Jane</span></div>'
      )
    )
    expect(parsed.hasRdfa).toBe(true)
    expect(parsed.hasMicrodata).toBe(false)
  })
})

describe('validateStructuredData — generic checks', () => {
  it('warns when @context is missing and errors when @type is missing', () => {
    const { result } = run(
      { '@type': 'Organization', name: 'Acme' },
      { '@context': 'https://schema.org', name: 'No type' }
    )
    const org = reportFor(result, 'Organization')
    expect(org.issues).toContainEqual(
      expect.objectContaining({ severity: 'warning', property: '@context' })
    )
    const unknown = reportFor(result, 'Unknown')
    expect(unknown.eligibility).toBe('missing-required')
    expect(unknown.issues).toEqual([
      expect.objectContaining({ severity: 'error', property: '@type' }),
    ])
  })

  it('warns once per @graph when the shared @context is not schema.org', () => {
    const { result } = run({
      '@context': 'https://example.org/vocab',
      '@graph': [
        { '@type': 'WebPage', name: 'A' },
        { '@type': 'Person', name: 'B' },
      ],
    })
    expect(result.errors).toEqual([])
    expect(warningProps(result)).toEqual(['@context'])
  })

  it('does not guess about @context when parse metadata is unavailable', () => {
    const { parsed } = run({
      '@context': 'https://schema.org',
      '@graph': [{ '@type': 'WebPage', name: 'A' }],
    })
    // A serialised copy loses the link between @graph members and their wrapper.
    const copy = JSON.parse(JSON.stringify(parsed)) as typeof parsed
    const result = validateStructuredData(copy, { pageUrl: PAGE_URL })
    expect(result.warnings).toEqual([])
    expect(result.reports.map((r) => r.type)).toEqual(['WebPage'])
  })

  it('reports types without a Google rich result as no-rich-result with no issues', () => {
    const { result } = run(
      schema('WebPage', { name: 'About' }),
      schema('Person', { name: 'Jane' })
    )
    expect(result.reports).toEqual([
      {
        type: 'WebPage',
        feature: null,
        eligibility: 'no-rich-result',
        issues: [],
      },
      {
        type: 'Person',
        feature: null,
        eligibility: 'no-rich-result',
        issues: [],
      },
    ])
    expect(result.eligibleFeatures).toEqual([])
  })

  it('treats "", null, [] and {} as missing', () => {
    const { result } = run(
      schema('Product', { name: '', image: [], offers: {}, review: null })
    )
    expect(errorProps(result)).toEqual([
      'name',
      'offers|review|aggregateRating',
    ])
    expect(warningProps(result)).toContain('image')
  })

  it('gives each root node of the same type its own report', () => {
    const { result } = run(
      schema('Product', validProduct),
      schema('Product', { ...validProduct, name: undefined })
    )
    expect(result.reports.map((r) => r.eligibility)).toEqual([
      'eligible',
      'missing-required',
    ])
    expect(result.eligibleFeatures).toEqual(['Product snippet'])
  })

  it('validates a multi-typed node against every matching rule', () => {
    const { result } = run(
      schema(['Product', 'SoftwareApplication'], {
        ...validProduct,
        offers: { ...validOffer, price: 0 },
      })
    )
    expect(result.reports.map((r) => r.feature)).toEqual([
      'Product snippet',
      'Software app',
    ])
    expect(reportFor(result, 'Product').eligibility).toBe('eligible')
    const app = reportFor(result, 'SoftwareApplication')
    expect(app.eligibility).toBe('missing-required')
    expect(app.issues.filter((i) => i.severity === 'error')).toEqual([
      expect.objectContaining({ property: 'aggregateRating|review' }),
    ])
  })

  it('warns about relative URLs in image / url / logo', () => {
    const { result } = run(
      schema('Article', { ...validArticle, image: '/images/cover.jpg' }),
      schema('Organization', {
        name: 'Acme',
        url: 'https://example.com',
        logo: { '@type': 'ImageObject', url: 'logo.png' },
        sameAs: 'https://x.com/acme',
      })
    )
    expect(result.errors).toEqual([])
    expect(result.warnings).toEqual([
      expect.objectContaining({
        type: 'Article',
        property: 'image',
        message: expect.stringContaining('should be an absolute URL'),
      }),
      expect.objectContaining({ type: 'Organization', property: 'logo' }),
    ])
  })
})

describe('validateStructuredData — Article', () => {
  it('accepts a complete Article with no issues', () => {
    const { result } = run(schema('Article', validArticle))
    const report = reportFor(result, 'Article')
    expect(report.feature).toBe('Article')
    expect(report.eligibility).toBe('eligible')
    expect(report.issues).toEqual([])
    expect(report.reference).toContain('/structured-data/article')
    expect(result.eligibleFeatures).toEqual(['Article'])
  })

  it('maps Article subtypes to the Article feature and keeps the written type', () => {
    const { result } = run(schema('BlogPosting', validArticle))
    const report = reportFor(result, 'BlogPosting')
    expect(report.feature).toBe('Article')
    expect(report.eligibility).toBe('eligible')
  })

  it('never errors on a bare Article — recommended properties are warnings', () => {
    const { result } = run(schema('NewsArticle'))
    expect(result.errors).toEqual([])
    expect(reportFor(result, 'NewsArticle').eligibility).toBe('eligible')
    expect(warningProps(result)).toEqual([
      'headline',
      'image',
      'datePublished',
      'dateModified',
      'author',
    ])
  })

  it('warns about non ISO 8601 dates', () => {
    const { result } = run(
      schema('Article', { ...validArticle, datePublished: 'January 5, 2026' })
    )
    expect(result.errors).toEqual([])
    expect(result.warnings).toEqual([
      expect.objectContaining({
        property: 'datePublished',
        message: expect.stringContaining('ISO 8601'),
      }),
    ])
    expect(reportFor(result, 'Article').eligibility).toBe('eligible')
  })

  it('warns about headlines longer than 110 characters', () => {
    const { result } = run(
      schema('Article', { ...validArticle, headline: 'x'.repeat(111) })
    )
    expect(warningProps(result)).toEqual(['headline'])
  })

  it('treats an unresolved @id author reference as present', () => {
    const { result } = run(
      schema('Article', {
        ...validArticle,
        author: { '@id': 'https://example.com/#jane' },
      })
    )
    expect(result.errors).toEqual([])
    expect(result.warnings).toEqual([])
  })

  it('resolves @id references within the page to validate sub-properties', () => {
    const { result } = run({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Article',
          ...validArticle,
          author: { '@id': 'https://example.com/#jane' },
        },
        { '@type': 'Person', '@id': 'https://example.com/#jane', name: 'Jane' },
      ],
    })
    expect(result.errors).toEqual([])
    expect(warningProps(result)).toEqual(['author.url'])
  })

  it('merges a partial @id stub with the node that owns the @id', () => {
    const { result } = run({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Article',
          ...validArticle,
          author: { '@id': 'https://example.com/#jane', name: 'Jane' },
        },
        {
          '@type': 'Person',
          '@id': 'https://example.com/#jane',
          name: 'Jane',
          url: 'https://example.com/authors/jane',
        },
      ],
    })
    expect(result.errors).toEqual([])
    expect(result.warnings).toEqual([])
  })

  it('accepts author arrays and flags plain-text authors as a warning only', () => {
    const { result } = run(
      schema('Article', { ...validArticle, author: 'Jane Doe' })
    )
    expect(result.errors).toEqual([])
    expect(warningProps(result)).toEqual(['author'])
  })
})

describe('validateStructuredData — Product', () => {
  it('errors when name is missing', () => {
    const { result } = run(
      schema('Product', { ...validProduct, name: undefined })
    )
    expect(result.errors).toEqual([
      {
        type: 'Product',
        severity: 'error',
        property: 'name',
        message: 'Product is missing "name" (required)',
      },
    ])
    expect(reportFor(result, 'Product').eligibility).toBe('missing-required')
  })

  it('errors when none of offers / review / aggregateRating is present', () => {
    const { result } = run(
      schema('Product', { ...validProduct, offers: undefined })
    )
    expect(errorProps(result)).toEqual(['offers|review|aggregateRating'])
    expect(result.eligibleFeatures).toEqual([])
  })

  it('errors when an Offer has no price', () => {
    const { result } = run(
      schema('Product', {
        ...validProduct,
        offers: [{ ...validOffer, price: undefined }],
      })
    )
    expect(errorProps(result)).toEqual(['offers.price'])
  })

  it('accepts price 0, priceSpecification.price and warns (not errors) on missing priceCurrency', () => {
    const { result } = run(
      schema('Product', {
        ...validProduct,
        offers: [
          { '@type': 'Offer', price: 0, availability: 'InStock' },
          {
            '@type': 'Offer',
            priceSpecification: { price: '5.00', priceCurrency: 'EUR' },
            availability: 'InStock',
          },
        ],
      })
    )
    expect(result.errors).toEqual([])
    expect(warningProps(result)).toEqual(['offers.priceCurrency'])
    expect(reportFor(result, 'Product').eligibility).toBe('eligible')
  })

  it('accepts a valid Product with an AggregateOffer', () => {
    const { result } = run(
      schema('Product', {
        ...validProduct,
        offers: {
          '@type': 'AggregateOffer',
          lowPrice: '10.00',
          highPrice: '25.00',
          priceCurrency: 'USD',
          offerCount: 4,
        },
      })
    )
    expect(result.errors).toEqual([])
    expect(result.warnings).toEqual([])
    expect(result.eligibleFeatures).toEqual(['Product snippet'])
  })

  it('requires lowPrice and priceCurrency on AggregateOffer', () => {
    const { result } = run(
      schema('Product', {
        ...validProduct,
        offers: { '@type': 'AggregateOffer', highPrice: 20 },
      })
    )
    expect(errorProps(result)).toEqual([
      'offers.lowPrice',
      'offers.priceCurrency',
    ])
  })
})

describe('validateStructuredData — ratings and reviews', () => {
  it('errors when a nested ratingValue is outside the default 1-5 scale', () => {
    const { result } = run(
      schema('Product', {
        ...validProduct,
        aggregateRating: {
          '@type': 'AggregateRating',
          ratingValue: 7,
          reviewCount: 10,
        },
      })
    )
    expect(reportFor(result, 'Product').eligibility).toBe('eligible')
    const rating = reportFor(result, 'AggregateRating')
    expect(rating.feature).toBe('Review snippet')
    expect(rating.eligibility).toBe('missing-required')
    expect(rating.issues).toEqual([
      expect.objectContaining({ severity: 'error', property: 'ratingValue' }),
    ])
  })

  it('respects bestRating and skips percentage / fraction values', () => {
    const { result } = run(
      schema('Product', {
        ...validProduct,
        aggregateRating: {
          '@type': 'AggregateRating',
          ratingValue: '8.5',
          bestRating: '10',
          ratingCount: 3,
        },
      }),
      schema('Product', {
        ...validProduct,
        aggregateRating: { ratingValue: '90%', reviewCount: 3 },
      })
    )
    expect(result.errors).toEqual([])
    expect(result.eligibleFeatures).toEqual([
      'Product snippet',
      'Review snippet',
    ])
  })

  it('requires itemReviewed on a root AggregateRating but not on a nested one', () => {
    const rating = {
      '@type': 'AggregateRating',
      ratingValue: 4.2,
      ratingCount: 20,
    }
    const root = run({ '@context': 'https://schema.org', ...rating })
    expect(errorProps(root.result)).toEqual(['itemReviewed'])

    const nested = run(
      schema('LocalBusiness', {
        name: 'Cafe',
        address: '1 Main St',
        aggregateRating: rating,
      })
    )
    expect(nested.result.errors).toEqual([])
  })

  it('treats a @graph rating referenced by @id as nested', () => {
    const { result } = run({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Product',
          ...validProduct,
          aggregateRating: { '@id': '#rating' },
        },
        {
          '@type': 'AggregateRating',
          '@id': '#rating',
          ratingValue: 4.8,
          reviewCount: 31,
        },
      ],
    })
    expect(result.errors).toEqual([])
    expect(result.reports).toHaveLength(2)
  })

  it('validates a root Review', () => {
    const { result } = run(
      schema('Review', {
        reviewBody: 'Great',
        reviewRating: { '@type': 'Rating' },
      })
    )
    expect(errorProps(result)).toEqual([
      'author',
      'reviewRating.ratingValue',
      'itemReviewed',
    ])

    const ok = run(
      schema('Review', {
        author: { '@type': 'Person', name: 'Sam' },
        itemReviewed: { '@type': 'Product', name: 'Trail Shoe' },
        reviewRating: { '@type': 'Rating', ratingValue: '4' },
      })
    )
    expect(ok.result.errors).toEqual([])
    expect(ok.result.eligibleFeatures).toEqual(['Review snippet'])
  })

  it('requires ratingCount or reviewCount', () => {
    const { result } = run(
      schema('Recipe', {
        name: 'Soup',
        image: 'https://example.com/soup.jpg',
        aggregateRating: { '@type': 'AggregateRating', ratingValue: 4 },
      })
    )
    expect(errorProps(result)).toEqual(['ratingCount|reviewCount'])
    expect(reportFor(result, 'Recipe').eligibility).toBe('eligible')
  })

  it('flags zero counts and review targets Google does not support', () => {
    const { result } = run(
      schema('Product', {
        ...validProduct,
        aggregateRating: {
          '@type': 'AggregateRating',
          ratingValue: 4,
          bestRating: '100%',
          reviewCount: 0,
        },
      }),
      schema('Service', {
        name: 'Consulting',
        aggregateRating: {
          '@type': 'AggregateRating',
          ratingValue: 4.9,
          reviewCount: 18,
        },
      })
    )
    expect(errorProps(result)).toEqual(['reviewCount'])
    expect(result.warnings).toEqual([
      expect.objectContaining({
        type: 'AggregateRating',
        property: 'itemReviewed',
        message: expect.stringContaining('Service'),
      }),
    ])
  })
})

describe('validateStructuredData — BreadcrumbList', () => {
  it('errors when there is only one ListItem', () => {
    const { result } = run(
      schema('BreadcrumbList', {
        itemListElement: [crumb(1, 'Home', 'https://example.com/')],
      })
    )
    expect(result.errors).toEqual([
      expect.objectContaining({
        type: 'BreadcrumbList',
        message: 'BreadcrumbList needs at least 2 ListItems',
      }),
    ])
  })

  it('accepts three valid items where the last has no item URL', () => {
    const { result } = run(
      schema('BreadcrumbList', {
        itemListElement: [
          crumb(1, 'Home', 'https://example.com/'),
          {
            '@type': 'ListItem',
            position: 2,
            item: { '@id': 'https://example.com/shoes', name: 'Shoes' },
          },
          crumb(3, 'Trail Shoe'),
        ],
      })
    )
    expect(result.errors).toEqual([])
    expect(result.warnings).toEqual([])
    expect(result.eligibleFeatures).toEqual(['Breadcrumb'])
  })

  it('errors when a middle item has no item URL', () => {
    const { result } = run(
      schema('BreadcrumbList', {
        itemListElement: [
          crumb(1, 'Home', 'https://example.com/'),
          crumb(2, 'Shoes'),
          crumb(3, 'Trail Shoe'),
        ],
      })
    )
    expect(result.errors).toEqual([
      expect.objectContaining({
        property: 'itemListElement.item',
        message: expect.stringContaining('ListItem 2'),
      }),
    ])
  })

  it('errors on missing position / name and warns on relative item URLs', () => {
    const { result } = run(
      schema('BreadcrumbList', {
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: '/' },
          { '@type': 'ListItem', item: 'https://example.com/shoes' },
        ],
      })
    )
    expect(errorProps(result)).toEqual([
      'itemListElement.position',
      'itemListElement.name',
    ])
    expect(warningProps(result)).toEqual(['itemListElement.item'])
  })

  it('errors when itemListElement holds no ListItems at all', () => {
    const { result } = run(
      schema('BreadcrumbList', { itemListElement: 'Home > Shoes' })
    )
    expect(errorProps(result)).toEqual(['itemListElement'])
    expect(result.eligibleFeatures).toEqual([])
  })

  it('validates a BreadcrumbList nested under WebPage.breadcrumb', () => {
    const { result } = run(
      schema('WebPage', {
        name: 'Shoe',
        breadcrumb: {
          '@type': 'BreadcrumbList',
          itemListElement: [crumb(1, 'Home', 'https://example.com/')],
        },
      })
    )
    expect(result.reports.map((r) => r.type)).toEqual([
      'WebPage',
      'BreadcrumbList',
    ])
    expect(result.errors).toHaveLength(1)
  })
})

describe('validateStructuredData — deprecated features', () => {
  it('marks FAQPage as deprecated with one warning and no errors', () => {
    const { result } = run(
      schema('FAQPage', {
        mainEntity: [
          {
            '@type': 'Question',
            name: 'Why?',
            acceptedAnswer: { '@type': 'Answer', text: 'Because.' },
          },
        ],
      })
    )
    const report = reportFor(result, 'FAQPage')
    expect(report.eligibility).toBe('deprecated')
    expect(report.feature).toBe('FAQ')
    expect(result.errors).toEqual([])
    expect(result.warnings).toEqual([
      {
        type: 'FAQPage',
        severity: 'warning',
        message:
          'FAQ rich results are no longer shown by Google Search; the markup is harmless but unused',
      },
    ])
    expect(result.eligibleFeatures).toEqual([])
  })

  it('marks HowTo as deprecated without flagging its properties', () => {
    const { result } = run(schema('HowTo', { name: 'Tie a knot' }))
    expect(reportFor(result, 'HowTo').eligibility).toBe('deprecated')
    expect(result.errors).toEqual([])
    expect(result.warnings).toHaveLength(1)
  })

  it('warns that the sitelinks search box is retired but keeps WebSite clean', () => {
    const { result } = run(
      schema('WebSite', {
        name: 'Acme',
        url: 'https://example.com/',
        potentialAction: {
          '@type': 'SearchAction',
          target: 'https://example.com/search?q={q}',
          'query-input': 'required name=q',
        },
      })
    )
    const report = reportFor(result, 'WebSite')
    expect(report.eligibility).toBe('no-rich-result')
    expect(result.errors).toEqual([])
    expect(warningProps(result)).toEqual(['potentialAction'])
    expect(result.eligibleFeatures).toEqual([])
  })
})

describe('validateStructuredData — other features', () => {
  it('validates LocalBusiness subtypes (Restaurant missing address)', () => {
    const { result } = run(schema('Restaurant', { name: 'Chez Nous' }))
    const report = reportFor(result, 'Restaurant')
    expect(report.feature).toBe('Local business')
    expect(report.eligibility).toBe('missing-required')
    expect(result.errors).toEqual([
      expect.objectContaining({
        type: 'Restaurant',
        property: 'address',
        message: 'Restaurant is missing "address" (required)',
      }),
    ])
  })

  it('validates Event location', () => {
    const event = {
      name: 'Launch party',
      startDate: '2027-03-01T19:00:00+01:00',
    }
    expect(errorProps(run(schema('Event', event)).result)).toEqual(['location'])

    const noAddress = run(
      schema('MusicEvent', {
        ...event,
        location: { '@type': 'Place', name: 'The Venue' },
      })
    )
    expect(errorProps(noAddress.result)).toEqual(['location.address'])

    const ok = run(
      schema('Event', {
        ...event,
        location: {
          '@type': 'Place',
          name: 'The Venue',
          address: { '@type': 'PostalAddress', addressLocality: 'Paris' },
        },
      })
    )
    expect(ok.result.errors).toEqual([])
    expect(ok.result.eligibleFeatures).toEqual(['Event'])

    const virtual = run(
      schema('Event', {
        ...event,
        location: {
          '@type': 'VirtualLocation',
          url: 'https://example.com/live',
        },
      })
    )
    expect(virtual.result.errors).toEqual([])
    expect(warningProps(virtual.result)).toContain('location')
  })

  it('validates VideoObject, including one nested via "video"', () => {
    const video = {
      '@type': 'VideoObject',
      name: 'Demo',
      thumbnailUrl: 'https://example.com/thumb.jpg',
      description: 'A demo',
      contentUrl: 'https://example.com/demo.mp4',
      duration: 'PT1M30S',
    }
    const root = run({ '@context': 'https://schema.org', ...video })
    expect(errorProps(root.result)).toEqual(['uploadDate'])

    const nested = run(
      schema('Article', {
        ...validArticle,
        video: { ...video, uploadDate: 'last week', duration: '1:30' },
      })
    )
    expect(nested.result.errors).toEqual([])
    expect(nested.result.reports.map((r) => r.feature)).toEqual([
      'Article',
      'Video',
    ])
    expect(warningProps(nested.result)).toEqual(['uploadDate', 'duration'])
  })

  it('does not require jobLocation for remote (TELECOMMUTE) jobs', () => {
    const job = {
      title: 'Engineer',
      description: '<p>Build things</p>',
      datePosted: '2026-12-01',
      validThrough: '2027-01-31T00:00',
      employmentType: 'FULL_TIME',
      baseSalary: { '@type': 'MonetaryAmount', currency: 'USD', value: 100000 },
      identifier: { '@type': 'PropertyValue', name: 'Acme', value: 'ENG-1' },
      hiringOrganization: { '@type': 'Organization', name: 'Acme' },
    }
    const remote = run(
      schema('JobPosting', {
        ...job,
        jobLocationType: 'TELECOMMUTE',
        applicantLocationRequirements: { '@type': 'Country', name: 'USA' },
      })
    )
    expect(remote.result.errors).toEqual([])
    expect(remote.result.warnings).toEqual([])
    expect(remote.result.eligibleFeatures).toEqual(['Job posting'])

    const onsite = run(schema('JobPosting', job))
    expect(errorProps(onsite.result)).toEqual(['jobLocation'])

    const remoteNoArea = run(
      schema('JobPosting', { ...job, jobLocationType: 'TELECOMMUTE' })
    )
    expect(errorProps(remoteNoArea.result)).toEqual([
      'applicantLocationRequirements',
    ])
  })

  it('does not flag offers.price 0 on a SoftwareApplication as missing', () => {
    const app = {
      name: 'SeoBoost',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      aggregateRating: {
        '@type': 'AggregateRating',
        ratingValue: 4.7,
        ratingCount: 120,
      },
    }
    for (const price of [0, '0']) {
      const { result } = run(
        schema('WebApplication', {
          ...app,
          offers: { '@type': 'Offer', price, priceCurrency: 'USD' },
        })
      )
      expect(result.errors).toEqual([])
      expect(result.warnings).toEqual([])
      expect(reportFor(result, 'WebApplication').feature).toBe('Software app')
    }

    const noOffer = run(schema('SoftwareApplication', app))
    expect(errorProps(noOffer.result)).toEqual(['offers.price'])
  })

  it('validates Course, Dataset and Recipe required properties', () => {
    const { result } = run(
      schema('Course', { name: 'SEO 101' }),
      schema('Dataset', { name: 'Crawl stats', description: 'Too short' }),
      schema('Recipe', { name: 'Soup' })
    )
    expect(result.errors.map((i) => `${i.type}.${i.property}`)).toEqual([
      'Course.description',
      'Recipe.image',
    ])
    expect(reportFor(result, 'Dataset').eligibility).toBe('eligible')
    expect(reportFor(result, 'Dataset').issues.map((i) => i.property)).toEqual([
      'description',
    ])
  })

  it('validates ProfilePage and QAPage main entities', () => {
    const { result } = run(
      schema('ProfilePage', { mainEntity: { '@type': 'Person' } }),
      schema('QAPage', {
        mainEntity: {
          '@type': 'Question',
          name: 'How do I validate JSON-LD?',
          answerCount: 0,
        },
      })
    )
    expect(errorProps(result)).toEqual([
      'mainEntity.name',
      'mainEntity.acceptedAnswer|mainEntity.suggestedAnswer',
    ])

    const ok = run(
      schema('ProfilePage', {
        mainEntity: { '@type': 'Person', name: 'Jane' },
      }),
      schema('QAPage', {
        mainEntity: {
          '@type': 'Question',
          name: 'How do I validate JSON-LD?',
          answerCount: 1,
          acceptedAnswer: { '@type': 'Answer', text: 'Use a validator.' },
        },
      })
    )
    expect(ok.result.errors).toEqual([])
    expect(ok.result.eligibleFeatures).toEqual(['Profile page', 'Q&A'])
  })

  it('validates DiscussionForumPosting content and ItemList items', () => {
    const { result } = run(
      schema('DiscussionForumPosting', {
        headline: 'Thread',
        author: { '@type': 'Person', name: 'Sam' },
        datePublished: '2026-11-11T10:00:00Z',
      }),
      schema('ItemList', {
        itemListElement: [
          { '@type': 'ListItem', position: 1, url: 'https://example.com/a' },
          { '@type': 'ListItem', name: 'B' },
        ],
      })
    )
    expect(result.errors.map((i) => `${i.type}.${i.property}`)).toEqual([
      'DiscussionForumPosting.text|image|video',
      'ItemList.itemListElement.position',
      'ItemList.itemListElement.url',
    ])
  })

  it('does not treat an ItemList without ListItems as a carousel candidate', () => {
    const { result } = run(
      schema('ItemList', {
        itemListElement: [
          { '@type': 'Product', name: 'A' },
          { '@type': 'Product', name: 'B' },
        ],
      }),
      schema('ItemList', { name: 'Empty list' })
    )
    expect(result.reports.map((r) => r.eligibility)).toEqual([
      'no-rich-result',
      'missing-required',
    ])
    expect(errorProps(result)).toEqual(['itemListElement'])
  })

  it('only treats ImageObject as image metadata when licensing info is present', () => {
    const plain = run(
      schema('ImageObject', { url: 'https://example.com/a.jpg', width: 800 })
    )
    expect(plain.result.reports).toEqual([
      {
        type: 'ImageObject',
        feature: null,
        eligibility: 'no-rich-result',
        issues: [],
      },
    ])

    const licensed = run(
      schema('ImageObject', { license: 'https://example.com/license' })
    )
    expect(errorProps(licensed.result)).toEqual(['contentUrl'])
    expect(reportFor(licensed.result, 'ImageObject').feature).toBe(
      'Image metadata'
    )
  })
})

describe('deeply nested JSON-LD', () => {
  it('stops at the depth limit instead of overflowing the stack', () => {
    const depth = 20_000
    const nested = `${'['.repeat(depth)}{"@type":"Thing","name":"buried"}${']'.repeat(depth)}`
    const markup = page(
      `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"On top","x":${nested}}</script>`
    )

    const { parsed } = runHtml(markup)

    expect(parsed.blocks).toBe(1)
    expect(parsed.parseErrors).toBe(0)
    expect(parsed.types).toContain('Article')
    // The buried node is far past the depth this parser reads to.
    expect(parsed.types).not.toContain('Thing')
  })
})
