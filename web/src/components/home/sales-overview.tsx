import { ChartCard, LineChart, StatTile } from "@/components/charts"
import { changeRatio, isKnownDay, QualityNote, ReportState, TileGrid } from "@/components/reports/parts"
import type { HomeData } from "@/lib/api"
import { addDays, dayLabel, dayLabelLong, number, percent, rupiah, rupiahShort, shopKey, shortShopName, wibToday } from "@/lib/format"
import { ALL_SHOPS, type ReportScope } from "@/lib/report-scope"
import type { FinanceReport, OverviewReport } from "@/lib/reports"
import { useReport } from "@/lib/use-report"

const DAYS = 30
const UNKNOWN = "Belum diketahui"

/** Today and the last 30 days of one scope. Every figure here belongs to the shops of that scope only. */
export default function SalesOverview({ scope, home, half }: { scope: ReportScope; home: HomeData; /** Stands next to a second scope. */ half?: boolean }) {
  const today = wibToday()
  const shops = scope.query ? `&${scope.query}` : ""
  const report = useReport<OverviewReport>("overview", `from=${addDays(today, 1 - DAYS)}&to=${today}${shops}`)
  return <ReportState query={report} needsOrders={false}>{(data) => <Figures data={data} scope={scope} home={home} half={half} moneyQuery={`from=${today}&to=${today}${shops}`} />}</ReportState>
}

function Figures({ data, scope, home, half, moneyQuery }: { data: OverviewReport; scope: ReportScope; home: HomeData; half?: boolean; moneyQuery: string }) {
  const withMoney = scope.shops.filter((s) => s.caps.includes("finance"))
  const hasMoney = withMoney.length > 0
  const money = useReport<FinanceReport>("finance", hasMoney ? moneyQuery : null)
  const finance = money.data
  const mine = home.shops.filter((s) => scope.shops.some((x) => shopKey(x) === shopKey(s)))
  const ready = mine.reduce((sum, s) => sum + s.ready, 0)
  const late = mine.reduce((sum, s) => sum + s.due.late, 0)
  // Zero is only true after one good load of every shop.
  const readyKnown = mine.every((s) => s.ready > 0 || s.orders.lastOkAt !== null)
  const { days, previousDays, quality, sales } = data
  const known = days.map((d) => isKnownDay(d.date, quality))
  const [now, yesterday] = [days.at(-1), days.at(-2)]
  const at = (i: number) => known.at(i) === true
  const compared = sales.before !== null
  const change = changeRatio(sales.value, sales.before)
  const one = scope.shops.length === 1 ? scope.shops[0]! : null
  const report = `/laporan?toko=${encodeURIComponent(scope.key || ALL_SHOPS)}`
  // "Not settled yet" is a sum over orders whose money data was read; before the first read it would be 0 by mistake.
  const moneyRead = finance !== undefined && finance.sync.lastOkAt !== null
  const moneyMissing = finance?.sync.state === "failed" ? "Data uang gagal dimuat dari toko" : finance?.sync.state === "running" ? "Data uang sedang dimuat"
    : finance ? "Data uang belum pernah dimuat" : money.error ? "Laporan uang belum bisa dibaca" : "Sedang memuat…"
  return (
    <div className="space-y-5">
      <QualityNote quality={quality} from={data.period.from} />
      <TileGrid className={half ? "xl:grid-cols-2" : undefined}>
        <StatTile label="Omzet hari ini" value={now && at(-1) ? rupiah(now.sales) : UNKNOWN} note={yesterday && at(-2) ? `Kemarin seharian ${rupiah(yesterday.sales)}` : undefined} href={report} />
        <StatTile label="Pesanan hari ini" value={now && at(-1) ? number(now.orders) : UNKNOWN} note={yesterday && at(-2) ? `Kemarin seharian ${number(yesterday.orders)}` : undefined} href={report} />
        <StatTile label="Perlu dikirim" value={readyKnown || ready > 0 ? number(ready) : UNKNOWN} href={one ? `/pesanan?toko=${encodeURIComponent(shopKey(one))}` : undefined}
          note={<>
            {late ? <span className="block font-semibold text-bad">{number(late)} lewat batas kirim</span> : null}
            {!readyKnown ? (ready > 0 ? "Pesanan sebagian toko belum dimuat" : "Pesanan belum dimuat") : late ? null : "Tidak ada yang lewat batas"}
          </>} />
        <StatTile label="Uang belum cair" value={!hasMoney ? "Belum tersedia" : moneyRead ? rupiah(finance.cash.unsettled) : UNKNOWN}
          note={!hasMoney ? "Toko ini belum memberi data uang" : moneyRead ? (withMoney.length < scope.shops.length ? `Hanya dari ${withMoney.map((s) => shortShopName(s, scope.shops)).join(", ")}` : "Masih ditahan platform") : moneyMissing} href={hasMoney ? `/laporan/keuangan?toko=${encodeURIComponent(scope.key || ALL_SHOPS)}` : undefined} />
      </TileGrid>
      <ChartCard
        title={`Omzet ${DAYS} hari`}
        description={change === null ? "Belum ada pembanding dari 30 hari sebelumnya." : `${change >= 0 ? "Naik" : "Turun"} ${percent(Math.abs(change))} dari ${rupiah(sales.before ?? 0)}`}
        action={<strong className="text-xl font-semibold tracking-tight">{rupiah(sales.value)}</strong>}
        empty={quality.dataFrom === null ? "Riwayat pesanan belum dimuat, jadi omzetnya belum diketahui." : sales.value === 0 && !sales.before ? "Belum ada penjualan dalam 30 hari ini." : null}
        table={{ head: ["Tanggal", "Omzet", "Pesanan"], numeric: [1, 2], rows: days.map((d, i) => [dayLabelLong(d.date), known[i] ? rupiah(d.sales) : UNKNOWN, known[i] ? number(d.orders) : UNKNOWN]) }}
      >
        <LineChart
          label={`Omzet ${DAYS} hari ${scope.label}`} x={days.map((d) => d.date)} xLabel={dayLabel} format={rupiah} axis={rupiahShort} height={half ? 220 : 280}
          series={[
            { key: "now", label: `${DAYS} hari ini`, slot: 1, values: days.map((d, i) => (known[i] ? d.sales : null)) },
            ...(compared ? [{ key: "before", label: `${DAYS} hari sebelumnya`, slot: 1 as const, muted: true, values: days.map((_, i) => previousDays[i]?.sales ?? null) }] : []),
          ]}
        />
      </ChartCard>
    </div>
  )
}
