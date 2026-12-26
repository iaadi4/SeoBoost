'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Grade } from '@/lib/report-types'
import { gradeFromScore } from '@/lib/scoring'
import { cn } from '@/lib/utils'

/* ── Grade ruler ───────────────────────────────────────────────────────────
   The score on the scale it is graded on, so the distance to the next grade
   is visible instead of implied. */

const GRADE_BANDS: Array<{ grade: Grade; from: number; to: number }> = [
  { grade: 'F', from: 0, to: 60 },
  { grade: 'D', from: 60, to: 70 },
  { grade: 'C', from: 70, to: 80 },
  { grade: 'B', from: 80, to: 90 },
  { grade: 'A', from: 90, to: 100 },
]

export function gradeColor(grade: Grade | string | undefined): string {
  if (grade === 'A' || grade === 'B') return 'var(--viz-ok)'
  if (grade === 'C' || grade === 'D') return 'var(--viz-redirect)'
  return 'var(--viz-error)'
}

export function GradeRuler({ score, grade }: { score: number; grade: Grade }) {
  const clamped = Math.min(100, Math.max(0, score))
  const next = GRADE_BANDS.find((band) => band.from > clamped)
  return (
    <div>
      <div
        className="relative"
        role="img"
        aria-label={`Score ${score} out of 100, grade ${grade}${
          next ? `. ${next.from - clamped} points to grade ${next.grade}` : ''
        }`}
      >
        <div className="flex h-2 gap-0.5">
          {GRADE_BANDS.map((band) => (
            <div
              key={band.grade}
              className="h-full first:rounded-l-full last:rounded-r-full"
              style={{
                width: `${band.to - band.from}%`,
                background:
                  band.grade === grade ? gradeColor(grade) : 'var(--viz-track)',
              }}
            />
          ))}
        </div>
        <div
          className="absolute -top-1 h-4 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
          style={{ left: `${clamped}%` }}
        />
      </div>
      <div
        className="mt-1.5 flex text-[11px] text-muted-foreground"
        aria-hidden
      >
        {GRADE_BANDS.map((band) => (
          <span
            key={band.grade}
            className={cn(
              'text-center',
              band.grade === grade && 'font-semibold text-foreground'
            )}
            style={{ width: `${band.to - band.from}%` }}
          >
            {band.grade}
          </span>
        ))}
      </div>
    </div>
  )
}

/* ── Segmented bar ─────────────────────────────────────────────────────────
   One whole split into parts. The legend carries every name and count, so
   nothing depends on colour or on hovering. */

export interface Segment {
  key: string
  label: string
  value: number
  color: string
  detail?: string
}

