import { describe, expect, it } from 'vitest'
import { buildLinkGraph } from '@/lib/link-graph'
import { htmlPage, link, SITE } from '@/tests/helpers/crawl'
import { csvCell } from '@/lib/report-export'
import { formatBytes } from '@/lib/report-view'
import {
  crawlDelayFor,
  isRobotsAllowed,
  normaliseRobotsPath,
  parseRobots,
} from '@/lib/robots'
import { hammingDistance, NEAR_DUPLICATE_BITS, simhash } from '@/lib/simhash'
import { hreflangCodeProblem } from '@/lib/site-checks'
import { isPrivateIPv6 } from '@/lib/url-safety'

describe('IPv6 address classes', () => {
  it.each([
    ['unspecified, written out', '0:0:0:0:0:0:0:0'],
    ['loopback, fully padded', '0000:0000:0000:0000:0000:0000:0000:0001'],
    ['IPv4-compatible', '::8.8.8.8'],
    ['IPv4-translated', '::ffff:0:127.0.0.1'],
    ['NAT64 local-use prefix', '64:ff9b:1::1'],
    ['discard-only', '100::1'],
    ['Teredo', '2001:0:4136:e378:8000:63bf:3fff:fdd2'],
    ['benchmarking', '2001:2::1'],
    ['ORCHID', '2001:10::1'],
    ['6to4 wrapping the metadata address', '2002:a9fe:a9fe::1'],
    ['6to4 wrapping a public address', '2002:808:808::1'],
    ['newer documentation range', '3fff::1'],
    ['site-local (deprecated)', 'fec0::1'],
    ['outside global unicast', '4000::1'],
  ])('treats %s as not public', (_label, address) => {
    expect(isPrivateIPv6(address)).toBe(true)
  })

  it.each([
    'not-an-address',
    '1:2:3',
    '1::2::3',
    '12345::1',
    '1:2:3:4:5:6:7:8:9',
    'g::1',
    '::ffff:999.1.1.1',
  ])('fails closed on malformed input %s', (address) => {
    expect(isPrivateIPv6(address)).toBe(true)
  })

  it.each([
    '2606:4700:4700::1111',
    '2001:4860:4860::8888',
    '2001:200::1',
    '2620:fe::fe',
    '2a03:2880:f12f:83:face:b00c:0:25de',
    '0:0:0:0:0:ffff:808:808',
  ])('leaves the public address %s alone', (address) => {
    expect(isPrivateIPv6(address)).toBe(false)
  })
})

describe('robots.txt: percent-encoding', () => {
  it('gives every spelling of a path one form', () => {
    expect(normaliseRobotsPath('/café')).toBe('/caf%C3%A9')
    expect(normaliseRobotsPath('/caf%c3%a9')).toBe('/caf%C3%A9')
    expect(normaliseRobotsPath('/%7Euser/%41bc')).toBe('/~user/Abc')
    expect(normaliseRobotsPath('/日本語')).toBe('/%E6%97%A5%E6%9C%AC%E8%AA%9E')
    expect(normaliseRobotsPath('/emoji-😀')).toBe('/emoji-%F0%9F%98%80')
  })

  it('keeps reserved characters encoded, since decoding them would change the path', () => {
    expect(normaliseRobotsPath('/a%2Fb')).toBe('/a%2Fb')
    expect(normaliseRobotsPath('/a%2fb?x=%3D')).toBe('/a%2Fb?x=%3D')
  })

  it('leaves plain ASCII and stray percent signs untouched', () => {
    expect(normaliseRobotsPath('/plain/path?q=1')).toBe('/plain/path?q=1')
    expect(normaliseRobotsPath('/100%')).toBe('/100%')
    expect(normaliseRobotsPath('/50%zz')).toBe('/50%zz')
  })

  it('applies a rule whichever way the rule and the URL are written', () => {
    const encoded = parseRobots('User-agent: *\nDisallow: /caf%c3%a9').groups
    expect(isRobotsAllowed(encoded, 'anybot', '/café/menu')).toBe(false)
    expect(isRobotsAllowed(encoded, 'anybot', '/caf%C3%A9/menu')).toBe(false)
    expect(isRobotsAllowed(encoded, 'anybot', '/cafe/menu')).toBe(true)

    const wildcard = parseRobots('User-agent: *\nDisallow: /*/প্রিন্ট$').groups
    expect(
      isRobotsAllowed(
        wildcard,
        'anybot',
        new URL('https://example.com/news/প্রিন্ট').pathname
      )
    ).toBe(false)
  })
})

