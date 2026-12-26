import { describe, expect, it } from 'vitest'
import {
  clusterNearDuplicates,
  hammingDistance,
  MIN_SIMHASH_TOKENS,
  NEAR_DUPLICATE_BITS,
  simhash,
  tokenise,
} from '@/lib/simhash'

const REPAIR_ARTICLE = `Our workshop repairs road bikes, gravel bikes and commuter bikes for riders across the city.
Every service starts with a full safety inspection of the frame, the fork, the wheels and the brakes before any work begins.
We true both wheels, adjust the hubs, replace worn brake pads and bleed hydraulic systems when the lever feels soft.
Gear cables are replaced as a pair so shifting stays crisp, and the chain is measured for stretch with a proper gauge.
When a chain is worn we fit a new cassette at the same time, because old sprockets will make a new chain skip under load.
Bottom brackets and headsets are stripped, cleaned, greased and reassembled with the correct torque on every bolt.
Tyres are checked for cuts and embedded glass, inner tubes are swapped when the valve is damaged, and tubeless sealant is topped up.
We finish with a test ride around the block, a final bolt check and a written note of anything that will need attention soon.
Most repairs are ready the next working day, and we will always call you with a price before fitting parts you did not ask for.
Bring your bike in any weekday morning, or book a slot online and drop it at the door before you head to the office.`

const MUSEUM_ARTICLE = `The museum opens a new gallery this spring devoted to maps drawn before the invention of printing.
Visitors can follow trade routes across deserts and oceans through charts painted on vellum, silk and carved wooden panels.
A reading room beside the gallery holds facsimiles that anyone may handle, along with magnifiers and guides in six languages.
School groups are welcome on Tuesday and Thursday mornings when a curator leads a short talk about navigation by the stars.
Tickets include entry to the permanent collection, the sculpture garden and the rooftop cafe that looks over the river.
Members enter free and may bring one guest, while children under twelve are admitted without charge throughout the year.
Photography is allowed without flash, although tripods need a permit from the front desk on the day of your visit.
The nearest station is a ten minute walk away and there is step free access from the street to every floor of the building.`

/** Deterministic filler: `count` words drawn from a 500-word vocabulary. */
function longText(count: number, seed: number): string[] {
  let state = seed >>> 0
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state
  }
  return Array.from({ length: count }, () => `term${next() % 500}`)
}

function numberedWords(count: number): string {
  return Array.from({ length: count }, (_, i) => `word${i}`).join(' ')
}

describe('tokenise', () => {
  it('lower-cases, splits on punctuation and drops one-character tokens', () => {
    expect(tokenise("It's a Café — open 24 hours, No. 5!")).toEqual([
      'it',
      'café',
      'open',
      '24',
      'hours',
      'no',
    ])
  })

  it('returns nothing for text without words', () => {
    expect(tokenise('')).toEqual([])
    expect(tokenise(' … — !!! ')).toEqual([])
  })
})

describe('simhash', () => {
  it('gives identical texts the same 16-character hex fingerprint', () => {
    const first = simhash(REPAIR_ARTICLE)
    expect(first).toMatch(/^[0-9a-f]{16}$/)
    expect(simhash(REPAIR_ARTICLE)).toBe(first)
  })

  it('ignores case, punctuation and whitespace differences', () => {
    const base = simhash(REPAIR_ARTICLE)
    expect(simhash(REPAIR_ARTICLE.toUpperCase())).toBe(base)
    expect(
      simhash(REPAIR_ARTICLE.replace(/,/g, ' ;').replace(/\s+/g, '\n\n  '))
    ).toBe(base)
  })

  it('returns an empty fingerprint for text too short to compare', () => {
    expect(MIN_SIMHASH_TOKENS).toBe(40)
    expect(simhash('')).toBe('')
    expect(simhash('A short page with only a handful of words on it.')).toBe('')
    expect(simhash(numberedWords(39))).toBe('')
    expect(simhash(numberedWords(40))).toMatch(/^[0-9a-f]{16}$/)
  })

  it('does not count one-character tokens towards the minimum', () => {
    const letters = Array.from(
      { length: 80 },
      (_, i) => 'abcdefghij'[i % 10]
    ).join(' ')
    expect(simhash(letters)).toBe('')
  })

  it('keeps a long page with one changed word within the near-duplicate threshold', () => {
    const words = longText(3000, 7)
    const edited = [...words]
    edited[1500] = 'replacement'
    const distance = hammingDistance(
      simhash(words.join(' ')),
      simhash(edited.join(' '))
    )
    expect(distance).toBeLessThanOrEqual(NEAR_DUPLICATE_BITS)
  })

  it('puts unrelated texts far apart', () => {
    const distance = hammingDistance(
      simhash(REPAIR_ARTICLE),
      simhash(MUSEUM_ARTICLE)
    )
    expect(distance).toBeGreaterThan(NEAR_DUPLICATE_BITS * 2)
    expect(
      hammingDistance(
        simhash(longText(3000, 7).join(' ')),
        simhash(longText(3000, 99).join(' '))
      )
    ).toBeGreaterThan(NEAR_DUPLICATE_BITS * 2)
  })

  it('treats a 200-word page with a single word changed as a near-duplicate', () => {
    const variant = REPAIR_ARTICLE.replace(
      'across the city',
      'across the county'
    )
    expect(
      hammingDistance(simhash(REPAIR_ARTICLE), simhash(variant))
    ).toBeLessThanOrEqual(NEAR_DUPLICATE_BITS)
  })
})

