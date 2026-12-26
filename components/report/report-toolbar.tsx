'use client'

import {
  Check,
  ChevronDown,
  Copy,
  Download,
  Link2,
  RefreshCw,
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { buildEditorFixPrompt, findingsFromAggregated } from '@/lib/llm-export'
import { useReport } from './report-context'

/** A button that opens a small panel; closes on outside click and Escape. */
function Popover({
  label,
  icon,
  children,
  align = 'right',
}: {
  label: string
  icon: ReactNode
  children: (close: () => void) => ReactNode
  align?: 'left' | 'right'
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node))
        setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={root} className="relative">
      <Button
        variant="outline"
        size="sm"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((value) => !value)}
      >
        {icon}
        {label}
        <ChevronDown className="size-3.5 opacity-60" aria-hidden />
      </Button>
      {open && (
        <div
          className={`absolute top-full z-30 mt-2 w-72 rounded-2xl border border-border bg-popover p-2 shadow-lg ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

function ExportMenu() {
  const { reportId, accessQuery } = useReport()
  const href = (type: string) =>
    `/api/report/${reportId}/export?type=${type}${accessQuery}`
  const items = [
    {
      type: 'issues',
      label: 'Issues (CSV)',
      hint: 'One row per failing check per page',
    },
    {
      type: 'pages',
      label: 'Pages (CSV)',
      hint: 'Every URL with status, titles, depth, inlinks',
    },
    {
      type: 'links',
      label: 'Links (CSV)',
      hint: 'Broken links, redirects and orphan pages',
    },
    {
      type: 'json',
      label: 'Full report (JSON)',
      hint: 'Everything, for your own tooling',
    },
  ]
  return (
    <Popover label="Export" icon={<Download className="size-4" aria-hidden />}>
      {(close) => (
        <ul>
          {items.map((item) => (
            <li key={item.type}>
              <a
                href={href(item.type)}
                onClick={close}
                className="block rounded-xl px-3 py-2 outline-none hover:bg-muted focus-visible:bg-muted"
              >
                <span className="block text-sm font-medium">{item.label}</span>
                <span className="block text-xs text-muted-foreground">
                  {item.hint}
                </span>
              </a>
            </li>
          ))}
          <li className="mt-1 border-t border-border pt-1">
            <button
              type="button"
              onClick={() => {
                close()
                window.print()
              }}
              className="block w-full rounded-xl px-3 py-2 text-left outline-none hover:bg-muted focus-visible:bg-muted"
            >
              <span className="block text-sm font-medium">
                Print or save as PDF
              </span>
              <span className="block text-xs text-muted-foreground">
                The tab you are looking at
              </span>
            </button>
          </li>
        </ul>
      )}
    </Popover>
  )
}

function ShareMenu({ initialToken }: { initialToken: string | null }) {
  const { reportId } = useReport()
  const [token, setToken] = useState(initialToken)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const link =
    token && typeof window !== 'undefined'
      ? `${window.location.origin}/r/${token}`
      : ''

  const request = async (method: 'POST' | 'DELETE') => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/report/${reportId}/share`, { method })
      const body = (await res.json().catch(() => ({}))) as {
        shareToken?: string | null
        error?: string
      }
      if (!res.ok) throw new Error(body.error || 'Could not update sharing.')
      setToken(body.shareToken ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update sharing.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Popover
      label={token ? 'Shared' : 'Share'}
      icon={<Link2 className="size-4" aria-hidden />}
    >
      {() => (
        <div className="p-2">
          {token ? (
            <>
              <p className="text-sm font-medium">
                Anyone with this link can view the report
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Read-only. They do not need an account and cannot see your other
                scans.
              </p>
              <div className="mt-3 flex gap-2">
                <input
                  readOnly
                  value={link}
                  aria-label="Share link"
                  onFocus={(event) => event.currentTarget.select()}
                  className="h-9 min-w-0 flex-1 rounded-full border border-border bg-background px-3 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                />
                <Button
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(link).then(() => {
                      setCopied(true)
                      setTimeout(() => setCopied(false), 2000)
                    })
                  }}
                >
                  {copied ? (
                    <Check className="size-4" aria-hidden />
                  ) : (
                    <Copy className="size-4" aria-hidden />
                  )}
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void request('DELETE')}
                className="mt-3 text-sm text-destructive underline underline-offset-4 disabled:opacity-50"
              >
                Turn off link
              </button>
            </>
          ) : (
            <>
              <p className="text-sm font-medium">Share a read-only link</p>
              <p className="mt-1 text-xs text-muted-foreground">
                For a client or teammate. They do not need an account, and you
                can turn the link off at any time.
              </p>
              <Button
                size="sm"
                className="mt-3"
                disabled={busy}
                onClick={() => void request('POST')}
              >
                {busy ? 'Creating link…' : 'Create link'}
              </Button>
            </>
          )}
          {error && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </Popover>
  )
}

function CopyPromptButton({ domainUrl }: { domainUrl: string }) {
  const { report } = useReport()
  const [copied, setCopied] = useState(false)
  return (
    <Button
      size="sm"
      title="Copies the failing checks as instructions for an AI coding assistant"
      onClick={() => {
        const prompt = buildEditorFixPrompt({
          siteUrl: domainUrl,
          score: report.summary?.score,
          grade: report.summary?.grade,
          pagesCrawled: report.coverage?.crawled ?? report.pagesScanned,
          pageCap: report.coverage?.cap,
          findings: findingsFromAggregated(report.aggregatedChecks ?? []),
        })
        void navigator.clipboard.writeText(prompt).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 2500)
        })
      }}
    >
      {copied ? (
        <Check className="size-4" aria-hidden />
      ) : (
        <Copy className="size-4" aria-hidden />
      )}
      {copied ? 'Copied' : 'Copy fix prompt'}
    </Button>
  )
}

export function ReportToolbar({
  domainUrl,
  shareToken,
}: {
  domainUrl: string
  shareToken: string | null
}) {
  const { mode } = useReport()
  if (mode === 'sample') return null
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      {mode === 'owner' && (
        <form action="/api/scan" method="post">
          <input type="hidden" name="url" value={domainUrl} />
          <Button variant="outline" size="sm" type="submit">
            <RefreshCw className="size-4" aria-hidden />
            Scan again
          </Button>
        </form>
      )}
      {mode === 'owner' && <ShareMenu initialToken={shareToken} />}
      <ExportMenu />
      {mode === 'owner' && <CopyPromptButton domainUrl={domainUrl} />}
    </div>
  )
}
