import type { SparklineProps } from "./types"

const WIDTH = 96
const HEIGHT = 28

export function Sparkline({ label, values }: SparklineProps) {
  const max = Math.max(1, ...values.map((v) => v ?? 0))
  const x = (i: number) => (values.length > 1 ? 2 + (i / (values.length - 1)) * (WIDTH - 4) : WIDTH / 2)
  const y = (v: number) => HEIGHT - 3 - (v / max) * (HEIGHT - 6)
  // An unknown value breaks the line instead of dropping it to zero.
  const line = values.map((v, i) => (v === null ? "" : `${i > 0 && values[i - 1] !== null ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`)).join("")
  return (
    <svg role="img" aria-label={label} width={WIDTH} height={HEIGHT} className="inline-block">
      <line x1={2} x2={WIDTH - 2} y1={HEIGHT - 3} y2={HEIGHT - 3} stroke="var(--border)" />
      {/* A known day between unknown ones has no line to belong to. */}
      {values.map((v, i) => (v !== null && (values[i - 1] ?? null) === null && (values[i + 1] ?? null) === null ? <circle key={i} cx={x(i)} cy={y(v)} r={1.5} fill="var(--chart-1)" /> : null))}
      <path d={line} fill="none" stroke="var(--chart-1)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}