describe('robots.txt: Crawl-delay and comments', () => {
  it('reads the delay for the group a crawler actually obeys', () => {
    const parsed = parseRobots(
      'User-agent: *\nCrawl-delay: 10\n\nUser-agent: SeoBoostBot\nDisallow: /tmp\n\nUser-agent: slowbot\nCrawl-delay: 30'
    )
    expect(parsed.crawlDelays).toEqual({ '*': 10, slowbot: 30 })
    expect(crawlDelayFor(parsed, 'SlowBot/1.0')).toBe(30)
    expect(crawlDelayFor(parsed, 'otherbot')).toBe(10)
    // SeoBoostBot has its own group, which sets no delay; the * group does not apply to it.
    expect(
      crawlDelayFor(parsed, 'SeoBoostBot/3.0 (+https://example.com/bot)')
    ).toBeNull()
  })

  it('shares a delay across user-agents listed together, and ignores junk values', () => {
    const shared = parseRobots(
      'User-agent: a\nUser-agent: b\nDisallow: /x\nCrawl-delay: 4'
    )
    expect(shared.crawlDelays).toEqual({ a: 4, b: 4 })
    expect(
      parseRobots('User-agent: *\nCrawl-delay: soon').crawlDelay
    ).toBeNull()
    expect(parseRobots('User-agent: *\nCrawl-delay:').crawlDelay).toBeNull()
    expect(crawlDelayFor(parseRobots(''), 'anybot')).toBeNull()
  })

  it('treats # as the start of a comment even without a space before it', () => {
    const groups = parseRobots(
      'User-agent: *\nDisallow: /private#staff only'
    ).groups
    expect(groups.get('*')?.disallow).toEqual(['/private'])
  })
})

describe('hreflang codes', () => {
  it.each([
    'en',
    'en-GB',
    'en-gb',
    'pt-BR',
    'zh-Hant',
    'zh-Hant-TW',
    'es-419',
    'x-default',
    'fil',
    'uk',
  ])('accepts %s', (code) => {
    expect(hreflangCodeProblem(code)).toBeNull()
  })

  it('names the usual mistakes', () => {
    expect(hreflangCodeProblem('en-UK')).toBe(
      '"en-UK" (the United Kingdom is GB)'
    )
    expect(hreflangCodeProblem('jp')).toBe('"jp" (jp is not a language code)')
    expect(hreflangCodeProblem('cz-CZ')).toBe(
      '"cz-CZ" (cz is not a language code)'
    )
    expect(hreflangCodeProblem('en-EN')).toBe(
      '"en-EN" (EN is not a country code)'
    )
    expect(hreflangCodeProblem('english')).toBe('"english"')
    expect(hreflangCodeProblem('en_US')).toBe('"en_US"')
  })
})

describe('near-duplicate fingerprint', () => {
  const words = (seed: string, count: number) =>
    Array.from({ length: count }, (_, index) => `${seed}${index}`).join(' ')

  it('is not swayed by a phrase repeated down a listing', () => {
    // Two listings of different products, each row ending in the same call to action.
    const listing = (seed: string) =>
      Array.from(
        { length: 20 },
        (_, row) => `${words(`${seed}${row}x`, 6)} in stock add to basket`
      ).join(' ')
    const distance = hammingDistance(
      simhash(listing('alpha')),
      simhash(listing('omega'))
    )
    expect(distance).toBeGreaterThan(NEAR_DUPLICATE_BITS)
  })

  it('still sees the same text as the same text', () => {
    const text = words('shared', 120)
    expect(hammingDistance(simhash(text), simhash(`${text} `))).toBe(0)
    // Repeating the whole text adds almost no new phrases, so it barely moves.
    expect(
      hammingDistance(simhash(text), simhash(`${text} ${text}`))
    ).toBeLessThanOrEqual(NEAR_DUPLICATE_BITS)
  })
})

describe('small formatting guards', () => {
  it('defuses formulas hidden behind leading whitespace or a line feed', () => {
    expect(csvCell(' =1+1')).toBe("' =1+1")
    expect(csvCell('\n=1+1')).toBe('"\'\n=1+1"')
    expect(csvCell('plain text - with a dash')).toBe('plain text - with a dash')
    expect(csvCell(-3.5)).toBe('-3.5')
    expect(csvCell('-3.5')).toBe("'-3.5")
  })

  it('never prints a size that belongs to the next unit', () => {
    expect(formatBytes(10239)).toBe('10 KB')
    expect(formatBytes(1024 * 1024 - 1)).toBe('1.0 MB')
    expect(formatBytes(1536)).toBe('1.5 KB')
  })
})

describe('inbound links: nofollow', () => {
  const HOME = `${SITE}/`
  const target = `${SITE}/guide`

  it('counts a page as passing authority when any of its links to the target is followed', () => {
    const graph = buildLinkGraph(
      [
        htmlPage(HOME, {
          links: [
            link(target, 'sponsored', true),
            link(target, 'Read the guide'),
          ],
        }),
        htmlPage(target),
      ],
      HOME
    )
    expect(graph.inlinks.get(target)).toEqual([
      expect.objectContaining({ from: HOME, nofollow: false }),
    ])
  })

  it('keeps the inbound link nofollow when every link from that page is nofollow', () => {
    const graph = buildLinkGraph(
      [
        htmlPage(HOME, {
          links: [link(target, 'one', true), link(target, 'two', true)],
        }),
        htmlPage(target),
      ],
      HOME
    )
    expect(graph.inlinks.get(target)).toEqual([
      expect.objectContaining({ from: HOME, nofollow: true }),
    ])
  })
})
