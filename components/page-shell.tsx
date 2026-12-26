import { ArrowLeft, ChevronRight } from 'lucide-react'
import Link from 'next/link'
import { ScanUrlForm } from '@/components/marketing/scan-url-form'
import { FREE_SCAN_LIMIT } from '@/lib/crawl-limits'
import { cn } from '@/lib/utils'

/** A solid white button for use on the dark bands. */
export const inkButton =
  'inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-[10px] bg-white px-4 text-sm font-semibold whitespace-nowrap text-[#06071b] transition-colors hover:bg-white/90'

/** The light and the faint crawl grid behind a dark band. */
export function InkBackdrop({ className }: { className?: string }) {
  return (
    <>
      <div
        aria-hidden
        className={cn('ink-glow absolute inset-0 -z-10', className)}
      />
      <div aria-hidden className="ink-grid absolute inset-0 -z-10" />
    </>
  )
}

export interface Crumb {
  label: string
  href?: string
}

export function Crumbs({
  items,
  className,
}: {
  items: Crumb[]
  className?: string
}) {
  return (
    <nav aria-label="Breadcrumb" className={className}>
      <ol className="flex flex-wrap items-center gap-1.5 text-sm text-white/55">
        {items.map((item, index) => (
          <li key={item.label} className="flex items-center gap-1.5">
            {index > 0 && (
              <ChevronRight aria-hidden className="size-3.5 text-white/30" />
            )}
            {item.href ? (
              <Link
                href={item.href}
                className="rounded transition-colors hover:text-white"
              >
                {item.label}
              </Link>
            ) : (
              <span aria-current="page" className="text-white/90">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}

/**
 * The dark band that opens every page. It slides under the sticky header
 * (which is transparent at the top of the page), and `overlap` leaves room
 * for the first block of content to sit across its lower edge.
 */
export function PageHero({
  title,
  intro,
  crumbs,
  tag,
  align = 'left',
  width = 'max-w-6xl',
  overlap = false,
  children,
}: {
  title: React.ReactNode
  intro?: React.ReactNode
  crumbs?: Crumb[]
  /** A short category label shown above the title. */
  tag?: string
  align?: 'left' | 'center'
  /** Tailwind max-width class for the inner column. */
  width?: string
  overlap?: boolean
  children?: React.ReactNode
}) {
  const centred = align === 'center'
  return (
    <section
      data-ink
      className="ink relative isolate -mt-16 overflow-hidden pt-16"
    >
      <InkBackdrop />
      <div
        className={cn(
          'container mx-auto px-4 pt-12 sm:px-6 sm:pt-16',
          width,
          overlap ? 'pb-36 sm:pb-44' : 'pb-14 sm:pb-20'
        )}
      >
        {crumbs && (
          <Crumbs
            items={crumbs}
            className={cn('rise mb-7', centred && 'flex justify-center')}
          />
        )}
        <div
          className={cn(
            centred ? 'mx-auto max-w-3xl text-center' : 'max-w-3xl'
          )}
        >
          {tag && (
            <p className="rise mb-5 inline-flex rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-xs font-medium text-white/80">
              {tag}
            </p>
          )}
          <h1 className="rise rise-1 text-fade text-balance font-display text-[2.5rem] leading-[1.04] tracking-[-0.032em] sm:text-[3.5rem]">
            {title}
          </h1>
          {intro && (
            <p className="rise rise-2 mt-5 text-lg leading-relaxed text-pretty text-white/65 sm:text-xl">
              {intro}
            </p>
          )}
        </div>
        {children && <div className="rise rise-2 mt-8">{children}</div>}
      </div>
    </section>
  )
}

/**
 * The dark band at the top of a signed-in screen. Content that follows can
 * pull itself up over the lower edge with a negative top margin.
 */
export function AppHero({
  title,
  intro,
  back,
  actions,
  children,
}: {
  title: React.ReactNode
  intro?: React.ReactNode
  back?: { href: string; label: string }
  actions?: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <section
      data-ink
      className="ink relative isolate -mt-16 overflow-hidden pt-16"
    >
      <InkBackdrop />
      <div className="container mx-auto max-w-6xl px-4 pt-9 pb-32 sm:px-6 sm:pt-12 sm:pb-36">
        {back && (
          <Link
            href={back.href}
            className="mb-5 inline-flex items-center gap-1.5 rounded text-sm text-white/55 transition-colors hover:text-white"
          >
            <ArrowLeft aria-hidden className="size-4" />
            {back.label}
          </Link>
        )}
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-fade font-display text-[2rem] leading-[1.08] tracking-[-0.03em] sm:text-[2.5rem]">
              {title}
            </h1>
            {intro && (
              <p className="mt-2.5 max-w-2xl text-[15px] leading-relaxed text-white/60 sm:text-base">
                {intro}
              </p>
            )}
          </div>
          {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
        </div>
        {children && <div className="mt-8">{children}</div>}
      </div>
    </section>
  )
}

/** A dark band that sits behind the top of a page whose content starts on it. */
export function InkBand({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      data-ink
      className={cn(
        'ink pointer-events-none absolute inset-x-0 top-0 isolate overflow-hidden print:hidden',
        className
      )}
    >
      <InkBackdrop />
    </div>
  )
}

export function SectionHeading({
  title,
  children,
  tone = 'light',
  align = 'center',
}: {
  title: string
  children?: React.ReactNode
  tone?: 'light' | 'dark'
  align?: 'center' | 'left'
}) {
  return (
    <div
      className={cn('max-w-3xl', align === 'center' && 'mx-auto text-center')}
    >
      <h2
        className={cn(
          'text-balance font-display text-[2rem] leading-[1.08] tracking-[-0.03em] sm:text-5xl',
          tone === 'dark' && 'text-fade'
        )}
      >
        {title}
      </h2>
      {children && (
        <p
          className={cn(
            'mt-5 text-lg leading-relaxed text-pretty',
            tone === 'dark' ? 'text-white/60' : 'text-muted-foreground'
          )}
        >
          {children}
        </p>
      )}
    </div>
  )
}

/** The rounded dark panel with the address box that closes a marketing page. */
export function ClosingCta({
  title = 'Find out what a crawler sees on your site',
  body,
  signedIn = false,
  className,
}: {
  title?: string
  body?: React.ReactNode
  signedIn?: boolean
  className?: string
}) {
  return (
    <section className={cn('pb-24 sm:pb-32', className)}>
      <div className="container mx-auto max-w-6xl px-4 sm:px-6">
        <div className="ink relative isolate overflow-hidden rounded-[2rem] px-6 py-16 text-center sm:px-12 sm:py-24">
          <InkBackdrop />
          <h2 className="text-fade mx-auto max-w-3xl text-balance font-display text-[2rem] leading-[1.08] tracking-[-0.03em] sm:text-5xl">
            {title}
          </h2>
          <p className="mx-auto mt-5 max-w-xl text-lg leading-relaxed text-pretty text-white/60">
            {body ?? (
              <>
                An audit usually takes a minute or two. The first{' '}
                {FREE_SCAN_LIMIT} are free.
              </>
            )}
          </p>
          <ScanUrlForm
            signedIn={signedIn}
            tone="dark"
            className="mx-auto mt-10 text-center"
            hint={
              signedIn
                ? 'Starts a scan on your account.'
                : 'You will create an account on the next step.'
            }
          />
        </div>
      </div>
    </section>
  )
}
