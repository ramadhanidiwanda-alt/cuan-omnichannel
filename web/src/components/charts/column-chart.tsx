import { XYFrame } from "./frame"
import { seriesColor } from "./scale"
import type { ColumnChartProps } from "./types"

/** A column from `base` to `end`, rounded only at the data end. */
function column(x: number, base: number, end: number, width: number, round: boolean): string {
  const r = round ? Math.min(4, width / 2, Math.abs(end - base)) : 0
  const s = end < base ? r : -r
  return `M${x} ${base}V${end + s}Q${x} ${end} ${x + r} ${end}H${x + width - r}Q${x + width} ${end} ${x + width} ${end + s}V${base}Z`
}

export function ColumnChart(props: ColumnChartProps) {
  const { series, x } = props
  const bars = series.filter((s) => !s.muted)
  const lines = series.filter((s) => s.muted)
  // Above and below zero stack apart, so a negative part never hides inside a positive one.
  const stacks = x.map((_, i) => {
    let up = 0
    let down = 0
    const parts = bars.flatMap((s) => {
      const v = s.values[i]
      if (v === null || v === undefined || v === 0) return []
      const from = v > 0 ? up : down
      if (v > 0) up += v
      else down += v
      return [{ s, from, to: from + v }]
    })
    return { up, down, parts, known: bars.some((s) => typeof s.values[i] === "number") }
  })
  if (props.grouped) {
    const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null))
    return (
      <XYFrame {...props} columns extent={all}>
        {({ cx, y, band }) => {
          const room = Math.min(band * 0.76, bars.length * 18)
          const width = Math.max(1, room / bars.length - 1)
          return x.map((_, i) => (
            <g key={i}>
              {bars.map((s, at) => {
                const v = s.values[i]
                return typeof v === "number" && v !== 0 ? <path key={s.key} d={column(cx(i) - room / 2 + at * (room / bars.length), y(0), y(v), width, true)} fill={seriesColor(s)} /> : null
              })}
            </g>
          ))
        }}
      </XYFrame>
    )
  }
  const extent = [...stacks.flatMap((s) => [s.up, s.down]), ...lines.flatMap((s) => s.values.filter((v): v is number => v !== null))]
  return (
    <XYFrame {...props} columns extent={extent} total={bars.length > 1 ? (i) => (stacks[i]!.known ? stacks[i]!.up + stacks[i]!.down : null) : undefined}>
      {({ cx, y, band }) => {
        const width = band < 4 ? band * 0.8 : Math.min(24, band * 0.7, band - 2)
        return stacks.map((stack, i) => (
          <g key={i}>
            {stack.parts.map(({ s, from, to }) => {
              const outer = to === stack.up || to === stack.down
              const up = to > from
              // 2px of air between stacked parts, unless the part is too thin to give it away.
              const gap = !outer && Math.abs(y(to) - y(from)) > 4 ? 2 : 0
              const end = y(to) + (up ? gap : -gap)
              const seen = Math.abs(end - y(from)) < 1 ? y(from) + (up ? -1 : 1) : end
              return <path key={s.key} d={column(cx(i) - width / 2, y(from), seen, width, outer)} fill={seriesColor(s)} />
            })}
            {lines.map((s) => {
              const v = s.values[i]
              return typeof v === "number" ? <line key={s.key} x1={cx(i) - band * 0.42} x2={cx(i) + band * 0.42} y1={y(v)} y2={y(v)} stroke={seriesColor(s)} strokeWidth={2} /> : null
            })}
          </g>
        ))
      }}
    </XYFrame>
  )
}
