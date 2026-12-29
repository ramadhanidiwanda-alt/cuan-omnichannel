import { useState } from "react"

import { percent } from "@/lib/format"
import { cn } from "@/lib/utils"
import { slotColor } from "./scale"
import type { DonutProps } from "./types"

const SIZE = 168
const RADIUS = 70
const THICK = 22
const point = (angle: number) => `${(SIZE / 2 + RADIUS * Math.sin(angle)).toFixed(2)} ${(SIZE / 2 - RADIUS * Math.cos(angle)).toFixed(2)}`

/** The legend writes every value and share, so the ring never has to be measured by eye. */
export function Donut({ label, parts, format, center }: DonutProps) {
  const [on, setOn] = useState<string | null>(null)
  const total = parts.reduce((sum, p) => sum + Math.max(0, p.value), 0)
  const gap = parts.filter((p) => p.value > 0).length > 1 ? 2 / RADIUS : 0
  let turn = 0
  const arcs = parts.flatMap((p) => {
    if (p.value <= 0) return []
    const from = turn
    turn += (p.value / total) * 2 * Math.PI
    return [{ ...p, from: from + gap / 2, to: Math.max(from + gap / 2 + 0.01, turn - gap / 2) }]
  })
  const share = (value: number) => (total ? percent(Math.max(0, value) / total) : "0%")
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-4">
      <div className="relative shrink-0">
        <svg role="img" aria-label={`${label}: ${parts.map((p) => `${p.name} ${format(p.value)}, ${share(p.value)}`).join("; ")}`} width={SIZE} height={SIZE} className="block">
          {arcs.length <= 1 ? <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" strokeWidth={THICK} stroke={arcs[0] ? slotColor(arcs[0].slot) : "var(--secondary)"} /> : arcs.map((a) => (
            <path
              key={a.key} d={`M${point(a.from)}A${RADIUS} ${RADIUS} 0 ${a.to - a.from > Math.PI ? 1 : 0} 1 ${point(a.to)}`}
              fill="none" stroke={slotColor(a.slot)} strokeWidth={THICK} className={cn("transition-opacity", on !== null && on !== a.key && "opacity-30")}
              onPointerEnter={() => setOn(a.key)} onPointerLeave={() => setOn(null)}
            />
          ))}
        </svg>
        {center ? (
          <div className="pointer-events-none absolute inset-0 m-auto flex size-28 flex-col items-center justify-center text-center">
            <span className="max-w-full text-base leading-5 font-semibold break-words">{center.value}</span>
            <span className="text-xs text-muted-foreground">{center.note}</span>
          </div>
        ) : null}
      </div>
      <ul className="min-w-0 flex-1 basis-52 text-sm">
        {parts.map((p) => (
          <li key={p.key} className={cn("flex items-center gap-2 rounded-md px-1.5 py-1.5", on === p.key && "bg-secondary")} onPointerEnter={() => setOn(p.key)} onPointerLeave={() => setOn(null)}>
            <span aria-hidden style={{ background: slotColor(p.slot) }} className="size-2.5 shrink-0 rounded-[3px]" />
            <span className="line-clamp-2 min-w-0 flex-1 break-words" title={p.name}>{p.name}</span>
            <span className="shrink-0 font-semibold tabular-nums">{format(p.value)}</span>
            <span className="w-12 shrink-0 text-right text-[13px] text-muted-foreground tabular-nums">{share(p.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
