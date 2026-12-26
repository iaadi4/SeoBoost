import { describe, expect, it } from 'vitest'
import {
  deserialiseGroups,
  isRobotsAllowed,
  matchLength,
  parseRobots,
  robotsVerdict,
  selectGroup,
  serialiseGroups,
  userAgentToken,
} from '@/lib/robots'

function groupsOf(body: string) {
  return parseRobots(body).groups
}

describe('parseRobots', () => {
  it('collects Sitemap lines from anywhere in the file, once each', () => {
    const parsed = parseRobots(
      [
        'Sitemap: https://example.com/sitemap.xml',
        'User-agent: *',
        'Disallow: /admin',
        'sitemap: https://example.com/news-sitemap.xml',
        'SITEMAP: https://example.com/sitemap.xml',
      ].join('\n')
    )
    expect(parsed.sitemaps).toEqual([
      'https://example.com/sitemap.xml',
      'https://example.com/news-sitemap.xml',
    ])
    expect(parsed.groups.get('*')).toEqual({ allow: [], disallow: ['/admin'] })
  })

  it('reads the crawl-delay declared for all crawlers', () => {
    expect(
      parseRobots('User-agent: *\nCrawl-delay: 10\nDisallow:').crawlDelay
    ).toBe(10)
    expect(parseRobots('User-agent: *\ncrawl-delay: 0.5').crawlDelay).toBe(0.5)
  })

  it('has no crawl-delay when the file does not set one for *', () => {
    expect(parseRobots('User-agent: *\nDisallow: /tmp').crawlDelay).toBeNull()
    expect(
      parseRobots(
        'User-agent: bingbot\nCrawl-delay: 30\n\nUser-agent: *\nDisallow:'
      ).crawlDelay
    ).toBeNull()
  })

  it('ignores a crawl-delay that is not a non-negative number', () => {
    expect(
      parseRobots('User-agent: *\nCrawl-delay: soon').crawlDelay
    ).toBeNull()
    expect(parseRobots('User-agent: *\nCrawl-delay: -5').crawlDelay).toBeNull()
  })

  it('applies a crawl-delay to * when * shares its group with a named bot', () => {
    expect(
      parseRobots('User-agent: *\nUser-agent: bingbot\nCrawl-delay: 5')
        .crawlDelay
    ).toBe(5)
  })

  it('drops trailing comments and tolerates CRLF line endings', () => {
    const parsed = parseRobots(
      'User-agent: * # everyone\r\nDisallow: /private # staff only\r\nCrawl-delay: 2 # seconds\r\nSitemap: https://example.com/sitemap.xml\r\n'
    )
    expect(parsed.groups.get('*')).toEqual({
      allow: [],
      disallow: ['/private'],
    })
    expect(parsed.crawlDelay).toBe(2)
    expect(parsed.sitemaps).toEqual(['https://example.com/sitemap.xml'])
  })

  it('returns no groups, sitemaps or delay for an empty file', () => {
    const parsed = parseRobots('')
    expect(parsed.groups.size).toBe(0)
    expect(parsed.sitemaps).toEqual([])
    expect(parsed.crawlDelay).toBeNull()
  })
})

describe('userAgentToken', () => {
  it('reduces a User-Agent string to its lower-case product token', () => {
    expect(userAgentToken('Googlebot-Image/1.0')).toBe('googlebot-image')
    expect(userAgentToken('SeoBoostBot/3.0 (+https://example.com/bot)')).toBe(
      'seoboostbot'
    )
    expect(userAgentToken('  Bingbot  ')).toBe('bingbot')
    expect(userAgentToken('')).toBe('')
  })
})

