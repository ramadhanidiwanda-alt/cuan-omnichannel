import { cn } from "@/lib/utils"
import { slotColor } from "./scale"
import type { WaterfallProps } from "./types"

/**
 * Lies on its side: the step names are words, and words do not fit under narrow columns on a phone.
 * Every value is written out, so there is no value axis (`axis` is accepted and not needed).
 */
export function Waterfall({ label, steps, format }: WaterfallProps) {
  let level = 0
  const bars = steps.map((s) => {
    const from = s.kind === "total" ? 0 : level
    level = s.kind === "total" ? s.value : level + s.value
    return { ...s, from, to: level }
  })
  const low = Math.min(0, ...bars.map((b) => b.to))
  const high = Math.max(0, ...bars.map((b) => b.to))
  const range = high - low || 1
  const at = (v: number) => `${((v - low) / range) * 100}%`
  return (
    <div className="@container">
      <ul aria-label={label} className="space-y-2.5">
        {bars.map((b, i) => (
          <li key={b.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-[13px] @md:grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)_7.5rem]">
            <span className={cn("break-words", b.kind === "total" && "font-semibold")}>{b.name}</span>
            <span className={cn("text-right tabular-nums @md:order-last", b.kind === "total" && "font-semibold")}>{b.kind === "change" && b.value > 0 ? "+" : ""}{format(b.value)}</span>
            <span aria-hidden className="relative col-span-2 h-3 @md:col-span-1 @md:h-5">
              <span style={{ left: at(0) }} className="absolute -inset-y-1 w-px bg-input" />
              <span
                style={{ left: at(Math.min(b.from, b.to)), width: `${(Math.abs(b.to - b.from) / range) * 100}%`, background: slotColor(b.kind === "total" ? 1 : b.value < 0 ? "rest" : 3) }}
                className={cn("absolute inset-y-0", b.value !== 0 && "min-w-0.5", b.to < b.from ? "rounded-l-[4px]" : "rounded-r-[4px]")}
              />
              {i < bars.length - 1 ? <span style={{ left: at(b.to) }} className="absolute top-full hidden h-2.5 w-px bg-input @md:block" /> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
