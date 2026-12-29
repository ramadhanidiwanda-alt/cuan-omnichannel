import { useState } from "react"

import { BarList, ChartCard, ColumnChart, Donut, Heatmap } from "@/components/charts"
import { isKnownDay, QualityNote, ReportGrid, ReportState, SalesNote } from "@/components/reports/parts"
import { productShares } from "@/components/reports/products"
import { shopSeries, useKnownShops } from "@/components/reports/shops"
import { Segments } from "@/components/shared/controls"
import { addDays, dayLabel, dayLabelLong, number, percent, rupiah, rupiahShort, shopKey } from "@/lib/format"
import type { ProductSale, SalesReport } from "@/lib/reports"
import { useReport } from "@/lib/use-report"

const WEEKDAYS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"]
const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}.00`)
const UNKNOWN = "Belum diketahui"
/** Above this many days a column per day is too thin to read. */
const DAILY_LIMIT = 62

const monday = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7))

/** Groups days into columns: each day on its own, or one column per week from Monday. */
function steps(dates: string[]) {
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

function busiest(hours: number[][]): string | null {
  let best = { day: 0, hour: 0, count: 0 }
  hours.forEach((row, day) => row.forEach((count, hour) => { if (count > best.count) best = { day, hour, count } }))
  if (!best.count) return null
  return `Paling ramai: ${WEEKDAYS[best.day]} pukul ${HOURS[best.hour]} sampai ${HOURS[(best.hour + 1) % 24]} WIB, ${number(best.count)} pesanan.`
}

function Products({ products, count, course }: { products: ProductSale[]; count: number; /** Sales per day as the steps of the chart. */ course: (daily: number[]) => Array<number | null> }) {
  const [by, setBy] = useState<"sales" | "units">("sales")
  const sorted = [...products].sort((a, b) => b[by] - a[by])
  const top = sorted.slice(0, 10)
  return (
    <ChartCard
      className="lg:col-span-2" title="Produk terlaris"
      description={`${count > top.length ? `${number(top.length)} teratas dari ${number(count)} produk yang terjual.` : "Semua produk yang terjual."}${count > products.length ? ` Daftar ini diambil dari ${number(products.length)} produk dengan omzet terbesar.` : ""}`}
      empty={products.length ? null : "Belum ada produk yang terjual di periode ini."}
      action={
        <Segments label="Urutkan produk" value={by} onChange={setBy} options={[{ value: "sales", label: "Omzet" }, { value: "units", label: "Jumlah" }]} />
      }
      table={{
        head: ["Produk", "SKU", "Terjual", "Omzet", "Omzet sebelumnya", "Pesanan"], numeric: [2, 3, 4, 5],
        rows: sorted.map((p) => [p.name, p.sku ?? "-", number(p.units), rupiah(p.sales), p.salesBefore === null ? UNKNOWN : rupiah(p.salesBefore), number(p.orders)]),
      }}
    >
      <BarList
        label={by === "sales" ? "Omzet per produk" : "Jumlah terjual per produk"} format={by === "sales" ? rupiah : (v) => `${number(v)} barang`}
        rows={top.map((p, i) => ({
          key: p.skuId === null ? `${p.sku ?? ""}|${p.name}|${i}` : String(p.skuId), name: p.name, value: p[by], trend: course(p.daily),
          note: `${p.sku ? `${p.sku} · ` : ""}${by === "sales" ? `${number(p.units)} barang` : rupiah(p.sales)} · ${number(p.orders)} pesanan`,
        }))}
      />
    </ChartCard>
  )
}

function Sales({ data }: { data: SalesReport }) {
  const all = useKnownShops(data.shops)
  const { quality, days, shops, payment } = data
  const dates = days.map((d) => d.date)
  const known = dates.map((d) => isKnownDay(d, quality))
  const group = steps(dates)
  const mask = (values: number[]) => values.map((v, i) => (known[i] ? v : null))
  const sales = shopSeries(data.shopDays.filter((s) => s.sales.some((v) => v !== 0)).map((s) => ({ ...s, values: group.sum(mask(s.sales)) })), all)
  const orders = group.sum(mask(days.map((d) => d.orders)))
  const totals = group.sum(mask(days.map((d) => d.sales)))
  const sold = days.some((d) => d.sales > 0)
  const ordered = days.some((d) => d.orders > 0)
  const per = group.weekly ? "minggu" : "hari"
  const when = group.weekly ? "Dijumlahkan per minggu mulai Senin. Minggu pertama dan terakhir bisa tidak penuh." : undefined
  const stepName = (date: string) => (group.weekly ? `Mulai ${dayLabelLong(date)}` : dayLabelLong(date))
  const cell = (v: number | null | undefined, format: (n: number) => string) => (v === null || v === undefined ? UNKNOWN : format(v))
  const paid = payment.cod + payment.prepaid + payment.unknown
  const allSales = shops.reduce((sum, s) => sum + s.sales, 0)
  const rush = busiest(data.hours)
  const products = productShares(data)
  const perProduct = products.series.map((s) => ({ ...s, values: group.sum(s.values.map((v, i) => (known[i] ? v : null))) }))
  return (
    <>
      <QualityNote quality={quality} from={data.period.from} />
      <SalesNote />
      <ReportGrid>
        <ChartCard
          className="lg:col-span-2" title={`Omzet per ${per}${sales.length > 1 ? " dan toko" : ""}`} description={when} empty={sold ? null : "Belum ada penjualan di periode ini."}
          table={{
            head: [group.weekly ? "Minggu" : "Tanggal", ...(sales.length > 1 ? sales.map((s) => s.label) : []), "Total"], numeric: sales.map((_, i) => i + 1).concat(sales.length + 1),
            rows: group.x.map((date, i) => [stepName(date), ...(sales.length > 1 ? sales.map((s) => cell(s.values[i], rupiah)) : []), cell(totals[i], rupiah)]),
          }}
        >
          <ColumnChart label={`Omzet per ${per}`} x={group.x} xLabel={dayLabel} series={sales} format={rupiah} axis={rupiahShort} height={260} />
        </ChartCard>
        <ChartCard
          className={shops.length > 1 ? undefined : "lg:col-span-2"} title={`Pesanan per ${per}`} description={when} empty={ordered ? null : "Belum ada pesanan di periode ini."}
          table={{ head: [group.weekly ? "Minggu" : "Tanggal", "Pesanan"], numeric: [1], rows: group.x.map((date, i) => [stepName(date), cell(orders[i], number)]) }}
        >
          <ColumnChart label={`Pesanan per ${per}`} x={group.x} xLabel={dayLabel} series={[{ key: "orders", label: "Pesanan", slot: 1, values: orders }]} format={(v) => `${number(v)} pesanan`} axis={number} />
        </ChartCard>
        {shops.length > 1 ? (
          <ChartCard
            title="Perbandingan toko" empty={ordered ? null : "Belum ada pesanan untuk dibandingkan."}
            table={{
              head: ["Toko", "Omzet", "Bagian", "Pesanan", "Barang", "Rata-rata per pesanan"], numeric: [1, 2, 3, 4, 5],
              rows: shops.map((s) => [all.label(s), rupiah(s.sales), allSales ? percent(s.sales / allSales) : "-", number(s.orders), number(s.units), s.orders ? rupiah(s.sales / s.orders) : "-"]),
            }}
          >
            <BarList label="Omzet per toko" format={rupiah} rows={[...shops].sort((a, b) => b.sales - a.sales).map((s) => ({
              key: shopKey(s), name: all.label(s), value: s.sales, slot: all.slot(s),
              note: s.orders ? `${number(s.orders)} pesanan · ${number(s.units)} barang · rata-rata ${rupiah(s.sales / s.orders)}` : "Belum ada pesanan",
            }))} />
          </ChartCard>
        ) : null}
        <ChartCard
          title="Porsi omzet per barang" empty={products.parts.length ? null : "Belum ada produk yang terjual di periode ini."}
          table={{ head: ["Barang", "Omzet", "Bagian"], numeric: [1, 2], rows: products.parts.map((p) => [p.name, rupiah(p.value), percent(allSales ? p.value / allSales : 0)]) }}
        >
          <Donut label="Omzet per barang" parts={products.parts} format={rupiah} center={{ value: rupiahShort(allSales), note: "total omzet" }} />
        </ChartCard>
        <ChartCard
          title={`Omzet barang per ${per}`} description={when} empty={products.parts.length ? null : "Belum ada produk yang terjual di periode ini."}
          table={{ head: [group.weekly ? "Minggu" : "Tanggal", ...perProduct.map((s) => s.label)], numeric: perProduct.map((_, i) => i + 1), rows: group.x.map((date, i) => [stepName(date), ...perProduct.map((s) => cell(s.values[i], rupiah))]) }}
        >
          <ColumnChart label={`Omzet barang per ${per}`} x={group.x} xLabel={dayLabel} series={perProduct} format={rupiah} axis={rupiahShort} height={260} />
        </ChartCard>
        <Products products={data.products} count={data.productCount} course={(daily) => group.sum(mask(daily))} />
        <ChartCard
          title="Jam ramai" description={rush ?? undefined} empty={rush ? null : "Belum ada pesanan untuk melihat jam ramai."}
          table={{ head: ["Jam", ...WEEKDAYS], numeric: [1, 2, 3, 4, 5, 6, 7], rows: HOURS.map((h, i) => [h, ...WEEKDAYS.map((_, d) => number(data.hours[d]?.[i] ?? 0))]) }}
        >
          <Heatmap label="Pesanan per hari dan jam" rows={WEEKDAYS} columns={HOURS} values={data.hours} format={(v) => `${number(v)} pesanan`} />
        </ChartCard>
        <ChartCard
          title="Cara bayar" description={payment.unknown ? "Sebagian toko tidak memberi tahu cara bayarnya." : undefined}
          empty={paid === 0 ? "Belum ada pesanan di periode ini." : payment.unknown === paid ? "Cara bayar belum diketahui, karena toko tidak memberi tahu." : null}
          table={{
            head: ["Cara bayar", "Pesanan", "Bagian"], numeric: [1, 2],
            rows: ([["Bayar di tempat (COD)", payment.cod], ["Dibayar di muka", payment.prepaid], [UNKNOWN, payment.unknown]] as const).map(([name, n]) => [name, number(n), percent(paid ? n / paid : 0)]),
          }}
        >
          <Donut label="Pesanan per cara bayar" format={number} center={{ value: number(paid), note: "pesanan" }} parts={[
            { key: "cod", name: "Bayar di tempat (COD)", value: payment.cod, slot: 1 },
            { key: "prepaid", name: "Dibayar di muka", value: payment.prepaid, slot: 2 },
            ...(payment.unknown ? [{ key: "unknown", name: UNKNOWN, value: payment.unknown, slot: 4 as const }] : []),
          ]} />
        </ChartCard>
      </ReportGrid>
    </>
  )
}

export function SalesTab({ query }: { query: string }) {
  const report = useReport<SalesReport>("sales", query)
  return <ReportState query={report}>{(data) => <Sales data={data} />}</ReportState>
}
