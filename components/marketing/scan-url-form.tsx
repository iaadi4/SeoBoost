'use client'

import { ArrowRight } from 'lucide-react'
import { useId, useState, useSyncExternalStore } from 'react'
import { cn } from '@/lib/utils'

function normaliseSiteUrl(raw: string) {
  const value = raw.trim()
  if (!value) return null
  const withProtocol = /^https?:\/\//i.test(value) ? value : `https://${value}`
  try {
    const url = new URL(withProtocol)
    if (!url.hostname.includes('.')) return null
    return url.toString()
  } catch {
    return null
  }
}

const PENDING_KEY = 'seoboost:pending-site'

function readPending(): string {
  try {
    return window.localStorage.getItem(PENDING_KEY) ?? ''
  } catch {
    return ''
  }
}

function writePending(value: string | null) {
  try {
    if (value) window.localStorage.setItem(PENDING_KEY, value)
    else window.localStorage.removeItem(PENDING_KEY)
  } catch {
    /* private mode or storage disabled: the address just is not remembered */
  }
}

const noSubscription = () => () => {}

/**
 * The "enter a domain" box. Signed-in visitors start a scan directly;
 * everyone else goes to sign-up, and the address they typed is kept in this
 * browser so the dashboard can offer it back once they have an account.
 */
export function ScanUrlForm({
  signedIn = false,
  tone = 'light',
  hint,
  className,
  restore = false,
  id: fixedId,
}: {
  signedIn?: boolean
  /** `dark` sits on the ink-coloured bands. */
  tone?: 'light' | 'dark'
  hint?: string
  className?: string
  /** Start with the address typed before sign-up, if there is one. */
  restore?: boolean
  id?: string
}) {
  const generatedId = useId()
  const id = fixedId ?? generatedId
  const pending = useSyncExternalStore(
    noSubscription,
    () => (restore ? readPending() : ''),
    () => ''
  )
  const [typed, setTyped] = useState<string | null>(null)
  const value = typed ?? pending
  const setValue = setTyped
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const dark = tone === 'dark'

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const next = normaliseSiteUrl(value)
    if (!next) {
      setError(
        value.trim()
          ? 'Enter a website address, like example.com'
          : 'Enter a website address to audit'
      )
      return
    }
    setError(null)
    setSubmitting(true)

    if (signedIn) {
      writePending(null)
      const form = event.currentTarget
      const hidden = document.createElement('input')
      hidden.type = 'hidden'
      hidden.name = 'url'
      hidden.value = next
      form.appendChild(hidden)
      form.submit()
      return
    }
    writePending(value.trim())
    window.location.href = `/sign-up?url=${encodeURIComponent(next)}`
  }

  return (
    <form
      action={signedIn ? '/api/scan' : undefined}
      method={signedIn ? 'POST' : undefined}
      onSubmit={handleSubmit}
      noValidate
      className={cn('w-full max-w-xl', className)}
    >
      <label htmlFor={id} className="sr-only">
        Website address
      </label>
      <div
        className={cn(
          'flex flex-col gap-2 rounded-2xl border p-2 transition-shadow sm:flex-row',
          dark
            ? 'border-white/15 bg-white/[0.07] shadow-[0_0_0_1px_rgb(255_255_255/0.03),0_20px_50px_-20px_rgb(88_80_255/0.8)] backdrop-blur-md focus-within:border-white/40'
            : 'border-input bg-card shadow-[0_1px_2px_rgb(20_21_43/0.06),0_16px_40px_-24px_rgb(42_38_201/0.35)] focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/15',
          error && (dark ? 'border-rose-300/70' : 'border-destructive')
        )}
      >
        <div className="flex min-w-0 flex-1 items-center">
          <span
            aria-hidden
            className={cn(
              'pl-3.5 font-mono text-[15px]',
              dark ? 'text-white/35' : 'text-muted-foreground/60'
            )}
          >
            https://
          </span>
          <input
            id={id}
            type="text"
            inputMode="url"
            autoComplete="url"
            spellCheck={false}
            placeholder="yourdomain.com"
            value={value}
            onChange={(event) => {
              setValue(event.target.value)
              if (error) setError(null)
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${id}-note`}
            disabled={submitting}
            className={cn(
              'h-12 min-w-0 flex-1 bg-transparent pr-3 pl-0.5 font-mono text-[15px] outline-none disabled:opacity-60',
              dark
                ? 'text-white placeholder:text-white/35'
                : 'text-foreground placeholder:text-muted-foreground/60'
            )}
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className={cn(
            'group inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl px-6 text-[15px] font-semibold transition-colors outline-none focus-visible:ring-4 disabled:opacity-60',
            dark
              ? 'bg-white text-[#06071b] hover:bg-white/90 focus-visible:ring-white/30'
              : 'bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-primary/30'
          )}
        >
          {submitting ? 'Starting…' : 'Audit my site'}
          <ArrowRight
            aria-hidden
            className="size-4 transition-transform group-hover:translate-x-0.5"
          />
        </button>
      </div>
      <p
        id={`${id}-note`}
        role={error ? 'alert' : undefined}
        className={cn(
          'mt-3 text-sm',
          error
            ? dark
              ? 'font-medium text-rose-200'
              : 'text-destructive'
            : dark
              ? 'text-white/50'
              : 'text-muted-foreground'
        )}
      >
        {error ?? hint ?? 'Free for 3 audits. No credit card.'}
      </p>
    </form>
  )
}
