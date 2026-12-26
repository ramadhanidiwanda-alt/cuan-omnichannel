import type { Series, Slot } from "./types"

export const slotColor = (slot: Slot) => `var(--chart-${slot})`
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
