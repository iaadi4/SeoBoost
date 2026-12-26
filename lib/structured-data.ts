/**
 * Structured-data parsing + validation against Google Search's documented
 * required / recommended properties per rich-result feature.
 *
 * Pure module: no network, no state beyond a WeakMap side-table that remembers
 * which `@context` applied to each parsed root node.
 *
 * Rules follow https://developers.google.com/search/docs/appearance/structured-data
 * (checked 2026-12). Required properties produce errors, recommended properties
 * produce warnings. When Google's requirement is ambiguous the rule errs on the
 * side of a warning.
 */
import type { CheerioAPI } from 'cheerio'

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type JsonLdNode = Record<string, unknown>

export interface ParsedStructuredData {
  /** Every typed node found: top-level objects, array items, @graph members, AND nested typed objects (e.g. offers, author, aggregateRating, mainEntity, itemListElement children) — deduped by object identity. */
  nodes: JsonLdNode[]
  /** Nodes that are top-level entities (top-level objects, array items, @graph members) — the ones to validate as rich-result candidates. */
  rootNodes: JsonLdNode[]
  /** Unique @type names across all nodes, normalised (strip `https://schema.org/`, `http://schema.org/`, `schema:` prefixes). */
  types: string[]
  /** Number of non-empty <script type="application/ld+json"> blocks. */
  blocks: number
  /** Blocks whose JSON failed to parse. */
  parseErrors: number
  /** Microdata: any [itemscope][itemtype] referencing schema.org. */
  hasMicrodata: boolean
  /** Unique schema.org type names found in microdata itemtype attributes. */
  microdataTypes: string[]
  /** RDFa: [vocab*="schema.org"] or [typeof] with a schema.org vocab/prefix in scope. */
  hasRdfa: boolean
}

export type SchemaSeverity = 'error' | 'warning'

export interface SchemaIssue {
  /** schema.org type the issue belongs to, e.g. "Product" */
  type: string
  severity: SchemaSeverity
  /** Dotted property path when applicable, e.g. "offers.price" */
  property?: string
  /** Human-readable, one sentence, no trailing period. */
  message: string
}

export type SchemaEligibility =
  'eligible' | 'missing-required' | 'deprecated' | 'no-rich-result'

export interface SchemaTypeReport {
  /** Type validated, as written on the node (e.g. "BlogPosting", "Restaurant"). */
  type: string
  /** Google feature name (e.g. "Article", "Local business") or null when no rich result exists. */
  feature: string | null
  eligibility: SchemaEligibility
  issues: SchemaIssue[]
  /** Google docs URL for the feature when known */
  reference?: string
}

export interface StructuredDataValidation {
  reports: SchemaTypeReport[]
  /** Flattened convenience lists */
  errors: SchemaIssue[]
  warnings: SchemaIssue[]
  /** Features that are eligible for a rich result (deduped feature names) */
  eligibleFeatures: string[]
}

// ---------------------------------------------------------------------------
// Low-level value helpers
// ---------------------------------------------------------------------------

const MAX_DEPTH = 8

function isObject(value: unknown): value is JsonLdNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

/** `""`, `null`, `undefined`, `[]`, `{}` are missing. `0`, `"0"` and `false` are present. */
function isMissing(value: unknown): boolean {
  if (value === undefined || value === null) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.every(isMissing)
  if (isObject(value)) return Object.keys(value).length === 0
  return false
}

const KEY_PREFIXES = ['schema:', 'https://schema.org/', 'http://schema.org/']

/** Read a property, tolerating `schema:`-prefixed / full-IRI keys and `{"@value": …}` wrappers. */
function prop(node: JsonLdNode, key: string): unknown {
  let value: unknown = undefined
  if (Object.prototype.hasOwnProperty.call(node, key)) {
    value = node[key]
  } else {
    for (const prefix of KEY_PREFIXES) {
      const prefixed = prefix + key
      if (Object.prototype.hasOwnProperty.call(node, prefixed)) {
        value = node[prefixed]
        break
      }
    }
  }
  if (isObject(value) && '@value' in value) return value['@value']
  return value
}

/** An object that only points at another node, e.g. `{"@id": "https://x/#org"}`. */
function isReference(value: unknown): value is JsonLdNode {
  if (!isObject(value) || typeof value['@id'] !== 'string') return false
  return Object.keys(value).every((key) => key === '@id' || key === '@type')
}

