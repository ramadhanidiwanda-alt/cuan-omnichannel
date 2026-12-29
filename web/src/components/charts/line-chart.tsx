import { XYFrame } from "./frame"
import { seriesColor } from "./scale"
import type { LineChartProps, Series } from "./types"

const numbers = (series: Series[]) => series.flatMap((s) => s.values.filter((v): v is number => v !== null))

/** Runs of known values. A gap stays a gap: joining it would draw a value nobody knows. */
function runs(values: Array<number | null>): Array<Array<[number, number]>> {
  const out: Array<Array<[number, number]>> = []
  values.forEach((v, i) => {
    if (v === null) return
    if (i > 0 && values[i - 1] !== null && out.length) out[out.length - 1]!.push([i, v])
    else out.push([[i, v]])
  })
  return out
}

export function LineChart(props: LineChartProps) {
  const { series } = props
  const main = series.filter((s) => !s.muted)
  // Grey comparison lines go underneath.
  const order = [...series.filter((s) => s.muted), ...main]
  return (
    <XYFrame {...props} extent={numbers(series)}>
      {({ cx, y, active }) => order.map((s) => {
        const color = seriesColor(s)
        const parts = runs(s.values)
        const last = parts.at(-1)?.at(-1)
        return (
          <g key={s.key}>
            {parts.map((run) => {
              const line = run.map(([i, v], at) => `${at ? "L" : "M"}${cx(i).toFixed(1)} ${y(v).toFixed(1)}`).join("")
              const [first] = run[0]!
              const [end] = run.at(-1)!
              if (run.length === 1) return <circle key={first} cx={cx(first)} cy={y(run[0]![1])} r={4} fill={color} stroke="var(--card)" strokeWidth={2} />
              return (
                <g key={first}>
                  {main.length === 1 && !s.muted ? <path d={`${line}L${cx(end).toFixed(1)} ${y(0)}L${cx(first).toFixed(1)} ${y(0)}Z`} fill={color} fillOpacity={0.1} /> : null}
                  <path d={line} fill="none" stroke={color} strokeWidth={s.muted ? 1.5 : 2} strokeDasharray={s.muted ? "4 4" : undefined} strokeLinejoin="round" strokeLinecap="round" />
                </g>
              )
            })}
            {last && !s.muted ? <circle cx={cx(last[0])} cy={y(last[1])} r={4} fill={color} stroke="var(--card)" strokeWidth={2} /> : null}
            {active !== null && typeof s.values[active] === "number" ? <circle cx={cx(active)} cy={y(s.values[active])} r={5} fill={color} stroke="var(--card)" strokeWidth={2} /> : null}
          </g>
        )
      })}
    </XYFrame>
  )
}