describe('selectGroup', () => {
  const groups = groupsOf(
    [
      'User-agent: *',
      'Disallow: /all',
      '',
      'User-agent: google',
      'Disallow: /google',
      '',
      'User-agent: googlebot',
      'Disallow: /googlebot',
      '',
      'User-agent: googlebot-news',
      'Disallow: /news',
    ].join('\n')
  )

  it('prefers the group named exactly after the crawler', () => {
    expect(selectGroup(groups, 'Googlebot/2.1')?.name).toBe('googlebot')
    expect(selectGroup(groups, 'googlebot-news')?.rules.disallow).toEqual([
      '/news',
    ])
  })

  it('falls back to the longest group name the crawler token starts with', () => {
    expect(selectGroup(groups, 'Googlebot-Image/1.0')?.name).toBe('googlebot')
    expect(selectGroup(groups, 'GoogleOther')?.name).toBe('google')
  })

  it('uses * for a crawler no group names', () => {
    const picked = selectGroup(groups, 'SeoBoostBot/3.0')
    expect(picked?.name).toBe('*')
    expect(picked?.rules.disallow).toEqual(['/all'])
  })

  it('returns null when neither a named group nor * exists', () => {
    expect(
      selectGroup(groupsOf('User-agent: bingbot\nDisallow: /'), 'googlebot')
    ).toBeNull()
    expect(selectGroup(new Map(), 'googlebot')).toBeNull()
  })
})

describe('matchLength', () => {
  it('matches by path prefix and reports the pattern length', () => {
    expect(matchLength('/shop', '/shop')).toBe(5)
    expect(matchLength('/shop', '/shop/cart')).toBe(5)
    expect(matchLength('/shop', '/shopping')).toBe(5)
    expect(matchLength('/shop/', '/shop')).toBe(-1)
    expect(matchLength('/shop', '/blog')).toBe(-1)
  })

  it('never matches an empty pattern', () => {
    expect(matchLength('', '/')).toBe(-1)
    expect(matchLength('', '/anything')).toBe(-1)
  })

  it('is case-sensitive', () => {
    expect(matchLength('/Admin', '/admin')).toBe(-1)
  })

  it('anchors the end of the path with a trailing $', () => {
    expect(matchLength('/page$', '/page')).toBe(6)
    expect(matchLength('/page$', '/page/')).toBe(-1)
    expect(matchLength('/page$', '/page?ref=nav')).toBe(-1)
    expect(matchLength('/$', '/')).toBe(2)
    expect(matchLength('/$', '/about')).toBe(-1)
  })

  it('lets * stand for any run of characters, including none', () => {
    expect(matchLength('/*/print', '/docs/guide/print')).toBe(8)
    expect(matchLength('/private*/', '/private/')).toBe(10)
    expect(matchLength('/private*/', '/private-area/file')).toBe(10)
    expect(matchLength('/private*/', '/private')).toBe(-1)
    expect(matchLength('/*?sessionid=', '/cart?sessionid=abc')).toBe(13)
    expect(matchLength('/*?sessionid=', '/cart')).toBe(-1)
  })

  it('combines * with the $ anchor', () => {
    expect(matchLength('/*.pdf$', '/files/report.pdf')).toBe(7)
    expect(matchLength('/*.pdf$', '/files/report.pdf?download=1')).toBe(-1)
    expect(matchLength('/*.pdf', '/files/report.pdf?download=1')).toBe(6)
  })

  it('treats regex punctuation in a pattern as literal text', () => {
    expect(matchLength('/a.b', '/aXb')).toBe(-1)
    expect(matchLength('/*.php', '/indexXphp')).toBe(-1)
    expect(matchLength('/*.php', '/index.php')).toBe(6)
    expect(matchLength('/search(1)*', '/search(1)/results')).toBe(11)
    expect(matchLength('/a+b*', '/aab')).toBe(-1)
    expect(matchLength('/price$5*', '/price$50')).toBe(9)
  })

  it('does not let two pieces of a pattern share the same characters', () => {
    expect(matchLength('/ab*ab$', '/ab')).toBe(-1)
    expect(matchLength('/ab*ab$', '/abab')).toBe(7)
    expect(matchLength('/ab*b$', '/ab')).toBe(-1)
    expect(matchLength('/a*a*a', '/aa')).toBe(-1)
    expect(matchLength('/a*a*a', '/aXaYa')).toBe(6)
  })

  it('treats repeated and trailing wildcards like a single one', () => {
    expect(matchLength('/shop**cart', '/shop/x/cart')).toBe(11)
    expect(matchLength('/shop*', '/shop')).toBe(6)
    expect(matchLength('/*', '/anything')).toBe(2)
    expect(matchLength('*.pdf$', '/files/a.pdf')).toBe(6)
  })

  it('finds an end-anchored piece at the end, not at its first appearance', () => {
    expect(matchLength('/*.php$', '/a.php/b.php')).toBe(7)
    expect(matchLength('/*.php$', '/a.php/b.html')).toBe(-1)
  })

  it('answers quickly for a many-wildcard rule against a long path', () => {
    // A rule and a path chosen by a hostile site: with a backtracking
    // matcher this single call does not finish.
    const path = `/${'a'.repeat(4000)}b`
    const startedAt = performance.now()

    expect(matchLength('/*a*a*a*a*a*a*a*a*a*a$', path)).toBe(-1)
    expect(matchLength('/*a*a*a*a*a*a*a*a*a*a', path)).toBe(21)

    expect(performance.now() - startedAt).toBeLessThan(200)
  })
})