const TYPE_PREFIX = /^(?:https?:\/\/(?:www\.)?schema\.org[/#]|schema:)/i

function normaliseType(raw: string): string {
  return raw.trim().replace(TYPE_PREFIX, '')
}

/** Normalised type list for one node (handles string, string[], prefixed IRIs). */
export function nodeTypes(node: JsonLdNode): string[] {
  const out: string[] = []
  for (const raw of asArray(node['@type'])) {
    if (typeof raw !== 'string') continue
    const name = normaliseType(raw)
    if (name !== '' && !out.includes(name)) out.push(name)
  }
  return out
}

function quoteList(items: readonly string[], conjunction: string): string {
  const quoted = items.map((item) => `"${item}"`)
  if (quoted.length <= 1) return quoted.join('')
  return `${quoted.slice(0, -1).join(', ')} ${conjunction} ${quoted[quoted.length - 1]}`
}

function preview(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  const clean = (text ?? '').replace(/\s+/g, ' ').trim()
  return clean.length > 60 ? `${clean.slice(0, 57)}...` : clean
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

interface RootMeta {
  /** Effective `@context`: the node's own, or the one inherited from its `@graph` wrapper. */
  context: unknown
  /** Object that carries (or should carry) the `@context` — used to warn once per wrapper. */
  scope: object
}

const ROOT_META = new WeakMap<JsonLdNode, RootMeta>()

function parseJsonLenient(raw: string): { ok: boolean; value: unknown } {
  try {
    return { ok: true, value: JSON.parse(raw) }
  } catch {
    // One lenient retry: CMS templates often wrap JSON-LD in HTML comments or
    // CDATA sections, or leave a trailing semicolon behind.
    const cleaned = raw
      .replace(/^\uFEFF/, '')
      .trim()
      .replace(/^(?:\/\/\s*)?<!\[CDATA\[/, '')
      .replace(/(?:\/\/\s*)?\]\]>$/, '')
      .trim()
      .replace(/^<!--/, '')
      .replace(/-->$/, '')
      .trim()
      .replace(/^(?:\/\/\s*)?<!\[CDATA\[/, '')
      .replace(/(?:\/\/\s*)?\]\]>$/, '')
      .trim()
      .replace(/;+$/, '')
      .trim()
    if (cleaned === '' || cleaned === raw)
      return { ok: false, value: undefined }
    try {
      return { ok: true, value: JSON.parse(cleaned) }
    } catch {
      return { ok: false, value: undefined }
    }
  }
}

function collectRoots(
  value: unknown,
  inherited: RootMeta | null,
  roots: Set<JsonLdNode>,
  depth: number
): void {
  if (depth > MAX_DEPTH) return
  if (Array.isArray(value)) {
    for (const item of value) collectRoots(item, inherited, roots, depth + 1)
    return
  }
  if (!isObject(value)) return

  const ownContext = value['@context']
  const meta: RootMeta =
    ownContext !== undefined
      ? { context: ownContext, scope: value }
      : (inherited ?? { context: undefined, scope: value })

  if (value['@graph'] !== undefined) {
    collectRoots(value['@graph'], meta, roots, depth + 1)
    // A bare `{ "@context", "@graph" }` wrapper is not an entity itself.
    if (value['@type'] === undefined) return
  }
  if (!roots.has(value)) {
    roots.add(value)
    ROOT_META.set(value, meta)
  }
}

function collectNodes(
  value: unknown,
  nodes: JsonLdNode[],
  seen: Set<object>,
  depth: number
): void {
  if (typeof value !== 'object' || value === null) return
  if (depth > MAX_DEPTH || seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) {
    for (const item of value) collectNodes(item, nodes, seen, depth + 1)
    return
  }
  const node = value as JsonLdNode
  if (nodeTypes(node).length > 0) nodes.push(node)
  for (const [key, child] of Object.entries(node)) {
    if (key === '@context') continue
    collectNodes(child, nodes, seen, depth + 1)
  }
}

function schemaOrgTypeName(iri: string): string | null {
  if (!/schema\.org/i.test(iri)) return null
  const segments = iri.split(/[/#]/).filter((segment) => segment !== '')
  const last = segments[segments.length - 1]
  if (!last || /schema\.org$/i.test(last)) return null
  return last
}

export function parseStructuredData($: CheerioAPI): ParsedStructuredData {
  const roots = new Set<JsonLdNode>()
  let blocks = 0
  let parseErrors = 0

  $('script[type]').each((_, el) => {
    const type = ($(el).attr('type') ?? '').trim().toLowerCase()
    if (!type.startsWith('application/ld+json')) return
    const raw = ($(el).html() ?? $(el).text() ?? '').trim()
    if (raw === '') return
    blocks += 1
    const parsed = parseJsonLenient(raw)
    if (!parsed.ok) {
      parseErrors += 1
      return
    }
    collectRoots(parsed.value, null, roots, 0)
  })
  const rootNodes = [...roots]

  const nodes: JsonLdNode[] = []
  const seen = new Set<object>()
  for (const root of rootNodes) collectNodes(root, nodes, seen, 0)

  const typeSet = new Set<string>()
  for (const node of nodes) {
    for (const type of nodeTypes(node)) typeSet.add(type)
  }
  const types = [...typeSet]

  const microdataTypes: string[] = []
  let hasMicrodata = false
  $('[itemscope][itemtype]').each((_, el) => {
    const itemtype = $(el).attr('itemtype') ?? ''
    for (const iri of itemtype.split(/\s+/)) {
      if (!/schema\.org/i.test(iri)) continue
      hasMicrodata = true
      const name = schemaOrgTypeName(iri)
      if (name && !microdataTypes.includes(name)) microdataTypes.push(name)
    }
  })

  const hasRdfa =
    $('[vocab*="schema.org"]').length > 0 ||
    $('[typeof*="schema.org"]').length > 0 ||
    ($('[prefix*="schema.org"]').length > 0 && $('[typeof]').length > 0)

  return {
    nodes,
    rootNodes,
    types,
    blocks,
    parseErrors,
    hasMicrodata,
    microdataTypes,
    hasRdfa,
  }
}

// ---------------------------------------------------------------------------
// Rule engine
// ---------------------------------------------------------------------------

/** A property path (`"offers.price"`), or a list of alternatives where one is enough. */
type PropSpec = string | readonly string[]

interface RuleContext {
  node: JsonLdNode
  /** Type name as written on the node — used in messages. */
  type: string
  /** True when the node is validated where it sits inside another node. */
  nested: boolean
  /** Enclosing node when `nested`. */
  parent: JsonLdNode | null
  /** Follow an `{"@id"}` reference to its node when it is defined on the page. */
  resolve: (value: unknown) => unknown
  /** Is the dotted path present (non-empty) on `from` (default: the node)? */
  has: (path: string, from?: JsonLdNode) => boolean
  error: (message: string, property?: string) => void
  warn: (message: string, property?: string) => void
}

interface SchemaRule {
  /** Google feature name. */
  feature: string
  reference?: string
  /** False when the markup feeds a non-rich-result feature (e.g. site names). Default true. */
  richResult?: boolean
  /** Set when Google no longer shows the feature: the message becomes the single warning. */
  deprecated?: string
  /** Extra gate: only treat the node as a candidate for this feature when true. */
  applies?: (node: JsonLdNode) => boolean
  required?: readonly PropSpec[]
  recommended?: readonly PropSpec[]
  /** Properties that should hold ISO 8601 dates. */
  dates?: readonly string[]
  /** Properties that should hold ISO 8601 durations. */
  durations?: readonly string[]
  custom?: (ctx: RuleContext) => void
}

const DOCS =
  'https://developers.google.com/search/docs/appearance/structured-data'

// --- format checks ---------------------------------------------------------

const ISO_DATE_TIME =
  /^(\d{4})-(\d{2})(?:-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s?(?:Z|[+-]\d{2}(?::?\d{2})?)?)?)?$/i
const ISO_BASIC_DATE_TIME =
  /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(?:Z|[+-]\d{2}(?::?\d{2})?)?)?$/i
const ISO_DURATION =
  /^P(?!$)(?:\d+(?:[.,]\d+)?Y)?(?:\d+(?:[.,]\d+)?M)?(?:\d+(?:[.,]\d+)?W)?(?:\d+(?:[.,]\d+)?D)?(?:T(?=\d)(?:\d+(?:[.,]\d+)?H)?(?:\d+(?:[.,]\d+)?M)?(?:\d+(?:[.,]\d+)?S)?)?$/i

function isIsoDate(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const text = value.trim()
  if (/^\d{4}$/.test(text)) return true
  const match = ISO_DATE_TIME.exec(text) ?? ISO_BASIC_DATE_TIME.exec(text)
  if (!match) return false
  const month = Number(match[2])
  const day = match[3] === undefined ? 1 : Number(match[3])
  const hour = match[4] === undefined ? 0 : Number(match[4])
  const minute = match[5] === undefined ? 0 : Number(match[5])
  const second = match[6] === undefined ? 0 : Number(match[6])
  return (
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= 31 &&
    hour <= 24 &&
    minute <= 59 &&
    second <= 60
  )
}

function isIsoDuration(value: unknown): boolean {
  return typeof value === 'string' && ISO_DURATION.test(value.trim())
}

/** Relative = no scheme and not protocol-relative. */
function isRelativeUrl(value: string): boolean {
  const text = value.trim()
  if (text === '') return false
  return !/^[a-z][a-z0-9+.-]*:/i.test(text) && !text.startsWith('//')
}

/** Plain numbers only — fractions ("6/10"), percentages ("60%") and text return null. */
function plainNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && /^\s*-?\d+(?:\.\d+)?\s*$/.test(value)) {
    return Number(value)
  }
  return null
}

// --- shared custom checks ---------------------------------------------------

const ABSOLUTE_URL_PROPS = ['image', 'logo', 'url', 'thumbnailUrl'] as const

function urlStrings(value: unknown, ctx: RuleContext): string[] {
  const out: string[] = []
  for (const raw of asArray(value)) {
    const item = ctx.resolve(raw)
    if (typeof item === 'string') {
      out.push(item)
    } else if (isObject(item)) {
      for (const key of ['url', 'contentUrl']) {
        const inner = prop(item, key)
        if (typeof inner === 'string') out.push(inner)
      }
    }
  }
  return out
}

function checkAbsoluteUrls(ctx: RuleContext): void {
  for (const key of ABSOLUTE_URL_PROPS) {
    const relative = urlStrings(prop(ctx.node, key), ctx).find(isRelativeUrl)
    if (relative !== undefined) {
      ctx.warn(
        `${ctx.type} "${key}" should be an absolute URL (found "${preview(relative)}")`,
        key
      )
    }
  }
}

function checkAuthors(ctx: RuleContext): void {
  for (const raw of asArray(prop(ctx.node, 'author'))) {
    const author = ctx.resolve(raw)
    if (isMissing(author)) continue
    if (typeof author === 'string') {
      ctx.warn(
        `${ctx.type} "author" should be a Person or Organization object with "name" and "url" rather than plain text`,
        'author'
      )
    } else if (isObject(author) && !isReference(author)) {
      if (!ctx.has('name', author)) {
        ctx.warn(
          `${ctx.type} is missing "author.name" (recommended)`,
          'author.name'
        )
      }
      if (!ctx.has('url', author) && !ctx.has('sameAs', author)) {
        ctx.warn(
          `${ctx.type} is missing "author.url" (recommended)`,
          'author.url'
        )
      }
    }
  }
}

/**
 * Types Google documents as NOT eligible for review snippets. A denylist (not
 * an allowlist of supported types) so unknown subtypes are never flagged.
 */
const REVIEW_UNSUPPORTED_TARGETS = new Set([
  'AboutPage',
  'Article',
  'Blog',
  'BlogPosting',
  'Brand',
  'CollectionPage',
  'ContactPage',
  'CreativeWork',
  'FAQPage',
  'ItemPage',
  'JobPosting',
  'NewsArticle',
  'Offer',
  'Person',
  'Place',
  'Service',
  'Thing',
  'WebPage',
  'WebSite',
])

function checkReviewTarget(ctx: RuleContext, target: unknown): void {
  if (!isObject(target)) return
  const types = nodeTypes(target)
  if (types.length === 0) return
  if (!types.every((type) => REVIEW_UNSUPPORTED_TARGETS.has(type))) return
  ctx.warn(
    `Google does not show review snippets for ${types[0]}; supported types include Product, LocalBusiness, Organization, Recipe, Event, Course, Book, Movie and SoftwareApplication`,
    'itemReviewed'
  )
}

/** `itemReviewed` is required at root level; nested ratings inherit the parent item. */
function checkItemReviewed(ctx: RuleContext): void {
  if (ctx.nested) {
    checkReviewTarget(ctx, ctx.parent)
    return
  }
  const raw = prop(ctx.node, 'itemReviewed')
  if (isMissing(raw)) {
    ctx.error(
      `${ctx.type} is missing "itemReviewed" (required)`,
      'itemReviewed'
    )
    return
  }
  const target = asArray(raw).map(ctx.resolve).find(isObject)
  if (!target || isReference(target)) return
  if (!ctx.has('name', target)) {
    ctx.error(
      `${ctx.type} is missing "itemReviewed.name" (required)`,
      'itemReviewed.name'
    )
  }
  checkReviewTarget(ctx, target)
}

function checkRatingScale(
  ctx: RuleContext,
  rating: JsonLdNode,
  property: string
): void {
  const raw = prop(rating, 'ratingValue')
  if (isMissing(raw)) return
  if (typeof raw === 'string' && /^\s*\d+,\d+\s*$/.test(raw)) {
    ctx.warn(
      `${ctx.type} "${property}" should use a dot as the decimal separator (found "${preview(raw)}")`,
      property
    )
    return
  }
  const value = plainNumber(raw)
  if (value === null) return
  // Google's default scale is 1-5. A bound that is present but not a plain
  // number (e.g. "100%") means the scale is unknown: skip rather than guess.
  const bounds = (['bestRating', 'worstRating'] as const).map((key) => {
    const bound = prop(rating, key)
    return isMissing(bound) ? undefined : plainNumber(bound)
  })
  if (bounds.includes(null)) return
  const best = bounds[0] ?? 5
  const worst = bounds[1] ?? 1
  if (value > best || value < worst) {
    ctx.error(
      `${ctx.type} "${property}" ${value} is outside the ${worst}-${best} rating scale`,
      property
    )
  }
}

function checkOffers(ctx: RuleContext, offersValue: unknown): void {
  for (const raw of asArray(offersValue)) {
    const offer = ctx.resolve(raw)
    if (!isObject(offer) || isReference(offer) || isMissing(offer)) continue
    const types = nodeTypes(offer)
    const isAggregate =
      types.includes('AggregateOffer') ||
      (types.length === 0 && ctx.has('lowPrice', offer))

    if (isAggregate) {
      if (!ctx.has('lowPrice', offer)) {
        ctx.error(
          `${ctx.type} AggregateOffer is missing "lowPrice" (required)`,
          'offers.lowPrice'
        )
      }
      if (!ctx.has('priceCurrency', offer)) {
        ctx.error(
          `${ctx.type} AggregateOffer is missing "priceCurrency" (required)`,
          'offers.priceCurrency'
        )
      }
      continue
    }

    const hasPrice =
      ctx.has('price', offer) || ctx.has('priceSpecification.price', offer)
    if (!hasPrice) {
      ctx.error(
        `${ctx.type} offer is missing "price" (required)`,
        'offers.price'
      )
    } else {
      const price = prop(offer, 'price')
      if (
        typeof price === 'string' &&
        price.trim() !== '' &&
        !/^\s*-?\d+(?:[.,]\d+)*\s*$/.test(price)
      ) {
        ctx.warn(
          `${ctx.type} offer "price" should be a plain number without currency symbols (found "${preview(price)}")`,
          'offers.price'
        )
      }
      if (
        !ctx.has('priceCurrency', offer) &&
        !ctx.has('priceSpecification.priceCurrency', offer)
      ) {
        ctx.warn(
          `${ctx.type} offer is missing "priceCurrency" (recommended; required for merchant listings)`,
          'offers.priceCurrency'
        )
      }
    }
    if (!ctx.has('availability', offer)) {
      ctx.warn(
        `${ctx.type} offer is missing "availability" (recommended)`,
        'offers.availability'
      )
    }
  }
}

// --- type families ----------------------------------------------------------

const ARTICLE_TYPES = [
  'Article',
  'NewsArticle',
  'BlogPosting',
  'TechArticle',
  'ScholarlyArticle',
  'Report',
  'LiveBlogPosting',
  'AnalysisNewsArticle',
  'BackgroundNewsArticle',
  'OpinionNewsArticle',
  'ReportageNewsArticle',
  'ReviewNewsArticle',
  'AdvertiserContentArticle',
  'SatiricalArticle',
]

const PRODUCT_TYPES = ['Product', 'ProductGroup']

const ORGANIZATION_TYPES = [
  'Organization',
  'Airline',
  'CollegeOrUniversity',
  'Consortium',
  'Cooperative',
  'Corporation',
  'EducationalOrganization',
  'FundingAgency',
  'GovernmentOrganization',
  'LibrarySystem',
  'MedicalOrganization',
  'NGO',
  'NewsMediaOrganization',
  'OnlineBusiness',
  'OnlineStore',
  'ResearchOrganization',
  'School',
  'SearchRescueOrganization',
  'SportsOrganization',
  'WorkersUnion',
]

const LOCAL_BUSINESS_TYPES = [
  'LocalBusiness',
  'AccountingService',
  'AmusementPark',
  'AnimalShelter',
  'ArtGallery',
  'Attorney',
  'AutoBodyShop',
  'AutoDealer',
  'AutoPartsStore',
  'AutoRental',
  'AutoRepair',
  'AutoWash',
  'AutomatedTeller',
  'AutomotiveBusiness',
  'Bakery',
  'BankOrCreditUnion',
  'BarOrPub',
  'BeautySalon',
  'BedAndBreakfast',
  'BikeStore',
  'BookStore',
  'BowlingAlley',
  'Brewery',
  'CafeOrCoffeeShop',
  'Campground',
  'Casino',
  'ChildCare',
  'ClothingStore',
  'ComedyClub',
  'ComputerStore',
  'ConvenienceStore',
  'DaySpa',
  'Dentist',
  'DepartmentStore',
  'Dermatology',
  'Distillery',
  'DryCleaningOrLaundry',
  'Electrician',
  'ElectronicsStore',
  'EmergencyService',
  'EmploymentAgency',
  'EntertainmentBusiness',
  'ExerciseGym',
  'FastFoodRestaurant',
  'FinancialService',
  'FireStation',
  'Florist',
  'FoodEstablishment',
  'FurnitureStore',
  'GardenStore',
  'GasStation',
  'GeneralContractor',
  'GolfCourse',
  'GovernmentOffice',
  'GroceryStore',
  'HVACBusiness',
  'HairSalon',
  'HardwareStore',
  'HealthAndBeautyBusiness',
  'HealthClub',
  'HobbyShop',
  'HomeAndConstructionBusiness',
  'HomeGoodsStore',
  'Hospital',
  'Hostel',
  'Hotel',
  'HousePainter',
  'IceCreamShop',
  'InsuranceAgency',
  'InternetCafe',
  'JewelryStore',
  'LegalService',
  'Library',
  'LiquorStore',
  'Locksmith',
  'LodgingBusiness',
  'MedicalBusiness',
  'MedicalClinic',
  'MensClothingStore',
  'MobilePhoneStore',
  'Motel',
  'MotorcycleDealer',
  'MotorcycleRepair',
  'MovieRentalStore',
  'MovieTheater',
  'MovingCompany',
  'MusicStore',
  'NailSalon',
  'NightClub',
  'Notary',
  'OfficeEquipmentStore',
  'Optician',
  'OutletStore',
  'PawnShop',
  'PetStore',
  'Pharmacy',
  'Physician',
  'Plumber',
  'PoliceStation',
  'PostOffice',
  'ProfessionalService',
  'PublicSwimmingPool',
  'RadioStation',
  'RealEstateAgent',
  'RecyclingCenter',
  'Resort',
  'Restaurant',
  'RoofingContractor',
  'SelfStorage',
  'ShoeStore',
  'ShoppingCenter',
  'SkiResort',
  'SportingGoodsStore',
  'SportsActivityLocation',
  'SportsClub',
  'StadiumOrArena',
  'Store',
  'TattooParlor',
  'TelevisionStation',
  'TennisComplex',
  'TireShop',
  'TouristInformationCenter',
  'ToyStore',
  'TravelAgency',
  'WholesaleStore',
  'Winery',
]

const EVENT_TYPES = [
  'Event',
  'BusinessEvent',
  'ChildrensEvent',
  'ComedyEvent',
  'DanceEvent',
  'EducationEvent',
  'EventSeries',
  'ExhibitionEvent',
  'Festival',
  'FoodEvent',
  'Hackathon',
  'LiteraryEvent',
  'MusicEvent',
  'SaleEvent',
  'ScreeningEvent',
  'SocialEvent',
  'SportsEvent',
  'TheaterEvent',
  'VisualArtsEvent',
]

const SOFTWARE_TYPES = [
  'SoftwareApplication',
  'WebApplication',
  'MobileApplication',
  'VideoGame',
]

const REVIEW_TYPES = ['Review', 'CriticReview', 'EmployerReview', 'UserReview']

const AGGREGATE_RATING_TYPES = ['AggregateRating', 'EmployerAggregateRating']

const DISCUSSION_TYPES = ['DiscussionForumPosting', 'SocialMediaPosting']

const ESTIMATED_SALARY_TYPES = ['Occupation', 'OccupationAggregationByEmployer']

const PROFILE_ENTITY_TYPES = new Set([
  'Person',
  ...ORGANIZATION_TYPES,
  ...LOCAL_BUSINESS_TYPES,
])

// --- per-feature custom checks ----------------------------------------------

function articleChecks(ctx: RuleContext): void {
  checkAuthors(ctx)
  const headline = prop(ctx.node, 'headline')
  if (typeof headline === 'string' && headline.trim().length > 110) {
    ctx.warn(
      `${ctx.type} "headline" is ${headline.trim().length} characters; keep it concise (long titles may be truncated in Google results)`,
      'headline'
    )
  }
}

function productChecks(ctx: RuleContext): void {
  const variants = asArray(prop(ctx.node, 'hasVariant'))
    .map(ctx.resolve)
    .filter(isObject)
  const variantsCarryOffers = variants.some(
    (variant) => isReference(variant) || ctx.has('offers', variant)
  )
  const hasOwn =
    ctx.has('offers') || ctx.has('review') || ctx.has('aggregateRating')
  if (!hasOwn && !variantsCarryOffers) {
    ctx.error(
      `${ctx.type} needs at least one of ${quoteList(['offers', 'review', 'aggregateRating'], 'or')} (required)`,
      'offers|review|aggregateRating'
    )
  }
  checkOffers(ctx, prop(ctx.node, 'offers'))
  for (const variant of variants) {
    if (!isReference(variant)) checkOffers(ctx, prop(variant, 'offers'))
  }
}

function breadcrumbChecks(ctx: RuleContext): void {
  const elements = prop(ctx.node, 'itemListElement')
  if (isMissing(elements)) return // reported by the declarative `required` list
  const items = asArray(elements).map(ctx.resolve).filter(isObject)
  if (items.length < 2) {
    ctx.error(`${ctx.type} needs at least 2 ListItems`, 'itemListElement')
  }

  const positions = items.map((item) => plainNumber(prop(item, 'position')))
  const ordered = positions.every((position) => position !== null)
    ? items
        .map((item, index) => ({ item, position: positions[index] ?? 0 }))
        .sort((a, b) => a.position - b.position)
        .map((entry) => entry.item)
    : items

  ordered.forEach((listItem, index) => {
    if (isReference(listItem)) return
    const label = `${ctx.type} ListItem ${index + 1}`
    const isLast = index === ordered.length - 1

    if (!ctx.has('position', listItem)) {
      ctx.error(
        `${label} is missing "position" (required)`,
        'itemListElement.position'
      )
    }

    const target = asArray(prop(listItem, 'item')).map(ctx.resolve)[0]
    const targetHasName =
      isObject(target) && (isReference(target) || ctx.has('name', target))
    if (!ctx.has('name', listItem) && !targetHasName) {
      ctx.error(`${label} is missing "name" (required)`, 'itemListElement.name')
    }

    let url: unknown = target
    if (isObject(target)) {
      url = isMissing(target['@id']) ? prop(target, 'url') : target['@id']
    }
    if (isMissing(url)) {
      if (!isLast) {
        ctx.error(
          `${label} is missing "item" (a URL is required for every breadcrumb except the last)`,
          'itemListElement.item'
        )
      }
    } else if (typeof url === 'string' && isRelativeUrl(url)) {
      ctx.warn(
        `${label} "item" should be an absolute URL (found "${preview(url)}")`,
        'itemListElement.item'
      )
    }
  })
}

function eventChecks(ctx: RuleContext): void {
  const locations = asArray(prop(ctx.node, 'location'))
    .map(ctx.resolve)
    .filter((location) => !isMissing(location))
  if (locations.length === 0) return // reported by the declarative `required` list

  const physical = locations.filter(
    (location) =>
      !(isObject(location) && nodeTypes(location).includes('VirtualLocation'))
  )
  if (physical.length === 0) {
    ctx.warn(
      `${ctx.type} only has a VirtualLocation; Google shows event rich results only for events with a physical location`,
      'location'
    )
    return
  }
  const hasAddress = physical.some(
    (location) =>
      isObject(location) &&
      (isReference(location) ||
        nodeTypes(location).includes('PostalAddress') ||
        ctx.has('address', location))
  )
  if (hasAddress) return
  if (physical.every((location) => typeof location === 'string')) {
    ctx.warn(
      `${ctx.type} "location" should be a Place with an "address" rather than plain text`,
      'location'
    )
  } else {
    ctx.error(
      `${ctx.type} is missing "location.address" (required)`,
      'location.address'
    )
  }
}

function jobPostingChecks(ctx: RuleContext): void {
  const remote = asArray(prop(ctx.node, 'jobLocationType')).some(
    (value) =>
      typeof value === 'string' && value.toUpperCase().includes('TELECOMMUTE')
  )
  const hasLocation = ctx.has('jobLocation')
  const hasApplicantArea = ctx.has('applicantLocationRequirements')
  if (hasLocation) return
  if (hasApplicantArea) {
    if (!remote) {
      ctx.warn(
        `${ctx.type} has "applicantLocationRequirements" but no "jobLocation"; set "jobLocationType" to "TELECOMMUTE" for fully remote jobs`,
        'jobLocationType'
      )
    }
    return
  }
  if (remote) {
    ctx.error(
      `Remote ${ctx.type} needs "applicantLocationRequirements" (required when there is no "jobLocation")`,
      'applicantLocationRequirements'
    )
  } else {
    ctx.error(`${ctx.type} is missing "jobLocation" (required)`, 'jobLocation')
  }
}

function reviewChecks(ctx: RuleContext): void {
  checkItemReviewed(ctx)
  const rating = asArray(prop(ctx.node, 'reviewRating'))
    .map(ctx.resolve)
    .find(isObject)
  if (rating && !isReference(rating)) {
    checkRatingScale(ctx, rating, 'reviewRating.ratingValue')
  }
}

function aggregateRatingChecks(ctx: RuleContext): void {
  checkItemReviewed(ctx)
  checkRatingScale(ctx, ctx.node, 'ratingValue')
  const counts = ['ratingCount', 'reviewCount']
    .filter((key) => ctx.has(key))
    .map((key) => ({ key, value: plainNumber(prop(ctx.node, key)) }))
  if (
    counts.length > 0 &&
    counts.every((count) => count.value !== null && count.value <= 0)
  ) {
    ctx.error(
      `${ctx.type} "${counts[0].key}" must be a positive number`,
      counts[0].key
    )
  }
}

function softwareChecks(ctx: RuleContext): void {
  const offers = asArray(prop(ctx.node, 'offers'))
    .map(ctx.resolve)
    .filter((offer) => !isMissing(offer))
  const hasPrice = offers.some(
    (offer) =>
      isObject(offer) &&
      (isReference(offer) ||
        ctx.has('price', offer) ||
        ctx.has('priceSpecification.price', offer) ||
        ctx.has('lowPrice', offer))
  )
  if (!hasPrice) {
    ctx.error(
      `${ctx.type} is missing "offers.price" (required; use 0 for free apps)`,
      'offers.price'
    )
  }
  const types = nodeTypes(ctx.node)
  if (types.includes('VideoGame') && types.length === 1) {
    ctx.warn(
      'VideoGame alone does not produce a software app rich result; co-type it, e.g. ["VideoGame", "MobileApplication"]',
      '@type'
    )
  }
}

function profilePageChecks(ctx: RuleContext): void {
  const entity = asArray(prop(ctx.node, 'mainEntity'))
    .map(ctx.resolve)
    .find(isObject)
  if (!entity || isReference(entity)) return
  if (!ctx.has('name', entity) && !ctx.has('alternateName', entity)) {
    ctx.error(
      `${ctx.type} is missing "mainEntity.name" (required)`,
      'mainEntity.name'
    )
  }
  const types = nodeTypes(entity)
  if (
    types.length > 0 &&
    !types.some((type) => PROFILE_ENTITY_TYPES.has(type))
  ) {
    ctx.warn(
      `${ctx.type} "mainEntity" should be a Person or Organization (found ${types[0]})`,
      'mainEntity'
    )
  }
}

function discussionChecks(ctx: RuleContext): void {
  const hasContent = ctx.has('text') || ctx.has('image') || ctx.has('video')
  // Google waives the content requirement for posts that only point at another URL.
  if (!hasContent && !ctx.has('url')) {
    ctx.error(
      `${ctx.type} needs at least one of ${quoteList(['text', 'image', 'video'], 'or')} (required)`,
      'text|image|video'
    )
  }
}

function qaPageChecks(ctx: RuleContext): void {
  const questions = asArray(prop(ctx.node, 'mainEntity'))
    .map(ctx.resolve)
    .filter(isObject)
  for (const question of questions) {
    if (isReference(question)) continue
    for (const key of ['name', 'answerCount']) {
      if (!ctx.has(key, question)) {
        ctx.error(
          `${ctx.type} Question is missing "${key}" (required)`,
          `mainEntity.${key}`
        )
      }
    }
    const answers = (['acceptedAnswer', 'suggestedAnswer'] as const).flatMap(
      (key) =>
        asArray(prop(question, key))
          .map(ctx.resolve)
          .filter((answer) => !isMissing(answer))
          .map((answer) => ({ key, answer }))
    )
    if (answers.length === 0) {
      ctx.error(
        `${ctx.type} Question needs ${quoteList(['acceptedAnswer', 'suggestedAnswer'], 'or')} (required)`,
        'mainEntity.acceptedAnswer|mainEntity.suggestedAnswer'
      )
    }
    for (const { key, answer } of answers) {
      if (!isObject(answer) || isReference(answer)) continue
      if (!ctx.has('text', answer)) {
        ctx.error(
          `${ctx.type} Answer is missing "text" (required)`,
          `mainEntity.${key}.text`
        )
      }
    }
  }
}

function datasetChecks(ctx: RuleContext): void {
  const description = prop(ctx.node, 'description')
  if (typeof description !== 'string') return
  const length = description.trim().length
  if (length > 0 && (length < 50 || length > 5000)) {
    ctx.warn(
      `${ctx.type} "description" should be between 50 and 5000 characters (found ${length})`,
      'description'
    )
  }
}

/** A ListItem, or an untyped object sitting where a ListItem is expected. */
function isListItemLike(value: unknown): value is JsonLdNode {
  if (!isObject(value) || isReference(value)) return false
  const types = nodeTypes(value)
  return types.length === 0 || types.includes('ListItem')
}

/**
 * Carousels are built from ListItems. An ItemList that holds plain text or
 * Things directly is valid schema.org but not a carousel candidate.
 */
function isCarouselCandidate(node: JsonLdNode): boolean {
  const elements = prop(node, 'itemListElement')
  return isMissing(elements) || asArray(elements).some(isListItemLike)
}

function itemListChecks(ctx: RuleContext): void {
  let listItems = 0
  let missingPosition = 0
  let missingUrl = 0
  for (const raw of asArray(prop(ctx.node, 'itemListElement'))) {
    const element = ctx.resolve(raw)
    if (!isListItemLike(element)) continue
    listItems += 1
    if (!ctx.has('position', element)) missingPosition += 1
    if (!ctx.has('url', element) && !ctx.has('item', element)) missingUrl += 1
  }
  if (missingPosition > 0) {
    ctx.error(
      `${ctx.type} has ${missingPosition} of ${listItems} ListItems missing "position" (required)`,
      'itemListElement.position'
    )
  }
  if (missingUrl > 0) {
    ctx.error(
      `${ctx.type} has ${missingUrl} of ${listItems} ListItems missing "url" or "item" (required)`,
      'itemListElement.url'
    )
  }
}

function webSiteChecks(ctx: RuleContext): void {
  for (const key of ['name', 'url']) {
    if (!ctx.has(key)) {
      ctx.warn(
        `${ctx.type} is missing "${key}" (needed for Google site names)`,
        key
      )
    }
  }
  const hasSearchAction = asArray(prop(ctx.node, 'potentialAction'))
    .map(ctx.resolve)
    .some(
      (action) => isObject(action) && nodeTypes(action).includes('SearchAction')
    )
  if (hasSearchAction) {
    ctx.warn(
      `${ctx.type} "potentialAction" SearchAction targets the sitelinks search box, which Google retired in November 2024; the markup is harmless but unused`,
      'potentialAction'
    )
  }
}

const IMAGE_LICENSE_PROPS = [
  'creator',
  'creditText',
  'copyrightNotice',
  'license',
]

function deprecatedMessage(feature: string, detail: string): string {
  return `${feature} rich results are no longer shown by Google Search${detail}; the markup is harmless but unused`
}

// --- the rule table ----------------------------------------------------------

/**
 * Declarative rule table: canonical type → Google feature requirements.
 * `required` entries become errors, `recommended` entries warnings; an array
 * entry means "at least one of". Add `custom` for anything conditional.
 */
const RULES: Readonly<Record<string, SchemaRule>> = {
  Article: {
    feature: 'Article',
    reference: `${DOCS}/article`,
    recommended: [
      'headline',
      'image',
      'datePublished',
      'dateModified',
      'author',
    ],
    dates: ['datePublished', 'dateModified'],
    custom: articleChecks,
  },
  Product: {
    feature: 'Product snippet',
    reference: `${DOCS}/product-snippet`,
    required: ['name'],
    recommended: [
      'image',
      'description',
      [
        'sku',
        'gtin',
        'gtin8',
        'gtin12',
        'gtin13',
        'gtin14',
        'mpn',
        'isbn',
        'productGroupID',
      ],
      'brand',
    ],
    custom: productChecks,
  },
  BreadcrumbList: {
    feature: 'Breadcrumb',
    reference: `${DOCS}/breadcrumb`,
    required: ['itemListElement'],
    custom: breadcrumbChecks,
  },
  Organization: {
    feature: 'Organization',
    reference: `${DOCS}/organization`,
    recommended: ['name', 'url', 'logo', ['sameAs', 'contactPoint']],
  },
  LocalBusiness: {
    feature: 'Local business',
    reference: `${DOCS}/local-business`,
    required: ['name', 'address'],
    recommended: [
      'telephone',
      ['openingHoursSpecification', 'openingHours'],
      'geo',
      'url',
      'priceRange',
    ],
  },
  Event: {
    feature: 'Event',
    reference: `${DOCS}/event`,
    required: ['name', 'startDate', 'location'],
    recommended: [
      'endDate',
      'description',
      'image',
      'offers',
      'eventStatus',
      'organizer',
      'performer',
    ],
    dates: ['startDate', 'endDate'],
    custom: eventChecks,
  },
  Recipe: {
    feature: 'Recipe',
    reference: `${DOCS}/recipe`,
    required: ['name', 'image'],
    recommended: [
      'recipeIngredient',
      'recipeInstructions',
      'author',
      'datePublished',
      'description',
      'prepTime',
      'cookTime',
      'totalTime',
      'nutrition',
      'aggregateRating',
    ],
    dates: ['datePublished'],
    durations: ['prepTime', 'cookTime', 'totalTime'],
  },
  VideoObject: {
    feature: 'Video',
    reference: `${DOCS}/video`,
    required: ['name', 'thumbnailUrl', 'uploadDate'],
    recommended: ['description', ['contentUrl', 'embedUrl'], 'duration'],
    dates: ['uploadDate'],
    durations: ['duration'],
  },
  JobPosting: {
    feature: 'Job posting',
    reference: `${DOCS}/job-posting`,
    required: ['title', 'description', 'datePosted', 'hiringOrganization'],
    recommended: ['validThrough', 'employmentType', 'baseSalary', 'identifier'],
    dates: ['datePosted', 'validThrough'],
    custom: jobPostingChecks,
  },
  Review: {
    feature: 'Review snippet',
    reference: `${DOCS}/review-snippet`,
    required: ['author', 'reviewRating', 'reviewRating.ratingValue'],
    custom: reviewChecks,
  },
  AggregateRating: {
    feature: 'Review snippet',
    reference: `${DOCS}/review-snippet`,
    required: ['ratingValue', ['ratingCount', 'reviewCount']],
    custom: aggregateRatingChecks,
  },
  SoftwareApplication: {
    feature: 'Software app',
    reference: `${DOCS}/software-app`,
    required: ['name', ['aggregateRating', 'review']],
    recommended: ['applicationCategory', 'operatingSystem'],
    custom: softwareChecks,
  },
  Course: {
    feature: 'Course list',
    reference: `${DOCS}/course`,
    required: ['name', 'description'],
    recommended: ['provider'],
  },
  ProfilePage: {
    feature: 'Profile page',
    reference: `${DOCS}/profile-page`,
    required: ['mainEntity'],
    custom: profilePageChecks,
  },
  DiscussionForumPosting: {
    feature: 'Discussion forum',
    reference: `${DOCS}/discussion-forum`,
    required: ['author', 'author.name', 'datePublished'],
    recommended: ['headline', 'url'],
    dates: ['datePublished', 'dateModified'],
    custom: discussionChecks,
  },
  QAPage: {
    feature: 'Q&A',
    reference: `${DOCS}/qapage`,
    required: ['mainEntity'],
    custom: qaPageChecks,
  },
  Dataset: {
    feature: 'Dataset',
    reference: `${DOCS}/dataset`,
    required: ['name', 'description'],
    custom: datasetChecks,
  },
  ImageObject: {
    feature: 'Image metadata',
    reference: `${DOCS}/image-license-metadata`,
    // A plain ImageObject (no licensing/credit info) is not an image-metadata candidate.
    applies: (node) =>
      IMAGE_LICENSE_PROPS.some((key) => !isMissing(prop(node, key))),
    required: ['contentUrl', IMAGE_LICENSE_PROPS],
  },
  ItemList: {
    feature: 'Carousel',
    reference: `${DOCS}/carousel`,
    applies: isCarouselCandidate,
    required: ['itemListElement'],
    custom: itemListChecks,
  },
  Movie: {
    feature: 'Movie',
    reference: `${DOCS}/movie`,
    required: ['name', 'image'],
    recommended: ['dateCreated', 'director'],
  },
  WebSite: {
    feature: 'Site name',
    reference:
      'https://developers.google.com/search/docs/appearance/site-names',
    richResult: false,
    custom: webSiteChecks,
  },

  // Features Google has retired. Never an error: the markup is simply unused.
  FAQPage: {
    feature: 'FAQ',
    deprecated: deprecatedMessage('FAQ', ''),
  },
  HowTo: {
    feature: 'How-to',
    deprecated: deprecatedMessage('How-to', ' (removed in 2023)'),
  },
  SpecialAnnouncement: {
    feature: 'Special announcement',
    deprecated: deprecatedMessage('Special announcement', ' (retired in 2025)'),
  },
  ClaimReview: {
    feature: 'Fact check',
    deprecated: deprecatedMessage(
      'Fact check (ClaimReview)',
      ' (phased out from 2025)'
    ),
  },
  Occupation: {
    feature: 'Estimated salary',
    deprecated: deprecatedMessage('Estimated salary', ' (retired in 2025)'),
  },
}

const TYPE_TO_RULE = new Map<string, string>()
for (const key of Object.keys(RULES)) TYPE_TO_RULE.set(key, key)
const FAMILIES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['Article', ARTICLE_TYPES],
  ['Product', PRODUCT_TYPES],
  ['Organization', ORGANIZATION_TYPES],
  ['LocalBusiness', LOCAL_BUSINESS_TYPES],
  ['Event', EVENT_TYPES],
  ['SoftwareApplication', SOFTWARE_TYPES],
  ['Review', REVIEW_TYPES],
  ['AggregateRating', AGGREGATE_RATING_TYPES],
  ['DiscussionForumPosting', DISCUSSION_TYPES],
  ['Occupation', ESTIMATED_SALARY_TYPES],
]
for (const [rule, family] of FAMILIES) {
  for (const type of family) TYPE_TO_RULE.set(type, rule)
}

