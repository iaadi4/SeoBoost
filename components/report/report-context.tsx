'use client'

import { createContext, useContext } from 'react'
import type { PageDetail } from '@/lib/report-access'
import type { CheckCategory, IssueTier, SEOReport } from '@/lib/report-types'
import type { PageFilter } from '@/lib/report-view'

export type ReportTab =
  'overview' | 'issues' | 'pages' | 'links' | 'performance'

export type ReportMode = 'owner' | 'shared' | 'sample'

export interface IssueFocus {
  tier?: IssueTier | 'all'
  category?: CheckCategory | 'all'
  /** Check id to open and scroll to. */
  checkId?: string
}

export interface ReportContextValue {
  report: SEOReport
  reportId: string
  mode: ReportMode
  /** Open the page panel for a crawled URL. */
  openPage: (url: string) => void
  /** Whether a URL was crawled, so links to it can open the panel. */
  hasPage: (url: string) => boolean
  showIssues: (focus?: IssueFocus) => void
  showPages: (filter?: PageFilter) => void
  showTab: (tab: ReportTab) => void
  loadPage: (url: string) => Promise<PageDetail>
  /** Query string to append to export and API URLs (share token), or ''. */
  accessQuery: string
}

export const ReportContext = createContext<ReportContextValue | null>(null)

export function useReport(): ReportContextValue {
  const value = useContext(ReportContext)
  if (!value) throw new Error('useReport must be used inside a report view')
  return value
}