describe('robotsVerdict', () => {
  it('allows everything when the file has no group for the crawler', () => {
    expect(robotsVerdict(new Map(), 'googlebot', '/anything')).toEqual({
      allowed: true,
      rule: null,
      group: null,
    })
    expect(
      robotsVerdict(
        groupsOf('User-agent: bingbot\nDisallow: /'),
        'googlebot',
        '/'
      )
    ).toEqual({ allowed: true, rule: null, group: null })
  })

  it('obeys the most specific user-agent group instead of *', () => {
    const groups = groupsOf(
      'User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nDisallow:\n'
    )
    expect(robotsVerdict(groups, 'Googlebot/2.1', '/pricing')).toEqual({
      allowed: true,
      rule: null,
      group: 'googlebot',
    })
    expect(robotsVerdict(groups, 'SomeOtherBot/1.0', '/pricing')).toEqual({
      allowed: false,
      rule: 'Disallow: /',
      group: '*',
    })
  })

  it('does not merge * rules into a named group', () => {
    const groups = groupsOf(
      'User-agent: *\nDisallow: /admin\n\nUser-agent: googlebot\nDisallow: /tmp\n'
    )
    expect(isRobotsAllowed(groups, 'googlebot', '/admin')).toBe(true)
    expect(isRobotsAllowed(groups, 'googlebot', '/tmp/cache')).toBe(false)
    expect(isRobotsAllowed(groups, 'bingbot', '/admin')).toBe(false)
    expect(isRobotsAllowed(groups, 'bingbot', '/tmp/cache')).toBe(true)
  })

  it('lets the longest matching rule win, whichever directive it is', () => {
    const groups = groupsOf(
      [
        'User-agent: *',
        'Disallow: /shop',
        'Allow: /shop/sale',
        'Disallow: /shop/sale/expired',
      ].join('\n')
    )
    expect(robotsVerdict(groups, 'anybot', '/shop/cart')).toEqual({
      allowed: false,
      rule: 'Disallow: /shop',
      group: '*',
    })
    expect(robotsVerdict(groups, 'anybot', '/shop/sale/summer')).toEqual({
      allowed: true,
      rule: 'Allow: /shop/sale',
      group: '*',
    })
    expect(robotsVerdict(groups, 'anybot', '/shop/sale/expired/2019')).toEqual({
      allowed: false,
      rule: 'Disallow: /shop/sale/expired',
      group: '*',
    })
  })

  it('carves a blocked path out of a general Allow: /', () => {
    const groups = groupsOf('User-agent: *\nAllow: /\nDisallow: /private')
    expect(isRobotsAllowed(groups, 'anybot', '/private/notes')).toBe(false)
    expect(isRobotsAllowed(groups, 'anybot', '/public')).toBe(true)
  })

  it('gives Allow the win when Allow and Disallow are equally specific', () => {
    const groups = groupsOf('User-agent: *\nDisallow: /page\nAllow: /page')
    expect(robotsVerdict(groups, 'anybot', '/page')).toEqual({
      allowed: true,
      rule: 'Allow: /page',
      group: '*',
    })
    const reversed = groupsOf('User-agent: *\nAllow: /page\nDisallow: /page')
    expect(robotsVerdict(reversed, 'anybot', '/page').allowed).toBe(true)
  })

  it('treats an empty Disallow as "nothing is blocked"', () => {
    const groups = groupsOf('User-agent: *\nDisallow:')
    expect(robotsVerdict(groups, 'anybot', '/')).toEqual({
      allowed: true,
      rule: null,
      group: '*',
    })
    expect(isRobotsAllowed(groups, 'anybot', '/deep/path?x=1')).toBe(true)
  })

  it('allows a path no rule mentions and names the group that was consulted', () => {
    const groups = groupsOf('User-agent: *\nDisallow: /admin')
    expect(robotsVerdict(groups, 'anybot', '/blog/post')).toEqual({
      allowed: true,
      rule: null,
      group: '*',
    })
  })

  it('applies wildcard and end-anchored rules', () => {
    const groups = groupsOf(
      [
        'User-agent: *',
        'Disallow: /*.json$',
        'Disallow: /*?sort=',
        'Allow: /api/public/*.json$',
      ].join('\n')
    )
    expect(isRobotsAllowed(groups, 'anybot', '/data/export.json')).toBe(false)
    expect(isRobotsAllowed(groups, 'anybot', '/data/export.json?v=2')).toBe(
      true
    )
    expect(isRobotsAllowed(groups, 'anybot', '/products?sort=price')).toBe(
      false
    )
    expect(isRobotsAllowed(groups, 'anybot', '/products')).toBe(true)
    expect(robotsVerdict(groups, 'anybot', '/api/public/feed.json').rule).toBe(
      'Allow: /api/public/*.json$'
    )
  })

  it('matches against the query string as well as the path', () => {
    const groups = groupsOf('User-agent: *\nDisallow: /search?q=')
    expect(isRobotsAllowed(groups, 'anybot', '/search?q=shoes')).toBe(false)
    expect(isRobotsAllowed(groups, 'anybot', '/search')).toBe(true)
  })

  it('reads an empty or slash-less path as rooted at /', () => {
    const groups = groupsOf('User-agent: *\nDisallow: /$\nDisallow: /admin')
    expect(isRobotsAllowed(groups, 'anybot', '')).toBe(false)
    expect(isRobotsAllowed(groups, 'anybot', 'admin/users')).toBe(false)
    expect(isRobotsAllowed(groups, 'anybot', 'about')).toBe(true)
  })

  it('combines rules when the same crawler is named in two groups', () => {
    const groups = groupsOf(
      'User-agent: *\nDisallow: /a\n\nUser-agent: bingbot\nDisallow: /x\n\nUser-agent: *\nDisallow: /b\n'
    )
    expect(isRobotsAllowed(groups, 'anybot', '/a')).toBe(false)
    expect(isRobotsAllowed(groups, 'anybot', '/b')).toBe(false)
    expect(isRobotsAllowed(groups, 'anybot', '/x')).toBe(true)
  })

  it('matches a rule written in UTF-8 against the percent-encoded URL path', () => {
    const groups = groupsOf('User-agent: *\nDisallow: /café')
    expect(
      isRobotsAllowed(
        groups,
        'anybot',
        new URL('https://example.com/café/menu').pathname
      )
    ).toBe(false)
  })
})