/**
 * Typed children that are validated where they sit inside another node, in
 * addition to root-level entities. `allowUntyped`: Google infers the type from
 * the property, so `"aggregateRating": { "ratingValue": 4 }` is still a rating.
 */
const NESTED_SLOTS: ReadonlyArray<{
  props: readonly string[]
  rule: string
  allowUntyped: boolean
}> = [
  { props: ['aggregateRating'], rule: 'AggregateRating', allowUntyped: true },
  { props: ['review', 'reviews'], rule: 'Review', allowUntyped: true },
  { props: ['video'], rule: 'VideoObject', allowUntyped: false },
  { props: ['breadcrumb'], rule: 'BreadcrumbList', allowUntyped: false },
]

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

interface Env {
  resolve: (value: unknown) => unknown
  has: (from: JsonLdNode, path: string) => boolean
}

function normaliseId(id: string, pageUrl: string): string {
  try {
    return new URL(id, pageUrl).href
  } catch {
    return id
  }
}

function buildEnv(parsed: ParsedStructuredData, pageUrl: string): Env {
  const byId = new Map<string, JsonLdNode>()
  for (const node of [...parsed.rootNodes, ...parsed.nodes]) {
    const id = node['@id']
    if (typeof id !== 'string' || isReference(node)) continue
    const key = normaliseId(id, pageUrl)
    if (!byId.has(key)) byId.set(key, node)
  }

  const lookup = (id: unknown): JsonLdNode | undefined =>
    typeof id === 'string' ? byId.get(normaliseId(id, pageUrl)) : undefined

  const resolve = (value: unknown): unknown =>
    isReference(value) ? (lookup(value['@id']) ?? value) : value

  const hasPath = (value: unknown, segments: readonly string[]): boolean => {
    const current = resolve(value)
    if (segments.length === 0) return !isMissing(current)
    if (isMissing(current)) return false
    if (Array.isArray(current)) {
      return current.some((item) => hasPath(item, segments))
    }
    // Reference to a node defined elsewhere (another page / block): accept.
    if (isReference(current)) return true
    if (isObject(current)) {
      if (hasPath(prop(current, segments[0]), segments.slice(1))) return true
      // Partial stub such as `{ "@id": "#jane", "name": "Jane" }`: the rest of
      // the entity lives on the node that owns the @id.
      const owner = lookup(current['@id'])
      return (
        owner !== undefined &&
        owner !== current &&
        hasPath(prop(owner, segments[0]), segments.slice(1))
      )
    }
    // A bare string standing in for an object acts as that object's `name`.
    return (
      typeof current === 'string' &&
      segments.length === 1 &&
      segments[0] === 'name'
    )
  }

  return {
    resolve,
    has: (from, path) => hasPath(from, path.split('.')),
  }
}

