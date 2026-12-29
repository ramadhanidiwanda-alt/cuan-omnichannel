import { slotColor } from "./scale"
import { Sparkline } from "./sparkline"
import type { BarListProps } from "./types"

/** Name and value stand above their bar, so a long name keeps its room on a phone. Every value is written out. */
export function BarList({ label, rows, format }: BarListProps) {
  const low = Math.min(0, ...rows.map((r) => r.value))
  const high = Math.max(0, ...rows.map((r) => r.value))
  const range = high - low || 1
  return (
    <ul aria-label={label} className="space-y-3">
      {rows.map((r) => (
        <li key={r.key} className="group">
          <div className="flex items-center gap-3 text-sm">
            <span className="line-clamp-2 min-w-0 flex-1 break-words" title={r.title ?? (typeof r.name === "string" ? r.name : undefined)}>{r.name}</span>
            {r.trend && r.trend.length > 1 ? <span className="shrink-0 max-sm:hidden"><Sparkline label={`Naik turun ${typeof r.name === "string" ? r.name : label}`} values={r.trend} /></span> : null}
            <span className="shrink-0 text-right font-semibold tabular-nums sm:min-w-24">{r.text ?? format(r.value)}</span>
          </div>
          <div aria-hidden className="relative mt-1 h-2">
            <span
              style={{ left: `${((Math.min(0, r.value) - low) / range) * 100}%`, width: `${(Math.abs(r.value) / range) * 100}%`, background: slotColor(r.slot ?? 1) }}
              className={`absolute inset-y-0 group-hover:brightness-90 ${r.value < 0 ? "rounded-l-[4px]" : "rounded-r-[4px]"} ${r.value ? "min-w-0.5" : ""}`}
            />
            <span style={{ left: `${(-low / range) * 100}%` }} className="absolute -inset-y-0.5 w-px bg-input" />
          </div>
          {r.note ? <p className="mt-1 text-[13px] text-muted-foreground">{r.note}</p> : null}
        </li>
      ))}
    </ul>
  )
}