export function SegmentedBar({
  segments,
  label,
  onSelect,
}: {
  segments: Segment[]
  label: string
  onSelect?: (key: string) => void
}) {
  const [active, setActive] = useState<string | null>(null)
  const visible = segments.filter((segment) => segment.value > 0)
  const total = visible.reduce((sum, segment) => sum + segment.value, 0)
  if (total === 0) return null

  const share = (value: number) => {
    const pct = (value / total) * 100
    return pct > 0 && pct < 1 ? '<1%' : `${Math.round(pct)}%`
  }

  return (
    <div>
      <div
        className="flex h-7 gap-0.5"
        role="img"
        aria-label={`${label}: ${visible
          .map(
            (segment) =>
              `${segment.label} ${segment.value} (${share(segment.value)})`
          )
          .join(', ')}`}
      >
        {visible.map((segment) => {
          const pct = (segment.value / total) * 100
          return (
            <div
              key={segment.key}
              className={cn(
                'flex min-w-1 items-center rounded-[4px] px-2 text-xs font-medium text-white transition-opacity',
                active && active !== segment.key && 'opacity-40'
              )}
              style={{ width: `${pct}%`, background: segment.color }}
              onPointerEnter={() => setActive(segment.key)}
              onPointerLeave={() => setActive(null)}
            >
              {/* Only printed when the block is wide enough to hold it. */}
              {pct >= 12 && (
                <span className="tabular-nums">{share(segment.value)}</span>
              )}
            </div>
          )
        })}
      </div>
      <ul className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        {visible.map((segment) => {
          const row = (
            <>
              <span
                className="size-2.5 shrink-0 rounded-[3px]"
                style={{ background: segment.color }}
                aria-hidden
              />
              <span className="min-w-0 flex-1 truncate text-left">
                {segment.label}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {segment.value.toLocaleString('en-US')}
              </span>
            </>
          )
          return (
            <li
              key={segment.key}
              title={segment.detail}
              onPointerEnter={() => setActive(segment.key)}
              onPointerLeave={() => setActive(null)}
            >
              {onSelect ? (
                <button
                  type="button"
                  onClick={() => onSelect(segment.key)}
                  className="flex w-full items-center gap-2 rounded-md py-0.5 underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  {row}
                </button>
              ) : (
                <div className="flex items-center gap-2 py-0.5">{row}</div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/* ── Meter rows ────────────────────────────────────────────────────────────
   One score per named row. One hue; the row label and the number do the
   identifying. */

export interface MeterRow {
  key: string
  label: string
  /** 0–100, or null when nothing was scored. */
  value: number | null
  note?: string
}

export function MeterRows({
  rows,
  onSelect,
}: {
  rows: MeterRow[]
  onSelect?: (key: string) => void
}) {
  return (
    <ul className="space-y-1">
      {rows.map((row) => {
        const body = (
          <>
            <span className="flex items-baseline justify-between gap-3">
              <span className="truncate text-sm">{row.label}</span>
              <span className="shrink-0 text-sm tabular-nums">
                {row.value == null ? '—' : row.value}
              </span>
            </span>
            <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-viz-track">
              {row.value != null && (
                <span
                  className="block h-full rounded-full"
                  style={{
                    width: `${Math.max(2, row.value)}%`,
                    background:
                      row.value >= 80
                        ? 'var(--viz-ok)'
                        : row.value >= 60
                          ? 'var(--viz-redirect)'
                          : 'var(--viz-error)',
                  }}
                />
              )}
            </span>
            {row.note && (
              <span className="mt-1 block text-xs text-muted-foreground">
                {row.note}
              </span>
            )}
          </>
        )
        return (
          <li key={row.key}>
            {onSelect ? (
              <button
                type="button"
                onClick={() => onSelect(row.key)}
                className="block w-full rounded-lg px-2 py-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                {body}
              </button>
            ) : (
              <div className="px-2 py-2">{body}</div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/* ── Column chart ──────────────────────────────────────────────────────────
   A short ordered series (click depth). Single hue, value on each cap. */

export interface Column {
  label: string
  value: number
  /** Marks columns past a threshold worth pointing at. */
  flagged?: boolean
}

export function ColumnChart({
  columns,
  label,
  unit,
}: {
  columns: Column[]
  label: string
  unit: string
}) {
  const max = Math.max(1, ...columns.map((column) => column.value))
  const height = 120
  return (
    <figure>
      <div
        className="flex items-end gap-0.5"
        style={{ height: height + 20 }}
        role="img"
        aria-label={`${label}: ${columns
          .map((column) => `${column.label}: ${column.value} ${unit}`)
          .join(', ')}`}
      >
        {columns.map((column) => {
          const barHeight =
            column.value === 0 ? 0 : Math.max(3, (column.value / max) * height)
          return (
            <div
              key={column.label}
              className="group flex min-w-0 flex-1 flex-col items-center justify-end"
            >
              <span className="mb-1 text-xs tabular-nums text-muted-foreground group-hover:text-foreground">
                {column.value > 0 ? column.value.toLocaleString('en-US') : ''}
              </span>
              <div
                className="w-full max-w-6 rounded-t-[4px] transition-opacity group-hover:opacity-80"
                style={{
                  height: barHeight,
                  background: column.flagged
                    ? 'var(--viz-redirect)'
                    : 'var(--viz-ok)',
                }}
                title={`${column.label}: ${column.value} ${unit}`}
              />
            </div>
          )
        })}
      </div>
      <div className="flex gap-0.5 border-t border-border pt-1.5" aria-hidden>
        {columns.map((column) => (
          <span
            key={column.label}
            className="min-w-0 flex-1 text-center text-[11px] tabular-nums text-muted-foreground"
          >
            {column.label}
          </span>
        ))}
      </div>
    </figure>
  )
}

/* ── Score trend ───────────────────────────────────────────────────────────
   Score across scans of one site. The pointer finds the nearest scan; the
   list under the chart is its table view. */

export interface TrendPoint {
  id: string
  date: string
  label: string
  score: number
}

export function ScoreTrend({
  points,
  currentId,
}: {
  points: TrendPoint[]
  currentId?: string
}) {
  const gradientId = useId()
  const frame = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  // Drawn at the container's real width so labels are never scaled down.
  const [width, setWidth] = useState(320)

  useEffect(() => {
    const node = frame.current
    if (!node) return
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.width ?? 0)
      if (next > 0) setWidth(next)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const height = 150
  const pad = { top: 14, right: 16, bottom: 22, left: 30 }
  const innerW = width - pad.left - pad.right
  const innerH = height - pad.top - pad.bottom

  const geometry = useMemo(() => {
    const scores = points.map((point) => point.score)
    const low = Math.max(0, Math.floor((Math.min(...scores) - 8) / 10) * 10)
    const high = Math.min(100, Math.ceil((Math.max(...scores) + 5) / 10) * 10)
    const span = Math.max(10, high - low)
    const x = (index: number) =>
      pad.left +
      (points.length === 1
        ? innerW / 2
        : (index / (points.length - 1)) * innerW)
    const y = (score: number) =>
      pad.top + innerH - ((score - low) / span) * innerH
    const ticks = [low, low + span / 2, low + span].map((tick) =>
      Math.round(tick)
    )
    return { x, y, ticks, low }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, width])

  if (points.length < 2) return null
  const { x, y, ticks } = geometry
  const line = points
    .map(
      (point, index) =>
        `${index === 0 ? 'M' : 'L'}${x(index)},${y(point.score)}`
    )
    .join(' ')
  const area = `${line} L${x(points.length - 1)},${pad.top + innerH} L${x(0)},${pad.top + innerH} Z`
  const current = points.findIndex((point) => point.id === currentId)
  const focus = hover ?? -1
  const focused = focus >= 0 ? points[focus] : null

  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const px = ((event.clientX - box.left) / box.width) * width
    const ratio = (px - pad.left) / innerW
    const index = Math.round(ratio * (points.length - 1))
    setHover(Math.min(points.length - 1, Math.max(0, index)))
  }

  return (
    <div ref={frame} className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        className="block touch-none"
        role="img"
        aria-label={`Score over ${points.length} scans, from ${points[0].score} to ${points[points.length - 1].score}`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--viz-ok)" stopOpacity="0.14" />
            <stop offset="100%" stopColor="var(--viz-ok)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke="var(--border)"
              strokeWidth="1"
            />
            <text
              x={pad.left - 8}
              y={y(tick) + 4}
              textAnchor="end"
              className="fill-muted-foreground text-[11px] tabular-nums"
            >
              {tick}
            </text>
          </g>
        ))}
        <path d={area} fill={`url(#${gradientId})`} />
        <path
          d={line}
          fill="none"
          stroke="var(--viz-ok)"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {focused && (
          <line
            x1={x(focus)}
            x2={x(focus)}
            y1={pad.top}
            y2={pad.top + innerH}
            stroke="var(--muted-foreground)"
            strokeWidth="1"
            opacity="0.5"
          />
        )}
        {points.map((point, index) => (
          <circle
            key={point.id}
            cx={x(index)}
            cy={y(point.score)}
            r={index === focus ? 5 : index === current ? 4.5 : 3}
            fill="var(--viz-ok)"
            stroke="var(--card)"
            strokeWidth="2"
          />
        ))}
        <text
          x={x(0)}
          y={height - 4}
          textAnchor="start"
          className="fill-muted-foreground text-[11px]"
        >
          {points[0].label}
        </text>
        <text
          x={x(points.length - 1)}
          y={height - 4}
          textAnchor="end"
          className="fill-muted-foreground text-[11px]"
        >
          {points[points.length - 1].label}
        </text>
      </svg>
      {focused && (
        <div
          className="pointer-events-none absolute top-0 whitespace-nowrap rounded-lg border border-border bg-popover px-2.5 py-1.5 text-xs shadow-sm"
          style={{
            left: `${(x(focus) / width) * 100}%`,
            transform: `translateX(${focus >= (points.length - 1) / 2 ? 'calc(-100% - 8px)' : '8px'})`,
          }}
        >
          <span className="block text-sm font-semibold tabular-nums">
            {focused.score}
          </span>
          <span className="text-muted-foreground">{focused.label}</span>
        </div>
      )}
    </div>
  )
}

/* ── Threshold scale ───────────────────────────────────────────────────────
   Where a measured value sits against fixed good / poor thresholds. The
   rating is always written out next to it. */

export function ThresholdScale({
  value,
  good,
  poor,
  label,
}: {
  value: number
  good: number
  poor: number
  label: string
}) {
  // The scale runs to 1.5× the "poor" threshold so all three zones are visible.
  const max = poor * 1.5
  const position = Math.min(100, Math.max(0, (value / max) * 100))
  const goodPct = (good / max) * 100
  const poorPct = (poor / max) * 100
  return (
    <div className="relative mt-3" role="img" aria-label={label}>
      <div className="flex h-1.5 gap-0.5">
        <div
          className="h-full rounded-l-full"
          style={{ width: `${goodPct}%`, background: 'var(--viz-ok)' }}
        />
        <div
          className="h-full"
          style={{
            width: `${poorPct - goodPct}%`,
            background: 'var(--viz-redirect)',
          }}
        />
        <div
          className="h-full flex-1 rounded-r-full"
          style={{ background: 'var(--viz-error)' }}
        />
      </div>
      <div
        className="absolute -top-1 h-3.5 w-1 -translate-x-1/2 rounded-full bg-foreground ring-2 ring-card"
        style={{ left: `${position}%` }}
      />
    </div>
  )
}

/**
 * A score trend small enough for a table cell. No axes: the latest value is
 * printed beside it, and the line only has to show direction.
 */
export function Sparkline({
  values,
  label,
  width = 96,
  height = 28,
}: {
  values: number[]
  label: string
  width?: number
  height?: number
}) {
  if (values.length < 2) {
    return <span className="text-xs text-muted-foreground">First scan</span>
  }
  const pad = 3
  // A fixed 0–100 scale would flatten real movement; pad the observed range instead.
  const min = Math.max(0, Math.min(...values) - 5)
  const max = Math.min(100, Math.max(...values) + 5)
  const span = Math.max(1, max - min)
  const x = (index: number) =>
    pad + (index / (values.length - 1)) * (width - pad * 2)
  const y = (value: number) =>
    height - pad - ((value - min) / span) * (height - pad * 2)
  const points = values.map(
    (value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`
  )
  const last = values[values.length - 1]!
  return (
    <svg
      role="img"
      aria-label={label}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="overflow-visible"
    >
      <polyline
        points={points.join(' ')}
        fill="none"
        stroke="var(--viz-neutral)"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx={x(values.length - 1)}
        cy={y(last)}
        r={3.5}
        fill={gradeColor(gradeFromScore(last))}
        stroke="var(--card)"
        strokeWidth={2}
      />
    </svg>
  )
}
