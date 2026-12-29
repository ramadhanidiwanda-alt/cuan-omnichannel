import { useState } from "react"

import { Legend, Tip } from "./frame"
import { seriesColor } from "./scale"
import type { RadarProps } from "./types"

const WIDTH = 280
const HEIGHT = 232
const RADIUS = 84
const CX = WIDTH / 2
const CY = HEIGHT / 2 + 4

export function Radar({ label, axes, series, format }: RadarProps) {
  const [pick, setPick] = useState<{ i: number; key: boolean } | null>(null)
  const n = axes.length
  const known = series.flatMap((s) => s.values.filter((v): v is number => v !== null))
  // No axis with round numbers here, so the largest value reaches the edge.
  const max = Math.max(0, ...known) || 1
  const at = (i: number, r: number) => [CX + r * Math.sin((i / n) * 2 * Math.PI), CY - r * Math.cos((i / n) * 2 * Math.PI)] as const
  const ring = (r: (i: number) => number) => axes.map((_, i) => at(i, r(i)).map((v) => v.toFixed(1)).join(",")).join(" ")
  const active = pick?.i ?? null
  const value = (v: number | null | undefined) => (v === null || v === undefined ? "Belum diketahui" : format(v))
  const rows = active === null ? [] : series.map((s) => ({ key: s.key, label: series.length > 1 ? s.label : "", value: value(s.values[active]), color: seriesColor(s) }))

  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const angle = Math.atan2(event.clientX - box.left - CX, CY - (event.clientY - box.top))
    setPick({ i: (Math.round((angle / (2 * Math.PI)) * n) + n) % n, key: false })
  }
  const keys = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") return setPick(null)
    const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
    if (!by) return
    event.preventDefault()
    setPick({ i: ((active ?? (by > 0 ? -1 : 0)) + by + n) % n, key: true })
  }
  return (
    <div className="flex flex-col items-center">
      <div
        role="group" aria-roledescription="grafik" aria-label={`${label}. Tombol panah kiri dan kanan membaca angkanya.`} tabIndex={0}
        className="relative h-[232px] w-[280px] max-w-full touch-pan-y rounded-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
        onPointerDown={move} onPointerMove={move} onPointerCancel={() => setPick(null)}
        onPointerLeave={(e) => { if (e.pointerType === "mouse") setPick(null) }} onBlur={() => setPick(null)} onKeyDown={keys}
      >
        <svg aria-hidden width={WIDTH} height={HEIGHT} className="block overflow-visible">
          {[1 / 3, 2 / 3, 1].map((r) => <polygon key={r} points={ring(() => r * RADIUS)} fill="none" stroke="var(--border)" />)}
          {axes.map((name, i) => {
            const [x, y] = at(i, RADIUS)
            const [tx, ty] = at(i, RADIUS + 17)
            return (
              <g key={name}>
                <line x1={CX} y1={CY} x2={x} y2={y} stroke={active === i ? "var(--input)" : "var(--border)"} />
                <text x={tx} y={ty} dy="0.32em" textAnchor="middle" fill={active === i ? "var(--foreground)" : "var(--muted-foreground)"} className="text-[13px]">{name}</text>
              </g>
            )
          })}
          {[...series].sort((a, b) => Number(b.muted ?? false) - Number(a.muted ?? false)).map((s) => (
            <polygon key={s.key} points={ring((i) => ((s.values[i] ?? 0) / max) * RADIUS)} fill={s.muted ? "none" : seriesColor(s)} fillOpacity={0.14}
              stroke={seriesColor(s)} strokeWidth={s.muted ? 1.5 : 2} strokeDasharray={s.muted ? "4 4" : undefined} strokeLinejoin="round" />
          ))}
          {active === null ? null : series.map((s) => {
            const [x, y] = at(active, ((s.values[active] ?? 0) / max) * RADIUS)
            return <circle key={s.key} cx={x} cy={y} r={4} fill={seriesColor(s)} stroke="var(--card)" strokeWidth={2} />
          })}
        </svg>
        {active === null ? null : <Tip x={at(active, RADIUS)[0]} top={Math.max(0, Math.min(HEIGHT - 70, at(active, RADIUS)[1] - 20))} width={WIDTH} title={axes[active]!} rows={rows} />}
        <span className="sr-only" aria-live="polite">{pick?.key && active !== null ? `${axes[active]}: ${rows.map((r) => `${r.label} ${r.value}`.trim()).join(", ")}` : ""}</span>
      </div>
      <Legend series={series} line />
    </div>
  )
}
