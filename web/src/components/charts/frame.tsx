import { useLayoutEffect, useRef, useState, type ReactNode } from "react"

import { cn } from "@/lib/utils"
import { scaleFor, seriesColor, textWidth } from "./scale"
import type { LineChartProps, Series } from "./types"

/** Width of an element, kept up to date. 0 until it is measured. */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.clientWidth)
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

export interface TipRow { key: string; label: string; value: string; color?: string }

/** The box next to the pointer. Beside the point when it fits, else pushed inside the chart. */
export function Tip({ x, top = 0, width, title, rows }: { x: number; top?: number; width: number; title: string; rows: TipRow[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [left, setLeft] = useState(0)
  useLayoutEffect(() => {
    const own = ref.current?.offsetWidth ?? 0
    const beside = x + 12 + own <= width ? x + 12 : x - 12 - own
    setLeft(Math.max(0, Math.min(width - own, beside)))
  }, [x, width, title, rows])
  return (
    <div ref={ref} aria-hidden style={{ left, top, maxWidth: width }} className="pointer-events-none absolute z-10 w-max rounded-md border bg-popover px-2.5 py-2 text-xs text-popover-foreground shadow-md">
      <p className="text-muted-foreground">{title}</p>
      {rows.map((r) => (
        <p key={r.key} className="mt-1 flex items-center gap-2">
          {r.color ? <span style={{ background: r.color }} className="h-0.5 w-3 shrink-0 rounded-full" /> : null}
          <strong className="shrink-0 font-semibold tabular-nums">{r.value}</strong>
          <span className="max-w-40 truncate text-muted-foreground">{r.label}</span>
        </p>
      ))}
    </div>
  )
}

const UNKNOWN_FILL = "color-mix(in oklab, var(--muted-foreground) 14%, var(--card))"

export function Legend({ series, line, unknown }: { series: Series[]; line?: boolean; /** Some positions have no known value. */ unknown?: boolean }) {
  if (series.length < 2 && !unknown) return null
  return (
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-soft-foreground">
      {series.map((s) => (
        <li key={s.key} className="flex max-w-full min-w-0 items-center gap-1.5">
          {s.muted ? <span aria-hidden className="w-4 shrink-0 border-t-2 border-dashed border-muted-foreground/60" /> : <span aria-hidden style={{ background: seriesColor(s) }} className={cn("shrink-0", line ? "h-0.5 w-4 rounded-full" : "size-2.5 rounded-[3px]")} />}
          <span className="truncate" title={s.label}>{s.label}</span>
        </li>
      ))}
      {unknown ? <li className="flex items-center gap-1.5"><span aria-hidden style={{ background: UNKNOWN_FILL }} className="size-2.5 shrink-0 rounded-[3px]" />Belum diketahui</li> : null}
    </ul>
  )
}

export interface Plot {
  left: number
  right: number
  /** Width of one x position, and the middle of position i. */
  band: number
  cx: (i: number) => number
  y: (value: number) => number
  active: number | null
}

/**
 * What a line and a column chart share: size, axes, and one tooltip for every series at the chosen x.
 * The nearest position is picked, so nobody has to hit a thin line. Arrow keys do the same as the pointer.
 */
export function XYFrame({ label, x, xLabel = (v) => v, series, format, axis = format, height = 220, columns, extent, total, children }: LineChartProps & {
  /** Every x has a band around it (columns) instead of sitting on the edges (lines). */
  columns?: boolean
  /** The values the y axis must hold. */
  extent: number[]
  total?: (i: number) => number | null
  children: (plot: Plot) => ReactNode
}) {
  const [ref, width] = useWidth()
  const [pick, setPick] = useState<{ i: number; key: boolean } | null>(null)
  const n = x.length
  const active = pick && pick.i < n ? pick.i : null

  const scale = scaleFor(extent)
  const marks = scale.ticks.map((t) => axis(t))
  const left = Math.ceil(Math.max(...marks.map(textWidth))) + 10
  const right = Math.max(left + 1, width - 10)
  const top = 8
  const bottom = height - 24
  const inner = right - left
  const band = columns ? inner / Math.max(1, n) : n > 1 ? inner / (n - 1) : inner
  const cx = (i: number) => (columns ? left + band * (i + 0.5) : n > 1 ? left + band * i : left + inner / 2)
  const y = (v: number) => bottom - ((v - scale.min) / (scale.max - scale.min)) * (bottom - top)

  const names = x.map((v) => xLabel(v))
  const room = Math.max(24, ...names.map(textWidth)) + 14
  const stride = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(inner / room))))

  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!n) return
    const at = event.clientX - event.currentTarget.getBoundingClientRect().left
    const i = columns ? Math.floor((at - left) / band) : Math.round((at - left) / band)
    setPick({ i: n === 1 ? 0 : Math.max(0, Math.min(n - 1, i)), key: false })
  }
  const keys = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") return setPick(null)
    const from = active ?? n - 1
    const to = { ArrowLeft: from - 1, ArrowRight: from + 1, PageUp: from - 7, PageDown: from + 7, Home: 0, End: n - 1 }[event.key]
    if (to === undefined || !n) return
    event.preventDefault()
    setPick({ i: Math.max(0, Math.min(n - 1, to)), key: true })
  }

  // A position nobody knows gets a grey strip: an empty spot alone would read as zero.
  const main = series.filter((s) => !s.muted)
  const unknown = x.flatMap((_, i) => (main.length && main.every((s) => typeof s.values[i] !== "number") ? [i] : []))

  const value = (v: number | null | undefined) => (v === null || v === undefined ? "Belum diketahui" : format(v))
  const sum = active !== null && total ? total(active) : null
  const rows: TipRow[] = active === null ? [] : [
    ...series.map((s) => ({ key: s.key, label: series.length > 1 ? s.label : "", value: value(s.values[active]), color: seriesColor(s) })),
    ...(sum === null ? [] : [{ key: "\0total", label: "Total", value: format(sum) }]),
  ]

  return (
    <div>
      <Legend series={series} line={!columns} unknown={unknown.length > 0} />
      <div
        ref={ref} role="group" aria-roledescription="grafik" aria-label={`${label}. Tombol panah kiri dan kanan membaca angkanya.`} tabIndex={0}
        style={{ height }} className="relative w-full touch-pan-y rounded-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
        onPointerDown={move} onPointerMove={move} onPointerCancel={() => setPick(null)}
        // After a tap the numbers stay until the seller taps somewhere else.
        onPointerLeave={(e) => { if (e.pointerType === "mouse") setPick(null) }}
        onFocus={(e) => { if (n && e.currentTarget.matches(":focus-visible")) setPick((p) => p ?? { i: n - 1, key: true }) }}
        onBlur={() => setPick(null)} onKeyDown={keys}
      >
        {width > 0 ? (
          <svg aria-hidden width={width} height={height} className="block overflow-visible">
            {unknown.map((i) => {
              const from = Math.max(left, cx(i) - band / 2)
              return <rect key={i} x={from} y={top} width={Math.min(right, cx(i) + band / 2) - from + (n > 1 ? 0.3 : 0)} height={bottom - top} fill={UNKNOWN_FILL} />
            })}
            {scale.ticks.map((t, i) => (
              <g key={t}>
                <line x1={left} x2={right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--input)" : "var(--border)"} shapeRendering="crispEdges" />
                <text x={left - 8} y={y(t)} dy="0.32em" textAnchor="end" fill="var(--muted-foreground)" className="text-[11px] tabular-nums">{marks[i]}</text>
              </g>
            ))}
            {names.map((name, i) => {
              if (i % stride) return null
              const half = textWidth(name) / 2
              const at = Math.max(half, Math.min(width - half, cx(i)))
              return <text key={i} x={at} y={height - 7} textAnchor="middle" fill="var(--muted-foreground)" className="text-[11px] tabular-nums">{name}</text>
            })}
            {active === null ? null : columns
              ? <rect x={cx(active) - Math.max(band, 3) / 2} y={top} width={Math.max(band, 3)} height={bottom - top} fill="var(--secondary)" />
              : <line x1={cx(active)} x2={cx(active)} y1={top} y2={bottom} stroke="var(--input)" />}
            {children({ left, right, band, cx, y, active })}
          </svg>
        ) : null}
        {active === null ? null : <Tip x={cx(active)} width={width} title={names[active]!} rows={rows} />}
        <span className="sr-only" aria-live="polite">{pick?.key && active !== null ? `${names[active]}: ${rows.map((r) => `${r.label} ${r.value}`.trim()).join(", ")}` : ""}</span>
      </div>
    </div>
  )
}
