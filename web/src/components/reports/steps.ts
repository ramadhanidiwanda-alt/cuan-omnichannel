import { addDays } from "@/lib/format"

/** Above this many days a column per day is too thin to read. */
const DAILY_LIMIT = 62

const monday = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7))

/** Groups days into columns: each day on its own, or one column per week from Monday. */
export function steps(dates: string[]) {
  const weekly = dates.length > DAILY_LIMIT
  const groups: Array<{ from: string; days: number[] }> = []
  dates.forEach((date, i) => {
    const last = groups.at(-1)
    if (weekly && last && monday(last.from) === monday(date)) last.days.push(i)
    else groups.push({ from: date, days: [i] })
  })
  return {
    weekly,
    x: groups.map((g) => g.from),
    /** A step without a single known day stays unknown. */
    sum: (values: Array<number | null>) => groups.map((g) => (g.days.every((i) => values[i] === null) ? null : g.days.reduce((sum, i) => sum + (values[i] ?? 0), 0))),
  }
}
