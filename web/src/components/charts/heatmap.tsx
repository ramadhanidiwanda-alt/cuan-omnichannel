import { useState } from "react"

import { Tip, useWidth } from "./frame"
import { textWidth } from "./scale"
import type { HeatmapProps } from "./types"

const CELL_HEIGHT = 24
/** One hue, light to dark. Nothing at all gets the neutral surface, so "none" never looks like "a few". */
const shade = (ratio: number) => (ratio <= 0 ? "var(--muted)" : `color-mix(in oklab, var(--chart-1) ${Math.round(16 + ratio * 84)}%, var(--card))`)

export function Heatmap({ label, rows, columns, values, format }: HeatmapProps) {
  const [ref, width] = useWidth()
  const [pick, setPick] = useState<{ r: number; c: number; key: boolean } | null>(null)
  const max = Math.max(0, ...values.flat())
  const left = Math.ceil(Math.max(0, ...rows.map(textWidth))) + 10
  const cell = Math.max(1, (width - left) / Math.max(1, columns.length))
  const height = rows.length * CELL_HEIGHT + 20
  const stride = Math.max(1, Math.ceil((Math.max(0, ...columns.map(textWidth)) + 8) / cell))
  const active = pick && pick.r < rows.length && pick.c < columns.length ? pick : null
  const at = (r: number, c: number) => values[r]?.[c] ?? 0
  const clamp = (v: number, top: number) => Math.max(0, Math.min(top - 1, v))

  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const c = Math.floor((event.clientX - box.left - left) / cell)
    const r = Math.floor((event.clientY - box.top) / CELL_HEIGHT)
    setPick(c < 0 || r < 0 || c >= columns.length || r >= rows.length ? null : { r, c, key: false })
  }
  const keys = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") return setPick(null)
    const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key]
    if (!step) return
    event.preventDefault()
    const from = active ?? { r: 0, c: 0 }
    setPick({ r: clamp(from.r + step[0]!, rows.length), c: clamp(from.c + step[1]!, columns.length), key: true })
  }

  const title = active ? `${rows[active.r]}, ${columns[active.c]}` : ""
  return (
    <div>
      <div
        ref={ref} role="group" aria-roledescription="grafik" aria-label={`${label}. Tombol panah membaca angkanya.`} tabIndex={0}
        style={{ height }} className="relative w-full rounded-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
        onPointerDown={move} onPointerMove={move} onPointerCancel={() => setPick(null)}
        onPointerLeave={(e) => { if (e.pointerType === "mouse") setPick(null) }}
        onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) setPick((p) => p ?? { r: 0, c: 0, key: true }) }}
        onBlur={() => setPick(null)} onKeyDown={keys}
      >
        {width > 0 ? (
          <svg aria-hidden width={width} height={height} className="block">
            {rows.map((name, r) => (
              <g key={name}>
                <text x={0} y={(r + 0.5) * CELL_HEIGHT} dy="0.32em" fill="var(--muted-foreground)" className="text-[11px]">{name}</text>
                {columns.map((column, c) => {
                  const on = active?.r === r && active.c === c
                  return (
                    <rect
                      key={column} x={left + c * cell + 1} y={r * CELL_HEIGHT + 1} width={Math.max(1, cell - 2)} height={CELL_HEIGHT - 2} rx={2}
                      style={{ fill: shade(max ? at(r, c) / max : 0) }} stroke={on ? "var(--foreground)" : "none"} strokeWidth={1.5}
                    />
                  )
                })}
              </g>
            ))}
            {columns.map((name, c) => (c % stride || left + c * cell + textWidth(name) > width ? null : (
              <text key={name} x={left + c * cell + 1} y={height - 5} fill="var(--muted-foreground)" className="text-[11px] tabular-nums">{name}</text>
            )))}
          </svg>
        ) : null}
        {active ? <Tip x={left + (active.c + 0.5) * cell} top={active.r < rows.length / 2 ? (active.r + 1) * CELL_HEIGHT + 4 : Math.max(0, active.r * CELL_HEIGHT - 52)} width={width} title={title} rows={[{ key: "v", label: "", value: format(at(active.r, active.c)) }]} /> : null}
        <span className="sr-only" aria-live="polite">{active?.key ? `${title}: ${format(at(active.r, active.c))}` : ""}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>{format(0)}</span>
        {[0, 0.05, 0.3, 0.55, 0.8, 1].map((r) => <span key={r} aria-hidden style={{ background: shade(r) }} className="h-2.5 w-4 rounded-[2px]" />)}
        <span>{format(max)}</span>
      </div>
    </div>
  )
}
