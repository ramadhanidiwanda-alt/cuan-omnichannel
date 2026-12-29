import { useState, type ReactNode } from "react"
import { CheckCircle2Icon, ChevronRightIcon } from "lucide-react"
import { Link } from "react-router"

import { ChartCard, Donut, LineChart, Radar, Radial, StatTile, type Series } from "@/components/charts"
import { WhereMoneyGoes } from "@/components/reports/finance"
import { Part } from "@/components/reports/part"
import { productShares } from "@/components/reports/products"
import { shopParts, useKnownShops, type KnownShops } from "@/components/reports/shops"
import { changeRatio, isKnownDay, QualityNote, ReportState, SalesNote, TileGrid, useTabLink } from "@/components/reports/parts"
import { ToneBadge, type Tone } from "@/components/shared/badges"
import { Segments } from "@/components/shared/controls"
import { dayLabel, dayLabelLong, number, percent, rupiah, rupiahShort, shopKey } from "@/lib/format"
import { useApi, useHome } from "@/lib/queries"
import { COST_SHARE, type CostsData, type FinanceReport, type OperationsReport, type OverviewReport, type SalesReport } from "@/lib/reports"
import { useReport } from "@/lib/use-report"
import { cn } from "@/lib/utils"

type Kind = OverviewReport["attention"][number]["kind"]

interface Row { key: string; to: string | null; tone: Tone; count: number; title: string; note: string }

function Attention({ items, shops, all }: { items: OverviewReport["attention"]; shops: OverviewReport["shops"]; all: KnownShops }) {
  const tab = useTabLink()
  const home = useHome().data
  const text: Record<Exclude<Kind, "late">, { to: string; tone: Tone; title: string; note: string }> = {
    stockout: { to: tab("stok"), tone: "warn", title: "Stok habis atau segera habis", note: "Lihat sisa harinya" },
    loss: { to: tab("keuangan"), tone: "bad", title: "Barang dijual di bawah modal", note: "Harga jual lebih kecil dari harga modal" },
    no_cost: { to: tab("biaya"), tone: "warn", title: "Barang terjual tanpa harga modal", note: "Laba belum bisa dihitung penuh" },
    cancel: { to: tab("operasional"), tone: "neutral", title: "Pesanan batal bertambah", note: "Jumlah batal di periode ini, porsinya naik jelas dari sebelumnya" },
    return: { to: tab("operasional"), tone: "warn", title: "Retur belum selesai", note: "Lihat alasan dan nilainya" },
  }
  // Orders are always listed for one shop, so late ones get a row, and a link, per shop.
  const late = (count: number): Row[] => {
    const row = { tone: "bad" as const, note: "Sudah lewat tenggat dari toko" }
    const link = (key: string) => `/pesanan?toko=${encodeURIComponent(key)}&due=late`
    if (shops.length === 1) return [{ ...row, key: "late", to: link(shopKey(shops[0]!)), count, title: "Pesanan terlambat dikirim" }]
    const own = shops.flatMap((s) => {
      const n = home?.shops.find((h) => shopKey(h) === shopKey(s))?.due.late ?? 0
      return n ? [{ ...row, key: `late-${shopKey(s)}`, to: link(shopKey(s)), count: n, title: `Pesanan ${all.label(s)} terlambat dikirim` }] : []
    })
    return own.length ? own : [{ ...row, key: "late", to: null, count, title: "Pesanan terlambat dikirim" }]
  }
  const shown = items.filter((i) => i.count > 0).flatMap(({ kind, count }): Row[] => (kind === "late" ? late(count) : [{ key: kind, count, ...text[kind] }]))
  return (
    <ChartCard title="Perlu perhatian">
      {shown.length ? (
        <ul className="divide-y border-y">
          {shown.map((t) => {
            const inside = <>
              <ToneBadge tone={t.tone} className="min-w-8 justify-center tabular-nums">{number(t.count)}</ToneBadge>
              <span className="min-w-0 flex-1 text-[13.5px]"><span className="block font-medium">{t.title}</span><span className="block text-xs text-muted-foreground">{t.note}</span></span>
              {t.to ? <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : null}
            </>
            const look = "flex min-h-12.5 items-center gap-3 py-1.5"
            return <li key={t.key}>{t.to ? <Link to={t.to} className={cn(look, "outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring")}>{inside}</Link> : <div className={look}>{inside}</div>}</li>
          })}
        </ul>
      ) : <p className="flex items-center gap-2 text-[13px]"><CheckCircle2Icon aria-hidden className="size-4 text-ok" /> Tidak ada yang mendesak saat ini.</p>}
    </ChartCard>
  )
}

const WEEKDAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"]
const weekdayOf = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7

/** Average orders per weekday over the known days; null for a weekday without one. */
function perWeekday(days: OverviewReport["days"], known: (date: string) => boolean): Array<number | null> {
  return WEEKDAYS.map((_, w) => {
    const own = days.filter((d) => weekdayOf(d.date) === w && known(d.date))
    return own.length ? own.reduce((sum, d) => sum + d.orders, 0) / own.length : null
  })
}

/** Running total from the first known day. It stops at a gap after that, because a gap makes every later sum too low. */
function runningTotal(values: Array<number | null>): Array<number | null> {
  const first = values.findIndex((v) => v !== null)
  let sum: number | null = 0
  return values.map((v, i) => (i < first ? null : (sum = v === null || sum === null ? null : sum + v)))
}

const oneDecimal = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 })
const signed = (value: number) => `${value > 0 ? "+" : ""}${rupiah(value)}`

function Effect({ name, note, value }: { name: string; note?: string; value: number }) {
  return (
    <li className="flex items-start justify-between gap-3 py-2.5 text-sm">
      <span className="min-w-0"><span className="line-clamp-2 break-words">{name}</span>{note ? <span className="block text-[13px] text-muted-foreground">{note}</span> : null}</span>
      <span className={cn("shrink-0 font-semibold tabular-nums", value < 0 ? "text-bad" : value > 0 ? "text-ok" : "text-muted-foreground")}>{signed(value)}</span>
    </li>
  )
}

/** Splits the change of the sales into more orders and larger orders, and names the products behind it. Both parts add up to the change. */
function Why({ data, sales }: { data: OverviewReport; sales: SalesReport | undefined }) {
  const { sales: money, orders } = data
  const title = "Kenapa omzet berubah"
  if (money.before === null || orders.before === null || orders.before === 0 || orders.value === 0) {
    return <ChartCard title={title} empty="Belum ada periode sebelumnya yang datanya lengkap untuk dibandingkan."><span /></ChartCard>
  }
  const change = money.value - money.before
  const [now, before] = [money.value / orders.value, money.before / orders.before]
  const products = (sales?.products ?? []).filter((p) => p.salesBefore !== null && p.sales !== p.salesBefore)
    .map((p, i) => ({ key: `${p.skuId ?? p.sku ?? p.name}|${i}`, name: p.name, value: p.sales - p.salesBefore! })).sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 4)
  return (
    <ChartCard title={change === 0 ? "Omzet sama dengan sebelumnya" : `Kenapa omzet ${change > 0 ? "naik" : "turun"} ${rupiah(Math.abs(change))}`}>
      <ul className="divide-y border-y">
        <Effect name="Jumlah pesanan" note={`${number(orders.before)} menjadi ${number(orders.value)} pesanan`} value={(orders.value - orders.before) * before} />
        <Effect name="Nilai per pesanan" note={`${rupiah(before)} menjadi ${rupiah(now)}`} value={(now - before) * orders.value} />
      </ul>
      {products.length ? <>
        <h3 className="mt-4 text-sm font-semibold">Barang yang paling berpengaruh</h3>
        <p className="text-[13px] text-muted-foreground">Dari barang yang terjual di periode ini.</p>
        <ul className="mt-1 divide-y">{products.map((p) => <Effect key={p.key} name={p.name} value={p.value} />)}</ul>
      </> : null}
    </ChartCard>
  )
}

function ProductShare({ data }: { data: SalesReport }) {
  const { parts } = productShares(data)
  const total = data.days.reduce((sum, d) => sum + d.sales, 0)
  return (
    <ChartCard title="Porsi omzet per barang" empty={parts.length ? null : "Belum ada penjualan di periode ini."}
      table={{ head: ["Barang", "Omzet", "Bagian"], numeric: [1, 2], rows: parts.map((p) => [p.name, rupiah(p.value), percent(total ? p.value / total : 0)]) }}>
      <Donut label="Omzet per barang" parts={parts} format={rupiah} center={{ value: rupiahShort(total), note: "total omzet" }} />
    </ChartCard>
  )
}

