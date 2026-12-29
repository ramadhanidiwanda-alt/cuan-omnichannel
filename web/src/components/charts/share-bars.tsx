import { percent } from "@/lib/format"
import { slotColor } from "./scale"
import type { ShareBarsProps } from "./types"

/** Values stand under their bar, so nothing has to fit inside a thin part. */
export function ShareBars({ label, parts, rows, format }: ShareBarsProps) {
  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-soft-foreground">
        {parts.map((p) => <li key={p.key} className="flex items-center gap-1.5"><span aria-hidden style={{ background: slotColor(p.slot) }} className="size-2.5 rounded-[3px]" />{p.name}</li>)}
      </ul>
      <ul aria-label={label} className="space-y-3.5">
        {rows.map((r) => {
          const total = r.values.reduce((sum, v) => sum + Math.max(0, v), 0)
          return (
            <li key={r.key}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="line-clamp-2 min-w-0 break-words">{r.name}</span><span className={r.bad ? "shrink-0 font-semibold text-bad" : "shrink-0 font-semibold"}>{r.note}</span>
              </div>
              <div aria-hidden className="mt-1.5 flex h-3.5 gap-0.5 overflow-hidden rounded-[4px]">
                {parts.map((p, i) => (r.values[i]! > 0 ? <span key={p.key} title={`${p.name} ${format(r.values[i]!)}`} style={{ width: `${(r.values[i]! / total) * 100}%`, background: r.bad ? slotColor("bad") : slotColor(p.slot) }} /> : null))}
              </div>
              <p className="mt-1 text-[13px] text-muted-foreground">{parts.map((p, i) => `${p.name} ${format(r.values[i]!)}${r.bad ? "" : ` (${percent(total ? r.values[i]! / total : 0)})`}`).join(" · ")}</p>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