function specAlternatives(spec: PropSpec): readonly string[] {
  return typeof spec === 'string' ? [spec] : spec
}

function runRule(
  node: JsonLdNode,
  rule: SchemaRule,
  type: string,
  placement: { nested: boolean; parent: JsonLdNode | null },
  env: Env
): SchemaTypeReport {
  const issues: SchemaIssue[] = []
  const seen = new Set<string>()
  const add = (
    severity: SchemaSeverity,
    message: string,
    property?: string
  ): void => {
    const key = `${severity}|${property ?? ''}|${message}`
    if (seen.has(key)) return
    seen.add(key)
    issues.push(
      property === undefined
        ? { type, severity, message }
        : { type, severity, property, message }
    )
  }

  const finish = (eligibility: SchemaEligibility): SchemaTypeReport => {
    const report: SchemaTypeReport = {
      type,
      feature: rule.feature,
      eligibility,
      issues,
    }
    if (rule.reference !== undefined) report.reference = rule.reference
    return report
  }

  if (rule.deprecated !== undefined) {
    add('warning', rule.deprecated)
    return finish('deprecated')
  }

  const ctx: RuleContext = {
    node,
    type,
    nested: placement.nested,
    parent: placement.parent,
    resolve: env.resolve,
    has: (path, from) => env.has(from ?? node, path),
    error: (message, property) => add('error', message, property),
    warn: (message, property) => add('warning', message, property),
  }

  // Top-level properties this rule already reports on their own: a missing
  // parent should not also produce "parent.child is missing".
  const listed = new Set<string>()
  for (const spec of [...(rule.required ?? []), ...(rule.recommended ?? [])]) {
    for (const path of specAlternatives(spec)) {
      if (!path.includes('.')) listed.add(path)
    }
  }

  const checkSpecs = (
    specs: readonly PropSpec[] | undefined,
    severity: SchemaSeverity
  ): void => {
    const label = severity === 'error' ? 'required' : 'recommended'
    for (const spec of specs ?? []) {
      const paths = specAlternatives(spec)
      if (paths.some((path) => ctx.has(path))) continue
      if (paths.length === 1) {
        const parent = paths[0].split('.')[0]
        if (parent !== paths[0] && listed.has(parent) && !ctx.has(parent)) {
          continue
        }
        add(severity, `${type} is missing "${paths[0]}" (${label})`, paths[0])
      } else if (severity === 'error') {
        add(
          severity,
          `${type} needs at least one of ${quoteList(paths, 'or')} (required)`,
          paths.join('|')
        )
      } else {
        add(
          severity,
          `${type} should include ${quoteList(paths, 'or')} (recommended)`,
          paths.join('|')
        )
      }
    }
  }

  checkSpecs(rule.required, 'error')
  checkSpecs(rule.recommended, 'warning')

  for (const key of rule.dates ?? []) {
    const bad = asArray(prop(node, key)).find(
      (value) => !isMissing(value) && !isIsoDate(value)
    )
    if (bad !== undefined) {
      ctx.warn(
        `${type} "${key}" should be an ISO 8601 date (found "${preview(bad)}")`,
        key
      )
    }
  }
  for (const key of rule.durations ?? []) {
    const bad = asArray(prop(node, key)).find(
      (value) => !isMissing(value) && !isIsoDuration(value)
    )
    if (bad !== undefined) {
      ctx.warn(
        `${type} "${key}" should be an ISO 8601 duration such as "PT30M" (found "${preview(bad)}")`,
        key
      )
    }
  }

  rule.custom?.(ctx)
  checkAbsoluteUrls(ctx)

  if (issues.some((issue) => issue.severity === 'error')) {
    return finish('missing-required')
  }
  return finish(rule.richResult === false ? 'no-rich-result' : 'eligible')
}