describe('hammingDistance', () => {
  it('counts differing bits across both halves of the fingerprint', () => {
    expect(hammingDistance('0000000000000000', '0000000000000000')).toBe(0)
    expect(hammingDistance('0000000000000000', '0000000000000001')).toBe(1)
    expect(hammingDistance('0000000000000000', '8000000000000000')).toBe(1)
    expect(hammingDistance('00000000000000ff', '000000000000000f')).toBe(4)
    expect(hammingDistance('f000000000000000', '000000000000000f')).toBe(8)
    expect(hammingDistance('ffffffffffffffff', '0000000000000000')).toBe(64)
    expect(hammingDistance('ffffffffffffffff', 'ffffffffffffffff')).toBe(0)
  })

  it('treats a missing or malformed fingerprint as maximally different', () => {
    expect(hammingDistance('', '')).toBe(64)
    expect(hammingDistance('0000000000000000', '')).toBe(64)
    expect(hammingDistance('abcd', 'abcd')).toBe(64)
  })
})

describe('clusterNearDuplicates', () => {
  const item = (id: string, fp: string) => ({ id, fp })
  const ids = (clusters: Array<Array<{ id: string }>>) =>
    clusters.map((cluster) => cluster.map((entry) => entry.id))

  it('groups fingerprints within the threshold and leaves the rest out', () => {
    expect(NEAR_DUPLICATE_BITS).toBe(6)
    const clusters = clusterNearDuplicates(
      [
        item('a', '0000000000000000'),
        item('b', '000000000000003f'), // 6 bits from a
        item('far', 'ffffffff00000000'),
        item('seven-bits', '00000000007f0000'), // 7 bits from a
      ],
      (entry) => entry.fp
    )
    expect(ids(clusters)).toEqual([['a', 'b']])
  })

  it('chains near-duplicates together (single linkage)', () => {
    const clusters = clusterNearDuplicates(
      [
        item('a', '0000000000000000'),
        item('b', '000000000000003f'), // 6 from a
        item('c', '0000000000000fff'), // 12 from a, 6 from b
      ],
      (entry) => entry.fp
    )
    expect(ids(clusters)).toEqual([['a', 'b', 'c']])
  })

  it('never groups items without a fingerprint', () => {
    const clusters = clusterNearDuplicates(
      [item('short-1', ''), item('short-2', ''), item('a', '00000000000000aa')],
      (entry) => entry.fp
    )
    expect(clusters).toEqual([])
  })

  it('returns the largest cluster first', () => {
    const clusters = clusterNearDuplicates(
      [
        item('x1', 'ffff000000000000'),
        item('y1', '000000000000ffff'),
        item('x2', 'ffff000000000001'),
        item('y2', '000000000000fffe'),
        item('y3', '000000000000fffd'),
      ],
      (entry) => entry.fp
    )
    expect(ids(clusters)).toEqual([
      ['y1', 'y2', 'y3'],
      ['x1', 'x2'],
    ])
  })

  it('honours a custom bit threshold', () => {
    const items = [
      item('a', '0000000000000000'),
      item('b', '0000000000000001'),
      item('c', '0000000000000000'),
    ]
    expect(ids(clusterNearDuplicates(items, (entry) => entry.fp, 0))).toEqual([
      ['a', 'c'],
    ])
    expect(ids(clusterNearDuplicates(items, (entry) => entry.fp, 1))).toEqual([
      ['a', 'b', 'c'],
    ])
  })

  it('clusters real pages: the copy joins the original, the other article stays out', () => {
    const pages = [
      { url: '/repairs', text: REPAIR_ARTICLE },
      { url: '/museum', text: MUSEUM_ARTICLE },
      { url: '/repairs?print=1', text: `  ${REPAIR_ARTICLE.toLowerCase()}  ` },
      { url: '/thin', text: 'Coming soon.' },
    ]
    const clusters = clusterNearDuplicates(pages, (page) => simhash(page.text))
    expect(clusters.map((cluster) => cluster.map((page) => page.url))).toEqual([
      ['/repairs', '/repairs?print=1'],
    ])
  })
})
