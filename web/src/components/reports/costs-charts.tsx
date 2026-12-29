import { ChartCard, ColumnChart, Donut, type Slot } from "@/components/charts"
import { EXPENSE } from "@/components/reports/costs-expense"
import { ReportGrid } from "@/components/reports/parts"
import { addDays, rupiah, rupiahShort } from "@/lib/format"
import type { CostsData, ExpenseCategory } from "@/lib/reports"

const DAYS = 30
const MONTHS = 6
/** The page gets at most this many written costs. */
const MOST = 200
/** A category keeps its colour in every chart. */
export const EXPENSE_SLOT: Record<ExpenseCategory, Slot> = { ads: 1, packaging: 2, salary: 3, rent: 4, shipping: 5, other: "rest" }
const CATEGORIES = Object.keys(EXPENSE_SLOT) as ExpenseCategory[]
const month = new Intl.DateTimeFormat("id-ID", { month: "short", year: "2-digit", timeZone: "UTC" })
const monthName = (key: string) => month.format(new Date(`${key}-01T00:00:00Z`))

/** Where the written costs go. Adds up only what the seller wrote down, for all shops. */
export function CostCharts({ data }: { data: CostsData }) {
  if (data.expenses.length === 0) return null
  // With the list cut off, days before its oldest cost are not complete.
  const complete = data.expenses.length < MOST ? "" : data.expenses.at(-1)!.date
  const from = addDays(data.today, 1 - DAYS)
  const sum = (keep: (date: string) => boolean, category: ExpenseCategory) => data.expenses.reduce((total, e) => (e.category === category && keep(e.date) ? total + e.amount : total), 0)
  const inPeriod = (date: string) => date >= from && date <= data.today
  const parts = CATEGORIES.map((c) => ({ key: c, name: EXPENSE[c], slot: EXPENSE_SLOT[c], value: sum(inPeriod, c) })).filter((p) => p.value > 0).sort((a, b) => b.value - a.value)
  const total = parts.reduce((all, p) => all + p.value, 0)
  const first = data.expenses.at(-1)!.date.slice(0, 7)
  const months: string[] = []
  for (let key = data.today.slice(0, 7); months.length < MONTHS && key >= first; key = addDays(`${key}-01`, -1).slice(0, 7)) if (`${key}-01` > complete) months.unshift(key)
  const used = CATEGORIES.filter((c) => months.some((m) => sum((d) => d.startsWith(m), c) > 0))
  const series = used.map((c) => ({ key: c, label: EXPENSE[c], slot: EXPENSE_SLOT[c], values: months.map((m) => sum((d) => d.startsWith(m), c)) }))
  return (
    <ReportGrid>
      <ChartCard title={`Biaya lain ${DAYS} hari terakhir`} description="Dari catatan Anda, untuk semua toko." empty={from <= complete ? "Catatannya terlalu banyak untuk digambar di sini. Angka lengkapnya ada di laporan Keuangan." : parts.length ? null : `Belum ada biaya yang dicatat dalam ${DAYS} hari ini.`}
        table={{ head: ["Kategori", "Jumlah"], numeric: [1], rows: parts.map((p) => [p.name, rupiah(p.value)]) }}>
        <Donut label="Biaya lain menurut kategori" parts={parts} format={rupiah} center={{ value: rupiahShort(total), note: "total biaya" }} />
      </ChartCard>
      <ChartCard title="Biaya lain per bulan" description="Bulan ini belum selesai." empty={months.length > 1 ? null : complete ? "Catatannya terlalu banyak untuk digambar per bulan di sini. Angka lengkapnya ada di laporan Keuangan." : "Muncul setelah ada catatan lebih dari satu bulan."}
        table={{ head: ["Bulan", ...used.map((c) => EXPENSE[c])], numeric: used.map((_, i) => i + 1), rows: months.map((m, i) => [monthName(m), ...series.map((s) => rupiah(s.values[i]!))]) }}>
        <ColumnChart label="Biaya lain per bulan" x={months} xLabel={monthName} series={series} format={rupiah} axis={rupiahShort} />
      </ChartCard>
    </ReportGrid>
  )
}
