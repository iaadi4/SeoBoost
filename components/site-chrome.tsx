'use client'

import { Menu, X } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState, useSyncExternalStore } from 'react'
import { SeoBoostWordmark } from '@/components/brand/logo'
import { Button } from '@/components/ui/button'
import { SignOutButton } from '@/components/sign-out-button'
import { SCANNER_CHECK_COUNT } from '@/lib/claims'
import { cn } from '@/lib/utils'

const marketingLinks = [
  { href: '/#features', label: 'Product' },
  { href: '/#checks', label: 'Checks' },
  { href: '/sample-report', label: 'Sample report' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/glossary', label: 'Glossary' },
]

/** What the header is sitting on: the top of the page, a dark band, or a light one. */
type HeaderZone = 'top' | 'ink' | 'light'

const HEADER_MIDLINE = 32

function subscribeToScroll(onChange: () => void) {
  window.addEventListener('scroll', onChange, { passive: true })
  window.addEventListener('resize', onChange)
  return () => {
    window.removeEventListener('scroll', onChange)
    window.removeEventListener('resize', onChange)
  }
}

function readZone(): HeaderZone {
  if (window.scrollY <= 12) return 'top'
  for (const band of document.querySelectorAll('[data-ink]')) {
    const rect = band.getBoundingClientRect()
    if (rect.top <= HEADER_MIDLINE && rect.bottom >= HEADER_MIDLINE) return 'ink'
  }
  return 'light'
}

function serverZone(): HeaderZone {
  return 'top'
}

const appLinks = [
  { href: '/dashboard', label: 'Scan' },
  { href: '/dashboard/reports', label: 'Reports' },
  { href: '/dashboard/account', label: 'Account' },
]

/** Reports and single reports both belong to the Reports tab. */
function isCurrentAppLink(href: string, pathname: string): boolean {
  if (href === '/dashboard') return pathname === '/dashboard'
  if (href === '/dashboard/reports') {
    return (
      pathname.startsWith('/dashboard/reports') ||
      pathname.startsWith('/dashboard/report/')
    )
  }
  return pathname.startsWith(href)
}

export function SiteHeader({
  signedIn = false,
  variant = 'marketing',
  overlay = false,
}: {
  signedIn?: boolean
  variant?: 'marketing' | 'app'
  /**
   * For pages that open on a dark band: transparent at the top, dark glass
   * while over any band marked `data-ink`, and the usual light bar elsewhere.
   */
  overlay?: boolean
}) {
  const zone = useSyncExternalStore(subscribeToScroll, readZone, serverZone)
  const pathname = usePathname() ?? ''
  const [menuOpen, setMenuOpen] = useState(false)
  const dark = overlay && zone !== 'light'
  const navLink = cn(
    'rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
    dark
      ? 'text-white/70 hover:bg-white/10 hover:text-white'
      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
  )
  const navLinkCurrent = dark
    ? 'bg-white/[0.12] text-white'
    : 'bg-muted text-foreground'
  const ghost = dark ? 'px-3 text-white/80 hover:bg-white/10 hover:text-white' : 'px-3'
  const solid = dark
    ? 'bg-white px-4 text-[#06071b] shadow-none hover:bg-white/90'
    : 'px-4'

  return (
    <header
      onKeyDown={(event) => {
        if (event.key === 'Escape') setMenuOpen(false)
      }}
      className={cn(
        'sticky top-0 z-50 w-full border-b transition-colors duration-300',
        !dark
          ? 'border-border bg-card/80 backdrop-blur-xl'
          : zone === 'top' && !menuOpen
            ? 'border-transparent bg-transparent'
            : 'border-white/10 bg-[#06071b]/80 backdrop-blur-xl'
      )}
    >
      <div className="container mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex h-16 items-center justify-between gap-3">
          <Link
            href={variant === 'app' ? '/dashboard' : '/'}
            aria-label={variant === 'app' ? 'SeoBoost dashboard' : 'SeoBoost home'}
            className="rounded-lg"
          >
            <SeoBoostWordmark
              markSize={28}
              inverse={dark}
              compact={variant === 'app'}
            />
          </Link>

          {variant === 'marketing' ? (
            <nav
              className="hidden items-center gap-1 md:flex"
              aria-label="Main navigation"
            >
              {marketingLinks.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={pathname === link.href ? 'page' : undefined}
                  className={cn(
                    navLink,
                    pathname === link.href && navLinkCurrent
                  )}
                >
                  {link.label}
                </Link>
              ))}
            </nav>
          ) : (
            <nav className="flex items-center gap-0.5 sm:gap-1" aria-label="App">
              {appLinks.map((link) => {
                const current = isCurrentAppLink(link.href, pathname)
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    aria-current={current ? 'page' : undefined}
                    className={cn(navLink, current && navLinkCurrent)}
                  >
                    {link.label}
                  </Link>
                )
              })}
            </nav>
          )}

          <div className="flex items-center gap-2">
            {signedIn ? (
              <>
                <SignOutButton
                  className={cn(ghost, variant === 'app' && 'hidden sm:inline-flex')}
                />
                {variant === 'marketing' && (
                  <Link href="/dashboard">
                    <Button size="sm" className={solid}>
                      Dashboard
                    </Button>
                  </Link>
                )}
              </>
            ) : variant === 'marketing' ? (
              <>
                <Link href="/seo-audit-login" className="hidden sm:block">
                  <Button variant="ghost" size="sm" className={ghost}>
                    Sign in
                  </Button>
                </Link>
                <Link href="/sign-up">
                  <Button size="sm" className={solid}>
                    Start free
                  </Button>
                </Link>
              </>
            ) : (
              <Link href="/pricing">
                <Button size="sm" className="px-4">
                  Upgrade
                </Button>
              </Link>
            )}
            {variant === 'marketing' && (
              <button
                type="button"
                aria-expanded={menuOpen}
                aria-controls="site-menu"
                aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                onClick={() => setMenuOpen((open) => !open)}
                className={cn(
                  'inline-flex size-9 items-center justify-center rounded-lg transition-colors md:hidden',
                  dark
                    ? 'text-white hover:bg-white/10'
                    : 'text-foreground hover:bg-muted'
                )}
              >
                {menuOpen ? (
                  <X aria-hidden className="size-5" />
                ) : (
                  <Menu aria-hidden className="size-5" />
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {variant === 'marketing' && menuOpen && (
        <nav
          id="site-menu"
          aria-label="Main navigation"
          className={cn(
            'absolute inset-x-0 top-full border-b px-4 pt-2 pb-5 shadow-[0_24px_40px_-24px_rgb(6_7_27/0.5)] md:hidden',
            dark
              ? 'border-white/10 bg-[#06071b]/95 backdrop-blur-xl'
              : 'border-border bg-card'
          )}
        >
          <ul className="flex flex-col">
            {[
              ...marketingLinks,
              ...(signedIn
                ? []
                : [{ href: '/seo-audit-login', label: 'Sign in' }]),
            ].map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  onClick={() => setMenuOpen(false)}
                  className={cn(
                    'block rounded-xl px-3 py-3 text-base font-medium transition-colors',
                    dark
                      ? 'text-white/85 hover:bg-white/10 hover:text-white'
                      : 'text-foreground hover:bg-muted'
                  )}
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </header>
  )
}

export function SiteFooter({ className }: { className?: string }) {
  return (
    <footer
      data-ink
      className={cn('ink relative isolate overflow-hidden', className)}
    >
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-[radial-gradient(60%_90%_at_50%_130%,rgb(88_80_255/0.32),transparent_70%)]"
      />
      <div className="container mx-auto max-w-6xl px-4 pt-16 pb-10 sm:px-6 sm:pt-20">
        <div className="grid grid-cols-2 gap-x-8 gap-y-12 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div className="col-span-2 md:col-span-1">
            <Link
              href="/"
              aria-label="SeoBoost home"
              className="inline-flex rounded-lg"
            >
              <SeoBoostWordmark markSize={28} inverse />
            </Link>
            <p className="mt-5 max-w-xs text-sm leading-relaxed text-white/55">
              Technical SEO audits from the HTML your server sends: up to{' '}
              50 pages on Hobby or 500 on Pro, {SCANNER_CHECK_COUNT} checks, an
              internal link graph, an A–F score and a fix list. Not a GEO score.
            </p>
          </div>
          <FooterCol
            title="Product"
            links={[
              { href: '/#features', label: 'What you get' },
              { href: '/#checks', label: 'Audit checks' },
              { href: '/pricing', label: 'Pricing' },
              { href: '/sample-report', label: 'Sample report' },
            ]}
          />
          <FooterCol
            title="Learn"
            links={[
              { href: '/glossary', label: 'SEO glossary' },
              { href: '/glossary/canonical-tag', label: 'Canonical tags' },
              { href: '/bot', label: 'About our crawler' },
              { href: 'mailto:hello@seoboost.app', label: 'Support' },
            ]}
          />
          <FooterCol
            title="Account"
            links={[
              { href: '/seo-audit-login', label: 'Sign in' },
              { href: '/sign-up', label: 'Create account' },
              { href: '/dashboard', label: 'Dashboard' },
            ]}
          />
        </div>
        <div className="mt-14 flex flex-col gap-2 border-t border-white/10 pt-6 text-xs text-white/45 sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} SeoBoost. Technical SEO audits.</p>
          <p>Crawling, indexing and links. Not a GEO score.</p>
        </div>
      </div>
    </footer>
  )
}

function FooterCol({
  title,
  links,
}: {
  title: string
  links: { href: string; label: string }[]
}) {
  return (
    <div>
      <p className="mb-4 text-sm font-semibold text-white">{title}</p>
      <ul className="space-y-3">
        {links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              className="rounded text-sm text-white/55 transition-colors hover:text-white"
            >
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