/** Warning text when the node's effective `@context` is missing or not schema.org. */
function contextProblem(node: JsonLdNode): string | null {
  const rawTypes = asArray(node['@type']).filter(
    (raw): raw is string => typeof raw === 'string'
  )
  // Full schema.org IRIs in @type do not rely on a context.
  if (
    rawTypes.length > 0 &&
    rawTypes.every((raw) => /^https?:\/\/(?:www\.)?schema\.org[/#]/i.test(raw))
  ) {
    return null
  }
  const meta = ROOT_META.get(node)
  const context = meta ? meta.context : node['@context']
  // Without parse metadata (e.g. a cloned ParsedStructuredData) an absent
  // @context may simply live on a @graph wrapper we cannot see: do not guess.
  if (!meta && context === undefined) return null
  if (isMissing(context)) {
    return 'is missing "@context" (expected "https://schema.org")'
  }
  if (!/schema\.org/i.test(JSON.stringify(context) ?? '')) {
    return 'has an unexpected "@context" (expected "https://schema.org")'
  }
  return null
}

export function validateStructuredData(
  parsed: ParsedStructuredData,
  ctx: { pageUrl: string }
): StructuredDataValidation {
  const env = buildEnv(parsed, ctx.pageUrl)
  const reports: SchemaTypeReport[] = []

  const allNodes = new Set<JsonLdNode>([...parsed.rootNodes, ...parsed.nodes])

  // 1. Find children that must be validated in place (ratings, reviews, video,
  //    breadcrumb). Recorded first so a root node that is *also* referenced as
  //    someone's `aggregateRating` is validated as nested (no itemReviewed).
  const nestedTargets: Array<{
    node: JsonLdNode
    rule: string
    parent: JsonLdNode
  }> = []
  const nestedParents = new Map<JsonLdNode, Map<string, JsonLdNode>>()
  const nestedParent = (node: JsonLdNode, rule: string): JsonLdNode | null =>
    nestedParents.get(node)?.get(rule) ?? null

  for (const parent of allNodes) {
    for (const slot of NESTED_SLOTS) {
      for (const key of slot.props) {
        for (const raw of asArray(prop(parent, key))) {
          const child = env.resolve(raw)
          if (!isObject(child) || isReference(child) || child === parent) {
            continue
          }
          const types = nodeTypes(child)
          const matches =
            types.length === 0
              ? slot.allowUntyped
              : types.some((type) => TYPE_TO_RULE.get(type) === slot.rule)
          if (!matches || nestedParent(child, slot.rule)) continue
          nestedTargets.push({ node: child, rule: slot.rule, parent })
          const byRule =
            nestedParents.get(child) ?? new Map<string, JsonLdNode>()
          byRule.set(slot.rule, parent)
          nestedParents.set(child, byRule)
        }
      }
    }
  }

  // 2. Root entities.
  const validated = new Map<JsonLdNode, Set<string>>()
  const markValidated = (node: JsonLdNode, rule: string): boolean => {
    const rules = validated.get(node) ?? new Set<string>()
    if (rules.has(rule)) return false
    rules.add(rule)
    validated.set(node, rules)
    return true
  }
  const warnedScopes = new Set<object>()

  for (const root of parsed.rootNodes) {
    const types = nodeTypes(root)
    if (types.length === 0) {
      reports.push({
        type: 'Unknown',
        feature: null,
        eligibility: 'missing-required',
        issues: [
          {
            type: 'Unknown',
            severity: 'error',
            property: '@type',
            message: 'Structured data item is missing "@type" (required)',
          },
        ],
      })
      continue
    }

    const nodeReports: SchemaTypeReport[] = []
    for (const type of types) {
      const ruleKey = TYPE_TO_RULE.get(type)
      if (ruleKey === undefined) continue
      const rule = RULES[ruleKey]
      if (rule.applies && !rule.applies(root)) continue
      if (!markValidated(root, ruleKey)) continue
      const parent = nestedParent(root, ruleKey)
      nodeReports.push(
        runRule(root, rule, type, { nested: parent !== null, parent }, env)
      )
    }
    if (nodeReports.length === 0) {
      nodeReports.push({
        type: types[0],
        feature: null,
        eligibility: 'no-rich-result',
        issues: [],
      })
    }

    const problem = contextProblem(root)
    const scope = ROOT_META.get(root)?.scope ?? root
    const target = nodeReports.find(
      (report) => report.eligibility !== 'deprecated'
    )
    if (problem !== null && target && !warnedScopes.has(scope)) {
      warnedScopes.add(scope)
      target.issues.push({
        type: target.type,
        severity: 'warning',
        property: '@context',
        message: `${target.type} ${problem}`,
      })
    }
    reports.push(...nodeReports)
  }

  // 3. Nested entities that were not already covered as roots.
  for (const target of nestedTargets) {
    if (!markValidated(target.node, target.rule)) continue
    const type =
      nodeTypes(target.node).find(
        (name) => TYPE_TO_RULE.get(name) === target.rule
      ) ?? target.rule
    reports.push(
      runRule(
        target.node,
        RULES[target.rule],
        type,
        { nested: true, parent: target.parent },
        env
      )
    )
  }

  const errors: SchemaIssue[] = []
  const warnings: SchemaIssue[] = []
  const eligibleFeatures: string[] = []
  for (const report of reports) {
    for (const issue of report.issues) {
      if (issue.severity === 'error') errors.push(issue)
      else warnings.push(issue)
    }
    if (
      report.eligibility === 'eligible' &&
      report.feature !== null &&
      !eligibleFeatures.includes(report.feature)
    ) {
      eligibleFeatures.push(report.feature)
    }
  }

  return { reports, errors, warnings, eligibleFeatures }
}