describe('serialiseGroups / deserialiseGroups', () => {
  it('survives a JSON round trip with the same verdicts', () => {
    const groups = groupsOf(
      'User-agent: *\nDisallow: /admin\nAllow: /admin/help\n\nUser-agent: googlebot\nDisallow: /beta\n'
    )
    const serialised = serialiseGroups(groups)
    expect(serialised).toEqual({
      '*': { allow: ['/admin/help'], disallow: ['/admin'] },
      googlebot: { allow: [], disallow: ['/beta'] },
    })

    const restored = deserialiseGroups(JSON.parse(JSON.stringify(serialised)))
    expect(restored).toEqual(groups)
    expect(robotsVerdict(restored, 'anybot', '/admin/help/faq')).toEqual({
      allowed: true,
      rule: 'Allow: /admin/help',
      group: '*',
    })
    expect(isRobotsAllowed(restored, 'anybot', '/admin/users')).toBe(false)
    expect(isRobotsAllowed(restored, 'Googlebot/2.1', '/beta')).toBe(false)
    expect(isRobotsAllowed(restored, 'Googlebot/2.1', '/admin')).toBe(true)
  })

  it('reads a missing value as "no rules"', () => {
    expect(deserialiseGroups(undefined).size).toBe(0)
    expect(deserialiseGroups(null).size).toBe(0)
    expect(isRobotsAllowed(deserialiseGroups(null), 'anybot', '/')).toBe(true)
  })
})
