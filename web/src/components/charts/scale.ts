import type { Series, Slot } from "./types"

export const slotColor = (slot: Slot) => (slot === "bad" ? "var(--bad)" : `var(--chart-${slot})`)
/** Fixed colours by position, for things without an own colour. */
const BY_RANK = [1, 2, 3, 4, 5, 6] as const
/** The largest parts, each with its own colour, and the rest together in grey. Give the same rows to every chart of a page, so a thing has one colour there. */
export function foldParts<T extends { key: string; name: string; value: number }>(rows: T[], restName = "Lainnya", most = 6): Array<{ key: string; name: string; value: number; slot: Slot }> {
  const sorted = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value)
  // One left over needs no "rest": the seventh colour is free.
  const top = sorted.length === most + 1 ? sorted : sorted.slice(0, most)
  const rest = sorted.slice(top.length)
  return [
    ...top.map((r, i) => ({ key: r.key, name: r.name, value: r.value, slot: BY_RANK[i] ?? (7 as const) })),
    ...(rest.length ? [{ key: "\0rest", name: `${restName} (${rest.length})`, value: rest.reduce((sum, r) => sum + r.value, 0), slot: "rest" as const }] : []),
  ]
}
export const MUTED = "color-mix(in oklab, var(--muted-foreground) 55%, var(--card))"
export const seriesColor = (s: Pick<Series, "slot" | "muted">) => (s.muted ? MUTED : slotColor(s.slot))

/** Round axis steps (1, 2 or 5 times a power of ten) that hold every value and zero. Whole numbers never get half steps. */
export function scaleFor(values: number[], count = 4): { min: number; max: number; ticks: number[] } {
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  if (low === high) return { min: 0, max: 1, ticks: [0] }
  const rough = (high - low) / count
  const power = 10 ** Math.floor(Math.log10(rough))
  let step = ([1, 2, 5, 10].find((m) => m * power >= rough * 0.999) ?? 10) * power
  if (values.every(Number.isInteger)) step = Math.max(1, step)
  const first = Math.floor(low / step + 1e-9)
  const last = Math.ceil(high / step - 1e-9)
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)))
  return { min: ticks[0]!, max: ticks[ticks.length - 1]!, ticks }
}

/** About the width of a text at the 11px axis size. */
export const textWidth = (text: string) => text.length * 6.3