function OnTime({ data }: { data: OperationsReport }) {
  const { onTime, late, unknown } = data.onTime
  const measured = onTime + late
  return (
    <ChartCard title="Kirim tepat waktu" description={measured ? `${number(measured)} pesanan yang waktu kirimnya terukur` : undefined}
      empty={measured ? null : "Belum ada pesanan yang waktu kirimnya terukur di periode ini."}>
      <Radial label="Kirim tepat waktu" value={measured ? onTime / measured : null} note="tepat waktu" />
      <dl className="mt-4 divide-y border-t text-sm">
        {([["Terlambat", `${number(late)} pesanan`], ...(unknown ? [["Belum diketahui", `${number(unknown)} pesanan`]] : []), ["Retur", data.returns.available ? `${number(data.returns.count)} retur` : "Belum tersedia"]] as Array<[string, string]>).map(([name, value]) => (
          <div key={name} className="flex justify-between gap-3 py-2"><dt className="text-muted-foreground">{name}</dt><dd className="font-semibold">{value}</dd></div>
        ))}
      </dl>
    </ChartCard>
  )
}

function Overview({ data, query, half }: { data: OverviewReport; query: string; half?: boolean }) {
  const tab = useTabLink()
  const all = useKnownShops(data.shops)
  const [running, setRunning] = useState(false)
  const salesReport = useReport<SalesReport>("sales", query)
  const finance = useReport<FinanceReport>("finance", query)
  const operations = useReport<OperationsReport>("operations", query)
  const costs = useApi<CostsData>("/api/costs").data
  const { sales, orders, average, profit, quality } = data
  const compared = sales.before !== null
  const course = running ? runningTotal : (values: Array<number | null>) => values
  const series: Series[] = [
    { key: "now", label: "Periode ini", slot: 1, values: course(data.days.map((d) => (isKnownDay(d.date, quality) ? d.sales : null))) },
    ...(compared ? [{ key: "before", label: "Periode sebelumnya", slot: 1 as const, muted: true, values: course(data.days.map((_, i) => data.previousDays[i]?.sales ?? null)) }] : []),
  ]
  // The table shows what the chart draws, also for the running total.
  const [now, old] = [series[0]!.values, series[1]?.values]
  const orderCourse = course(data.days.map((d) => (isKnownDay(d.date, quality) ? d.orders : null)))
  const cell = (value: number | null | undefined, format: (n: number) => string) => (value === null || value === undefined ? "Belum diketahui" : format(value))
  const sinceKnown = running && quality.dataFrom !== null && quality.dataFrom > data.period.from ? `Dijumlahkan sejak ${dayLabelLong(quality.dataFrom)}, hari pertama yang datanya lengkap. ` : ""
  const weekdays = perWeekday(data.days, (date) => isKnownDay(date, quality))
  const parts = shopParts(data.shops, all)
  const cost = <Link to={tab("biaya")}>Isi di Biaya</Link>
  const partCost = profit.value !== null && profit.costShare !== null && profit.costShare < COST_SHARE
  const leftOut = profit.expensesLeftOut ? <> Belum dikurangi biaya seluruh usaha {rupiah(profit.expensesLeftOut)}.</> : null
  const profitNote: ReactNode = profit.value === null && !orders.value ? "Belum ada pesanan untuk dihitung"
    : profit.value === null ? <>Harga modal barang yang terjual belum diisi. {cost}</>
    : partCost ? <>Modal baru diketahui untuk {percent(profit.costShare ?? 0)} penjualan, jadi laba sebenarnya lebih kecil.{leftOut} {cost}</>
    : profit.estimated ? <>Perkiraan, karena sebagian biaya atau modal belum pasti.{leftOut} {cost}</> : leftOut ? <>Setelah modal, biaya toko dan retur.{leftOut}</> : "Setelah modal, biaya toko, retur dan pengeluaran"
  return (
    <div className="space-y-5">
      <QualityNote quality={quality} from={data.period.from} />
      <TileGrid className={half ? "xl:grid-cols-2" : undefined}>
        <StatTile label="Omzet" value={rupiah(sales.value)} change={{ ratio: changeRatio(sales.value, sales.before), upIsGood: true }} href={tab("penjualan")} />
        <StatTile label="Pesanan" value={number(orders.value)} change={{ ratio: changeRatio(orders.value, orders.before), upIsGood: true }} note={`${number(data.units.value)} barang`} href={tab("penjualan")} />
        <StatTile label={partCost ? "Laba (modal belum lengkap)" : (profit.estimated || leftOut) && profit.value !== null ? "Laba (perkiraan)" : "Laba"} value={profit.value === null ? "Belum diketahui" : rupiah(profit.value)}
          change={profit.value === null || partCost ? null : { ratio: changeRatio(profit.value, profit.before), upIsGood: true }} note={profitNote} href={tab("keuangan")} />
        <StatTile label="Rata-rata per pesanan" value={average.value === null ? (orders.value ? "Belum diketahui" : "Belum ada pesanan") : rupiah(average.value)}
          change={average.value === null ? null : { ratio: changeRatio(average.value, average.before), upIsGood: true }} />
      </TileGrid>
      <SalesNote />
      <div className={cn("grid gap-5 *:min-w-0", !half && "lg:grid-cols-3")}>
        <ChartCard
          className={half ? undefined : "lg:col-span-2"} title={running ? "Omzet terkumpul" : "Omzet per hari"}
          description={sinceKnown + (compared ? `Dibandingkan dengan ${dayLabelLong(data.previous.from)} sampai ${dayLabelLong(data.previous.to)}` : "Periode sebelumnya belum punya data lengkap, jadi belum dibandingkan.")}
          empty={sales.value === 0 && !sales.before ? "Belum ada penjualan di periode ini." : null}
          action={<Segments label="Cara menghitung omzet" value={running ? "total" : "day"} onChange={(v) => setRunning(v === "total")} options={[{ value: "day", label: "Per hari" }, { value: "total", label: "Terkumpul" }]} />}
          table={{
            head: ["Tanggal", running ? "Omzet terkumpul" : "Omzet", running ? "Pesanan terkumpul" : "Pesanan", ...(compared ? ["Tanggal sebelumnya", running ? "Terkumpul sebelumnya" : "Omzet sebelumnya"] : [])], numeric: [1, 2, 4],
            rows: data.days.map((d, i) => {
              const day = data.previousDays[i]
              return [dayLabelLong(d.date), cell(now[i], rupiah), cell(orderCourse[i], number), ...(compared ? [day ? dayLabelLong(day.date) : "-", day ? cell(old?.[i], rupiah) : "-"] : [])]
            }),
          }}
        >
          <LineChart label={running ? "Omzet terkumpul" : "Omzet per hari"} x={data.days.map((d) => d.date)} xLabel={dayLabel} series={series} format={rupiah} axis={rupiahShort} height={half ? 220 : 290} />
        </ChartCard>
        {/* Products of the period before never stand next to the new figures. */}
        <Why data={data} sales={salesReport.isPlaceholderData ? undefined : salesReport.data} />
      </div>
      <div className={cn("grid gap-5 *:min-w-0", !half && "lg:grid-cols-2")}>
        <Part title="Porsi omzet per barang" query={salesReport}>{(d) => <ProductShare data={d} />}</Part>
        <Part title="Ke mana omzet pergi" query={finance}>{(d) => <WhereMoneyGoes data={d} costs={costs} />}</Part>
        {data.shops.filter((s) => s.sales > 0).length > 1 ? (
          <ChartCard title="Omzet per toko" className={half ? undefined : "lg:col-span-2"} table={{ head: ["Toko", "Omzet", "Bagian", "Pesanan"], numeric: [1, 2, 3], rows: data.shops.map((s) => [all.label(s), rupiah(s.sales), percent(sales.value ? s.sales / sales.value : 0), number(s.orders)]) }}>
            <div className="max-w-2xl"><Donut label="Omzet per toko" parts={parts} format={rupiah} center={{ value: rupiahShort(sales.value), note: "total omzet" }} /></div>
          </ChartCard>
        ) : null}
      </div>
      <div className={cn("grid gap-5 *:min-w-0", !half && "lg:grid-cols-2 xl:grid-cols-3")}>
        <ChartCard title="Hari paling ramai" description="Rata-rata pesanan per hari" empty={data.period.days < 7 ? "Pilih periode paling sedikit 7 hari." : orders.value === 0 ? "Belum ada pesanan di periode ini." : null}
          table={{ head: ["Hari", "Rata-rata pesanan"], numeric: [1], rows: WEEKDAYS.map((w, i) => [w, weekdays[i] == null ? "Belum diketahui" : oneDecimal.format(weekdays[i])]) }}>
          <Radar label="Rata-rata pesanan per hari" axes={WEEKDAYS} format={(v) => `${oneDecimal.format(v)} pesanan`} series={[
            { key: "now", label: "Periode ini", slot: 1, values: weekdays },
            ...(orders.before !== null ? [{ key: "before", label: "Sebelumnya", slot: 1 as const, muted: true, values: perWeekday(data.previousDays, () => true) }] : []),
          ]} />
        </ChartCard>
        <Part title="Kirim tepat waktu" query={operations}>{(d) => <OnTime data={d} />}</Part>
        <Attention items={data.attention} shops={data.shops} all={all} />
      </div>
    </div>
  )
}

export function OverviewTab({ query, half }: { query: string; half?: boolean }) {
  const report = useReport<OverviewReport>("overview", query)
  return <ReportState query={report}>{(data) => <Overview data={data} query={query} half={half} />}</ReportState>
}
