import type { ReactNode } from "react"
import { CheckCircle2Icon, ChevronRightIcon } from "lucide-react"
import { Link } from "react-router"

import { ChartCard, Donut, LineChart, StatTile, type Series } from "@/components/charts"
import { shopParts, useKnownShops } from "@/components/reports/shops"
import { changeRatio, isKnownDay, QualityNote, ReportGrid, ReportState, SalesNote, TileGrid, useTabLink } from "@/components/reports/parts"
import { ToneBadge, type Tone } from "@/components/shared/badges"
import { dayLabel, dayLabelLong, number, percent, rupiah, rupiahShort } from "@/lib/format"
import { COST_SHARE, type OverviewReport } from "@/lib/reports"
import { useReport } from "@/lib/use-report"

type Kind = OverviewReport["attention"][number]["kind"]

function Attention({ items }: { items: OverviewReport["attention"] }) {
  const tab = useTabLink()
  const text: Record<Kind, { to: string; tone: Tone; title: string; note: string }> = {
    late: { to: "/pesanan", tone: "bad", title: "Pesanan terlambat dikirim", note: "Sudah lewat tenggat dari toko" },
    stockout: { to: tab("stok"), tone: "warn", title: "Stok habis atau segera habis", note: "Lihat sisa harinya" },
    loss: { to: tab("keuangan"), tone: "bad", title: "Barang dijual di bawah modal", note: "Harga jual lebih kecil dari harga modal" },
    no_cost: { to: tab("biaya"), tone: "warn", title: "Barang terjual tanpa harga modal", note: "Laba belum bisa dihitung penuh" },
    cancel: { to: tab("operasional"), tone: "neutral", title: "Pesanan batal bertambah", note: "Jumlah batal di periode ini, porsinya naik jelas dari sebelumnya" },
    return: { to: tab("operasional"), tone: "warn", title: "Retur belum selesai", note: "Lihat alasan dan nilainya" },
  }
  const shown = items.filter((i) => i.count > 0)
  return (
    <ChartCard title="Perlu perhatian">
      {shown.length ? (
        <ul className="divide-y border-y">
          {shown.map(({ kind, count }) => {
            const t = text[kind]
            return (
              <li key={kind}>
                <Link to={t.to} className="flex min-h-12.5 items-center gap-3 py-1.5 outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring">
                  <ToneBadge tone={t.tone} className="min-w-8 justify-center tabular-nums">{number(count)}</ToneBadge>
                  <span className="min-w-0 flex-1 text-[13.5px]"><span className="block font-medium">{t.title}</span><span className="block text-xs text-muted-foreground">{t.note}</span></span>
                  <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            )
          })}
        </ul>
      ) : <p className="flex items-center gap-2 text-[13px]"><CheckCircle2Icon aria-hidden className="size-4 text-[#145c34]" /> Tidak ada yang mendesak saat ini.</p>}
    </ChartCard>
  )
}

function Overview({ data }: { data: OverviewReport }) {
  const tab = useTabLink()
  const all = useKnownShops(data.shops)
  const { sales, orders, average, profit, quality } = data
  const compared = sales.before !== null
  const series: Series[] = [
    { key: "now", label: "Periode ini", slot: 1, values: data.days.map((d) => (isKnownDay(d.date, quality) ? d.sales : null)) },
    ...(compared ? [{ key: "before", label: "Periode sebelumnya", slot: 1 as const, muted: true, values: data.days.map((_, i) => data.previousDays[i]?.sales ?? null) }] : []),
  ]
  const parts = shopParts(data.shops, all)
  const cost = <Link to={tab("biaya")}>Isi di Biaya</Link>
  const partCost = profit.value !== null && profit.costShare !== null && profit.costShare < COST_SHARE
  const leftOut = profit.expensesLeftOut ? <> Belum dikurangi biaya seluruh usaha {rupiah(profit.expensesLeftOut)}.</> : null
  const profitNote: ReactNode = profit.value === null && !orders.value ? "Belum ada pesanan untuk dihitung"
    : profit.value === null ? <>Harga modal barang yang terjual belum diisi. {cost}</>
    : partCost ? <>Modal baru diketahui untuk {percent(profit.costShare ?? 0)} penjualan, jadi laba sebenarnya lebih kecil.{leftOut} {cost}</>
    : profit.estimated ? <>Perkiraan, karena sebagian biaya atau modal belum pasti.{leftOut} {cost}</> : leftOut ? <>Setelah modal, biaya toko dan retur.{leftOut}</> : "Setelah modal, biaya toko, retur dan pengeluaran"
  return (
    <>
      <QualityNote quality={quality} from={data.period.from} />
      <TileGrid>
        <StatTile label="Omzet" value={rupiah(sales.value)} change={{ ratio: changeRatio(sales.value, sales.before), upIsGood: true }} href={tab("penjualan")} />
        <StatTile label="Pesanan" value={number(orders.value)} change={{ ratio: changeRatio(orders.value, orders.before), upIsGood: true }} note={`${number(data.units.value)} barang`} href={tab("penjualan")} />
        <StatTile label={partCost ? "Laba (modal belum lengkap)" : (profit.estimated || leftOut) && profit.value !== null ? "Laba (perkiraan)" : "Laba"} value={profit.value === null ? "Belum diketahui" : rupiah(profit.value)}
          change={profit.value === null || partCost ? null : { ratio: changeRatio(profit.value, profit.before), upIsGood: true }} note={profitNote} href={tab("keuangan")} />
        <StatTile label="Rata-rata per pesanan" value={average.value === null ? (orders.value ? "Belum diketahui" : "Belum ada pesanan") : rupiah(average.value)}
          change={average.value === null ? null : { ratio: changeRatio(average.value, average.before), upIsGood: true }} />
      </TileGrid>
      <SalesNote />
      <ReportGrid>
        <ChartCard
          className="lg:col-span-2" title="Omzet per hari"
          description={compared ? `Dibandingkan dengan ${dayLabelLong(data.previous.from)} sampai ${dayLabelLong(data.previous.to)}` : "Periode sebelumnya belum punya data lengkap, jadi belum dibandingkan."}
          empty={sales.value === 0 && !sales.before ? "Belum ada penjualan di periode ini." : null}
          table={{
            head: ["Tanggal", "Omzet", "Pesanan", ...(compared ? ["Tanggal sebelumnya", "Omzet sebelumnya"] : [])], numeric: [1, 2, 4],
            rows: data.days.map((d, i) => {
              const old = data.previousDays[i]
              const known = isKnownDay(d.date, quality)
              return [dayLabelLong(d.date), known ? rupiah(d.sales) : "Belum diketahui", known ? number(d.orders) : "Belum diketahui", ...(compared ? [old ? dayLabelLong(old.date) : "-", old ? rupiah(old.sales) : "-"] : [])]
            }),
          }}
        >
          <LineChart label="Omzet per hari" x={data.days.map((d) => d.date)} xLabel={dayLabel} series={series} format={rupiah} axis={rupiahShort} height={250} />
        </ChartCard>
        {data.shops.filter((s) => s.sales > 0).length > 1 ? (
          <ChartCard title="Omzet per toko" table={{ head: ["Toko", "Omzet", "Bagian", "Pesanan"], numeric: [1, 2, 3], rows: data.shops.map((s) => [all.label(s), rupiah(s.sales), percent(sales.value ? s.sales / sales.value : 0), number(s.orders)]) }}>
            <Donut label="Omzet per toko" parts={parts} format={rupiah} center={{ value: rupiahShort(sales.value), note: "omzet" }} />
          </ChartCard>
        ) : null}
        <Attention items={data.attention} />
      </ReportGrid>
    </>
  )
}

export function OverviewTab({ query }: { query: string }) {
  const report = useReport<OverviewReport>("overview", query)
  return <ReportState query={report}>{(data) => <Overview data={data} />}</ReportState>
}
