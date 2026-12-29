import { useState, type ReactNode } from "react"
import { CalculatorIcon, CircleCheckIcon, InfoIcon, ReceiptIcon, TriangleAlertIcon } from "lucide-react"
import { Link } from "react-router"

import { BarList, ChartCard, ColumnChart, Donut, foldParts, ShareBars, StatTile, Waterfall } from "@/components/charts"
import { EXPENSE_SLOT } from "@/components/reports/costs-charts"
import { EXPENSE } from "@/components/reports/costs-expense"
import { changeRatio, isKnownDay, QualityNote, ReportState, TileGrid, useTabLink } from "@/components/reports/parts"
import { ToneBadge, type Tone } from "@/components/shared/badges"
import { EmptyState, SyncProblem } from "@/components/shared/page"
import { CELL, HEAD, Strip } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { dayLabel, number, percent, rupiah, rupiahShort, shopName, time } from "@/lib/format"
import { useApi } from "@/lib/queries"
import { COST_SHARE, type CostsData, type FeeType, type FinanceReport, type ProfitLoss } from "@/lib/reports"
import { useReport } from "@/lib/use-report"
import { cn } from "@/lib/utils"

const FEE: Record<FeeType, string> = {
  commission: "Komisi", service: "Biaya layanan", transaction: "Biaya transaksi", shipping: "Ongkos kirim",
  affiliate: "Komisi afiliasi", ads: "Iklan", tax: "Pajak", other: "Lainnya",
}
const UNKNOWN = <span className="font-normal text-muted-foreground">Belum diketahui</span>

export function FinanceTab({ query }: { query: string }) {
  const report = useReport<FinanceReport>("finance", query)
  const costs = useApi<CostsData>("/api/costs").data
  const chosen = new URLSearchParams(query)
  const oneShop = chosen.has("shop") || chosen.has("group")
  return <ReportState query={report}>{(data) => <Finance data={data} costs={costs} oneShop={oneShop} />}</ReportState>
}

/** What is really known. A part without any data must not pass as "costs nothing". */
function known(data: FinanceReport, costs: CostsData | undefined) {
  const c = data.coverage
  // The first cost price also counts for older sales, which makes those an estimate. The report does not say how often, the dates do.
  const sold = new Set(data.margins.map((m) => m.skuId))
  const backdated = costs?.skus.filter((s) => sold.has(s.id) && s.costs.length > 0 && s.costs.at(-1)!.from > data.period.from).length ?? null
  const goods = c.salesTotal === 0 || c.salesWithCost > 0
  const fees = c.feesActual + c.feesEstimated > 0 || c.feesUnknown === 0
  const exact = c.salesWithCost >= c.salesTotal && c.feesEstimated === 0 && c.feesUnknown === 0 && c.unsettled === 0 && data.expensesLeftOut === 0 && backdated === 0
    && data.quality.ordersWithoutPrice === 0 && data.quality.otherCurrency === 0 && data.quality.unreadOrders === 0 && isKnownDay(data.period.from, data.quality)
  return { goods, fees, backdated, exact }
}
type Known = ReturnType<typeof known>
/** The same question for one step or the period before, which come without coverage: sales with no goods cost at all have no known cost. */
const goodsKnown = (p: ProfitLoss) => p.goods !== 0 || p.sales === 0

function Finance({ data, costs, oneShop }: { data: FinanceReport; costs: CostsData | undefined; oneShop: boolean }) {
  const link = useTabLink()
  const { total, before, coverage } = data
  const has = known(data, costs)
  const weekly = data.period.days > 62
  // Sales without a cost price count as pure profit, so that profit is too high, not just uncertain.
  const partCost = has.goods && coverage.salesTotal > 0 && coverage.salesWithCost / coverage.salesTotal < COST_SHARE
  const profitName = has.exact ? "Laba" : partCost ? "Laba, modal belum lengkap" : "Perkiraan laba"
  const chartName = has.exact ? "Laba" : "Perkiraan laba"
  const beforeProfit = before && !partCost && (coverage.costShareBefore ?? 0) >= COST_SHARE ? before.profit : null
  // The first week can start before the period; only its days inside the period count.
  const read = data.steps.map((s) => isKnownDay(s.from < data.period.from ? data.period.from : s.from, data.quality))
  const allCosts = coverage.salesWithCost >= coverage.salesTotal
  const profits = data.steps.map((s, i) => (read[i] && (allCosts || goodsKnown(s)) ? s.profit : null))
  const nothing = coverage.salesTotal === 0 && total.expenses === 0 && total.fees === 0 && total.refunds === 0

  return (
    <div className="space-y-5">
      <Coverage data={data} has={has} oneShop={oneShop} />
      <SyncProblem sync={data.sync} what="Data biaya dan pencairan" />
      <QualityNote quality={data.quality} from={data.period.from} />

      <TileGrid>
        <StatTile label="Omzet" value={rupiah(total.sales)} change={change(total.sales, before?.sales ?? null)} />
        <StatTile label={profitName} value={has.goods ? rupiah(total.profit) : "Belum diketahui"}
          change={has.goods ? change(total.profit, beforeProfit) : null}
          note={!has.goods ? "Isi modal barang dulu" : partCost ? "Laba sebenarnya lebih kecil" : total.profit < 0 ? "Rugi di periode ini" : undefined} href={has.goods ? undefined : link("biaya")} />
        <StatTile label={has.exact ? "Laba dari omzet" : "Perkiraan laba dari omzet"} value={has.goods && !partCost && total.sales > 0 ? percent(total.profit / total.sales) : "Belum diketahui"}
          note={partCost ? "Lengkapi modal barang dulu" : has.goods && before && beforeProfit !== null && before.sales > 0 ? `Sebelumnya ${percent(beforeProfit / before.sales)}` : undefined} />
        <StatTile label="Biaya platform" value={has.fees ? rupiah(total.fees) : "Belum diketahui"}
          note={has.fees && total.sales > 0 ? `${percent(total.fees / total.sales)} dari omzet` : undefined} />
      </TileGrid>

      {nothing ? (
        <div className="rounded-xl border bg-background">
          <EmptyState icon={ReceiptIcon} title="Belum ada penjualan atau biaya di periode ini">Pilih rentang tanggal lain untuk melihat angkanya.</EmptyState>
        </div>
      ) : !has.goods ? (
        <div className="rounded-xl border bg-background">
          <EmptyState icon={CalculatorIcon} title="Laba belum bisa dihitung" action={<Button asChild><Link to={link("biaya")}>Isi modal barang</Link></Button>}>
            Belum ada modal untuk barang yang terjual di periode ini. Isi modal per SKU, yaitu harga beli atau biaya membuat satu barang. Mulai dari SKU yang paling laku.
          </EmptyState>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2 *:min-w-0">
          <WhereMoneyGoes data={data} costs={costs} />
          <ChartCard title="Dari omzet ke laba" description={has.exact ? "Ke mana uang penjualan pergi." : "Ke mana uang penjualan pergi. Labanya masih perkiraan."}
            table={{ head: ["Bagian", "Jumlah"], numeric: [1], rows: waterfall(total, has, chartName).map((s) => [s.name, rupiah(s.value)]) }}>
            <Waterfall label="Dari omzet ke laba" format={rupiah} axis={rupiahShort} steps={waterfall(total, has, chartName)} />
          </ChartCard>
          <ChartCard className="lg:col-span-2" title={`Omzet dan ${chartName.toLowerCase()} per ${weekly ? "minggu" : "hari"}`}
            description={weekly ? "Minggu dimulai hari Senin. Batang di bawah nol berarti rugi." : "Batang di bawah nol berarti rugi."}
            empty={profits.some((p) => p !== null && p !== 0) ? null : "Belum ada laba atau rugi yang bisa dihitung."}
            table={{ head: [weekly ? "Minggu mulai" : "Hari", "Omzet", chartName], numeric: [1, 2],
              rows: data.steps.map((s, i) => [dayLabel(s.from), read[i] ? rupiah(s.sales) : "Belum diketahui", profits[i] == null ? "Belum diketahui" : rupiah(profits[i])]) }}>
            <ColumnChart grouped label={`Omzet dan ${chartName.toLowerCase()} per ${weekly ? "minggu" : "hari"}`} x={data.steps.map((s) => s.from)} xLabel={dayLabel} format={rupiah} axis={rupiahShort} height={260}
              series={[{ key: "sales", label: "Omzet", slot: "rest", values: data.steps.map((s, i) => (read[i] ? s.sales : null)) }, { key: "profit", label: chartName, slot: 1, values: profits }]} />
          </ChartCard>
        </div>
      )}

      {nothing ? null : <ProfitTable data={data} has={has} profitName={profitName} />}

      <div className="grid gap-5 lg:grid-cols-2 *:min-w-0">
        <ChartCard title="Biaya platform menurut jenis" description="Hanya angka yang diberikan platform, tanpa perkiraan persentase."
          empty={data.fees.length ? null : coverage.feesActual ? "Tidak ada potongan di periode ini." : "Platform belum memberi rincian biaya untuk periode ini."}
          table={{ head: ["Jenis", "Jumlah"], numeric: [1], rows: data.fees.map((f) => [FEE[f.type], rupiah(f.amount)]) }}>
          {/* Money back from the platform is no part of a whole, so then the parts stand as bars. */}
          {data.fees.some((f) => f.amount < 0) ? (
            <BarList label="Biaya platform menurut jenis" format={rupiah}
              rows={data.fees.map((f) => ({ key: f.type, name: FEE[f.type], value: f.amount, note: f.amount < 0 ? "pengurang biaya dari platform" : undefined }))} />
          ) : <Donut label="Biaya platform menurut jenis" format={rupiah} parts={foldParts(data.fees.map((f) => ({ key: f.type, name: FEE[f.type], value: f.amount })))} center={{ value: rupiahShort(data.fees.reduce((sum, f) => sum + f.amount, 0)), note: "biaya platform" }} />}
        </ChartCard>
        <ChartCard title="Biaya lain menurut kategori" description={oneShop ? "Hanya biaya yang dicatat untuk toko di laporan ini." : "Dari catatan Anda di halaman Biaya."}
          action={<Button asChild size="sm" variant="outline"><Link to={link("biaya")}>Catat biaya</Link></Button>}
          empty={data.expenses.length ? null : "Belum ada biaya lain yang dicatat untuk periode ini. Catat di halaman Biaya."}
          table={{ head: ["Kategori", "Jumlah"], numeric: [1], rows: data.expenses.map((e) => [EXPENSE[e.category], rupiah(e.amount)]) }}>
          <Donut label="Biaya lain menurut kategori" format={rupiah} parts={data.expenses.map((e) => ({ key: e.category, name: EXPENSE[e.category], value: e.amount, slot: EXPENSE_SLOT[e.category] }))} center={{ value: rupiahShort(total.expenses), note: "biaya lain" }} />
        </ChartCard>
      </div>

      <PriceParts data={data} />
      <Margins data={data} />
      <Payouts data={data} />
      <Cash data={data} />
    </div>
  )
}

/** The sales as a donut: what went to costs, and what is left. Only when the parts really add up to the sales. */
export function WhereMoneyGoes({ data, costs }: { data: FinanceReport; costs?: CostsData }) {
  const { total: t, coverage: c } = data
  const has = known(data, costs)
  const partCost = c.salesTotal > 0 && c.salesWithCost / c.salesTotal < COST_SHARE
  const left = has.exact ? "Laba" : partCost ? "Sisa, modal belum lengkap" : "Perkiraan laba"
  const parts = [
    { key: "profit", name: left, value: t.profit, slot: 1 as const }, { key: "goods", name: "Modal barang", value: t.goods, slot: 2 as const },
    { key: "fees", name: "Biaya platform", value: t.fees, slot: 3 as const }, { key: "expenses", name: "Biaya lain", value: t.expenses, slot: 4 as const },
    { key: "refunds", name: "Pengembalian dana", value: t.refunds, slot: 5 as const }, { key: "discounts", name: "Voucher dan selisih harga", value: t.discounts, slot: 6 as const },
  ]
  const empty = t.sales <= 0 ? "Belum ada penjualan di periode ini." : !has.goods ? "Isi modal barang dulu di Biaya, supaya sisanya bisa dihitung."
    : t.profit < 0 ? `Rugi ${rupiah(-t.profit)} di periode ini: biayanya lebih besar dari omzet.`
    : parts.some((p) => p.value < 0) ? "Platform menambah uang di periode ini, jadi omzetnya tidak bisa dibagi seperti ini. Lihat rinciannya di Keuangan." : null
  const shown = parts.filter((p) => p.value > 0)
  return (
    <ChartCard title="Ke mana omzet pergi" description={has.exact ? undefined : "Masih perkiraan, karena sebagian biaya belum pasti."} empty={empty}
      table={{ head: ["Bagian", "Jumlah", "Bagian dari omzet"], numeric: [1, 2], rows: shown.map((p) => [p.name, rupiah(p.value), percent(p.value / t.sales)]) }}>
      <Donut label="Ke mana omzet pergi" format={rupiah} parts={shown} center={{ value: rupiahShort(t.sales), note: "omzet" }} />
    </ChartCard>
  )
}

/** How much of every sale is goods and how much is left, for the products that sell most. */
function PriceParts({ data }: { data: FinanceReport }) {
  const rows = data.margins.slice(0, 8)
  if (!rows.length) return null
  return (
    <ChartCard title="Isi harga jual tiap barang" description={`${number(rows.length)} SKU dengan omzet terbesar. Untung di sini belum dikurangi biaya platform dan biaya lain.`}
      table={{ head: ["SKU", "Nama", "Modal", "Untung"], numeric: [2, 3], rows: rows.map((m) => [m.sku, m.name, rupiah(m.goods), rupiah(m.sales - m.goods)]) }}>
      <ShareBars label="Isi harga jual tiap barang" format={rupiah} parts={[{ key: "goods", name: "Modal", slot: 2 }, { key: "left", name: "Untung", slot: 1 }]}
        rows={rows.map((m) => ({ key: String(m.skuId), name: m.name, values: [m.goods, m.sales - m.goods], note: m.margin < 0 ? "Rugi" : `Untung ${percent(m.margin)}`, bad: m.margin < 0 }))} />
    </ChartCard>
  )
}

function Payouts({ data }: { data: FinanceReport }) {
  const rows = data.cash.payouts.filter((p) => p.status !== "failed")
  // Payouts come once in a while, so every column is a day with one, not a day of the calendar.
  const dayOf = (iso: string) => new Date(Date.parse(iso) + 7 * 3_600_000).toISOString().slice(0, 10)
  const days = [...new Set(rows.map((p) => dayOf(p.at)))].sort()
  if (days.length < 2) return null
  const sum = (day: string, status: string) => rows.reduce((total, p) => (p.status === status && dayOf(p.at) === day ? total + p.amount : total), 0)
  const series = [{ key: "paid", label: "Sudah cair", slot: 1 as const, values: days.map((d) => sum(d, "paid")) }, { key: "processing", label: "Sedang diproses", slot: 2 as const, values: days.map((d) => sum(d, "processing")) }]
  return (
    <ChartCard title="Uang yang cair" description="Tiap batang adalah satu hari pencairan."
      table={{ head: ["Hari", "Sudah cair", "Sedang diproses"], numeric: [1, 2], rows: days.map((d, i) => [dayLabel(d), ...series.map((s) => rupiah(s.values[i]!))]) }}>
      <ColumnChart label="Uang yang cair per hari pencairan" x={days} xLabel={dayLabel} series={series} format={rupiah} axis={rupiahShort} />
    </ChartCard>
  )
}

const change = (value: number, before: number | null) => ({ ratio: changeRatio(value, before), upIsGood: true })

function waterfall(p: ProfitLoss, has: Known, profitName: string) {
  return [
    { key: "sales", name: "Omzet", value: p.sales, kind: "total" as const },
    // Can also be money the platform adds, so it is shown whenever it is not zero.
    ...(p.discounts ? [{ key: "discounts", name: "Voucher dan selisih harga", value: -p.discounts, kind: "change" as const }] : []),
    { key: "goods", name: "Modal barang", value: -p.goods, kind: "change" as const },
    // Left out when nothing is known about it: a step of Rp0 would say "no fees".
    ...(has.fees ? [{ key: "fees", name: "Biaya platform", value: -p.fees, kind: "change" as const }] : []),
    { key: "refunds", name: "Pengembalian dana", value: -p.refunds, kind: "change" as const },
    { key: "expenses", name: "Biaya lain", value: -p.expenses, kind: "change" as const },
    { key: "profit", name: profitName, value: p.profit, kind: "total" as const },
  ]
}

/** Says first how far the profit can be trusted, and what would make it better. */
function Coverage({ data, has, oneShop }: { data: FinanceReport; has: Known; oneShop: boolean }) {
  const link = useTabLink()
  const c = data.coverage
  const reasons: ReactNode[] = []
  if (c.salesTotal > 0 && c.salesWithCost < c.salesTotal) {
    const share = c.salesWithCost / c.salesTotal
    reasons.push(<>
      {c.salesWithCost === 0 ? "Belum ada penjualan yang modalnya diketahui" : <>Modal baru diketahui untuk {share > 0.99 ? "hampir semua" : percent(share)} penjualan</>}
      {c.skusWithoutCost ? `, ${number(c.skusWithoutCost)} SKU belum diisi` : ""}.{c.salesWithCost > 0 ? " Sisanya terhitung untung penuh, jadi laba sebenarnya lebih kecil." : ""}
    </>)
    if (c.salesUnpaired > 0) reasons.push(<>Penjualan {rupiah(c.salesUnpaired)} berasal dari barang yang belum dipasangkan ke SKU. <Link to="/produk" className="underline">Pasangkan di Produk</Link>.</>)
  }
  if (c.feesEstimated) reasons.push(<>{number(c.feesEstimated)} pesanan memakai persentase biaya dari Anda.</>)
  if (c.feesUnknown) reasons.push(<>{number(c.feesUnknown)} pesanan belum diketahui biaya platformnya{has.goods ? ", jadi laba bisa lebih kecil" : ""}.</>)
  if (c.unsettled) reasons.push(<>{number(c.unsettled)} pesanan dananya belum selesai dihitung platform, jadi biayanya masih bisa berubah.</>)
  if (data.expensesLeftOut) reasons.push(<>Biaya seluruh usaha {rupiah(data.expensesLeftOut)} belum dikurangkan, karena laporan ini tidak memuat semua toko.</>)
  if (has.backdated) reasons.push(<>{number(has.backdated)} SKU memakai modal pertamanya juga untuk penjualan sebelum modal itu berlaku.</>)
  return (
    <div className="overflow-hidden rounded-lg border *:last:border-b-0">
      {c.salesTotal === 0 ? <Strip tone="neutral" icon={InfoIcon}>Belum ada penjualan di periode ini.</Strip> : !has.exact ? (
        <Strip tone="info" icon={InfoIcon} action={<Button asChild size="sm" variant="outline"><Link to={link("biaya")}>Lengkapi biaya</Link></Button>}>
          <strong className="font-semibold">{has.goods ? "Laba di halaman ini masih perkiraan." : "Laba belum bisa dihitung."}</strong>
          {reasons.length ? <ul className="mt-1 list-disc space-y-0.5 pl-4">{reasons.map((r, i) => <li key={i}>{r}</li>)}</ul> : null}
        </Strip>
      ) : <Strip tone="ok" icon={CircleCheckIcon}>Modal dan biaya platform semua pesanan di periode ini sudah diketahui.</Strip>}
      {data.shopsWithoutFinance.length ? (
        <Strip tone="neutral">
          <strong className="font-semibold">{data.shopsWithoutFinance.map((s) => shopName(s)).join(", ")}</strong> belum menyediakan data biaya.
        </Strip>
      ) : null}
      {oneShop && !data.expensesLeftOut ? <Strip tone="neutral">Biaya untuk seluruh usaha tidak ikut dihitung karena laporan ini tidak memuat semua toko.</Strip> : null}
    </div>
  )
}

function ProfitTable({ data, has, profitName }: { data: FinanceReport; has: Known; profitName: string }) {
  const { total, before } = data
  const old = before ? { goods: goodsKnown(before), fees: before.fees !== 0 || before.sales === 0 } : null
  const cost = (value: number, sure: boolean) => (sure ? rupiah(value === 0 ? 0 : -value) : UNKNOWN)
  const rows: Array<{ name: string; now: ReactNode; then: ReactNode; strong?: boolean }> = [
    { name: "Omzet", now: rupiah(total.sales), then: before && rupiah(before.sales), strong: true },
    ...(total.discounts || before?.discounts ? [{ name: "Voucher dan selisih harga", now: cost(total.discounts, true), then: before && cost(before.discounts, true) }] : []),
    { name: "Modal barang", now: cost(total.goods, has.goods), then: before && old && cost(before.goods, old.goods) },
    { name: "Biaya platform", now: cost(total.fees, has.fees), then: before && old && cost(before.fees, old.fees) },
    { name: "Pengembalian dana", now: cost(total.refunds, true), then: before && cost(before.refunds, true) },
    { name: "Biaya lain", now: cost(total.expenses, true), then: before && cost(before.expenses, true) },
    { name: profitName, now: has.goods ? rupiah(total.profit) : UNKNOWN, then: before && ((data.coverage.costShareBefore ?? 0) >= COST_SHARE || before.sales === 0 ? rupiah(before.profit) : UNKNOWN), strong: true },
  ]
  return (
    <Section title="Laba rugi" description="Dibandingkan dengan periode sebelumnya yang sama panjang.">
      <Table className="table-fixed text-[13.5px]">
        <TableHeader>
          <TableRow>
            <TableHead className={cn(HEAD, "pl-4")}><span className="sr-only">Bagian</span></TableHead>
            <TableHead className={cn(HEAD, "text-right")}>Periode ini</TableHead>
            <TableHead className={cn(HEAD, "pr-4 text-right")}>Sebelumnya</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.name} className={cn(r.strong && "font-semibold")}>
              <TableCell className={cn(CELL, "pl-4")}>{r.name}</TableCell>
              <TableCell className={cn(CELL, "text-right tabular-nums")}>{r.now}</TableCell>
              <TableCell className={cn(CELL, "pr-4 text-right font-normal text-muted-foreground tabular-nums")}>{r.then ?? "Belum diketahui"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {before ? null : <p className="border-t px-4 py-2 text-xs text-muted-foreground">Data periode sebelumnya belum lengkap, jadi belum bisa dibandingkan.</p>}
    </Section>
  )
}

const FEW = 10
function Margins({ data }: { data: FinanceReport }) {
  const [worst, setWorst] = useState(true)
  const [all, setAll] = useState(false)
  const rows = [...data.margins].sort((a, b) => (worst ? a.margin - b.margin : b.sales - a.sales))
  const shown = all ? rows : rows.slice(0, FEW)
  const losing = rows.filter((m) => m.margin < 0).length
  return (
    <Section
      title="Untung per SKU"
      description={<>Omzet dikurangi modal barang, sebelum biaya platform dan biaya lain.{losing ? ` ${number(losing)} SKU dijual di bawah modal.` : ""}</>}
      action={rows.length > 1 ? (
        <div role="group" aria-label="Urutkan" className="flex gap-1">
          <Button size="sm" variant={worst ? "secondary" : "ghost"} aria-pressed={worst} onClick={() => setWorst(true)}>Untung terkecil</Button>
          <Button size="sm" variant={worst ? "ghost" : "secondary"} aria-pressed={!worst} onClick={() => setWorst(false)}>Paling laku</Button>
        </div>
      ) : null}
    >
      {rows.length === 0 ? (
        <EmptyState icon={CalculatorIcon} title="Belum ada SKU yang bisa dihitung">Muncul setelah SKU yang terjual punya modal dan dipasangkan dengan produk toko.</EmptyState>
      ) : <>
        <Table className="table-fixed text-[13.5px]">
          <TableHeader>
            <TableRow>
              <TableHead className={cn(HEAD, "pl-4")}>SKU</TableHead>
              <TableHead className={cn(HEAD, "hidden w-20 text-right @xl:table-cell")}>Terjual</TableHead>
              <TableHead className={cn(HEAD, "hidden w-32 text-right @xl:table-cell")}>Omzet</TableHead>
              <TableHead className={cn(HEAD, "hidden w-32 text-right @xl:table-cell")}>Modal</TableHead>
              <TableHead className={cn(HEAD, "w-32 pr-4 text-right")}>Untung</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((m) => (
              <TableRow key={m.skuId}>
                <TableCell className={cn(CELL, "pl-4")}>
                  <span className="block font-mono text-[12.5px] font-semibold tracking-tight break-all">{m.sku}</span>
                  <span className="block text-xs break-words text-muted-foreground">{m.name}</span>
                  <span className="block text-xs text-muted-foreground tabular-nums @xl:hidden">{number(m.units)} terjual, omzet {rupiahShort(m.sales)}</span>
                </TableCell>
                <TableCell className={cn(CELL, "hidden text-right tabular-nums @xl:table-cell")}>{number(m.units)}</TableCell>
                <TableCell className={cn(CELL, "hidden text-right tabular-nums @xl:table-cell")}>{rupiah(m.sales)}</TableCell>
                <TableCell className={cn(CELL, "hidden text-right tabular-nums @xl:table-cell")}>{rupiah(m.goods)}</TableCell>
                <TableCell className={cn(CELL, "pr-4 text-right tabular-nums")}>
                  <span className="block font-semibold">{percent(m.margin)}</span>
                  <span className="block text-xs text-muted-foreground">{rupiah(m.sales - m.goods)}</span>
                  {m.margin < 0 ? <ToneBadge tone="bad" className="mt-1"><TriangleAlertIcon /> Rugi</ToneBadge> : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {rows.length > FEW ? <div className="border-t px-4 py-2"><Button size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? "Tampilkan sedikit" : `Tampilkan semua (${number(rows.length)})`}</Button></div> : null}
      </>}
    </Section>
  )
}

const PAYOUT: Record<"paid" | "processing" | "failed", [Tone, string]> = { paid: ["ok", "Sudah cair"], processing: ["info", "Sedang diproses"], failed: ["bad", "Gagal cair"] }
function Cash({ data }: { data: FinanceReport }) {
  const { cash, sync } = data
  const latest = [...cash.payouts].sort((a, b) => b.at.localeCompare(a.at)).slice(0, FEW)
  // Never read means the sums below would be 0 only because nothing was loaded.
  const read = sync.lastOkAt !== null
  return (
    <Section title="Pencairan dana" description="Uang dari platform ke rekening Anda, sesuai data platform.">
      {!cash.available ? (
        <EmptyState icon={ReceiptIcon} title="Data pencairan belum tersedia">Toko yang dipilih belum menyediakan data biaya dan pencairan.</EmptyState>
      ) : !read ? (
        <EmptyState icon={ReceiptIcon} title={sync.state === "running" ? "Data pencairan sedang dimuat" : "Data pencairan belum pernah dimuat"} />
      ) : <>
        <dl className="grid divide-y @xl:grid-cols-3 @xl:divide-x @xl:divide-y-0">
          <CashFact name="Sudah cair" note="di periode ini">{rupiah(cash.paidOut)}</CashFact>
          <CashFact name="Sedang diproses" note="menuju rekening">{rupiah(cash.processing)}</CashFact>
          <CashFact name="Belum cair" note="masih ditahan platform sekarang">{rupiah(cash.unsettled)}</CashFact>
        </dl>
        <h3 className="border-t px-4 pt-3 pb-1 text-[13px] font-semibold text-soft-foreground">Pencairan terbaru</h3>
        {latest.length === 0 ? <p className="px-4 pb-4 text-[13px] text-muted-foreground">Belum ada pencairan di periode ini.</p> : (
          <ul className="divide-y">
            {latest.map((p) => (
              <li key={`${p.platform}:${p.shopId}:${p.payoutId}`} className="flex items-start gap-3 px-4 py-2.5 text-[13.5px]">
                <div className="min-w-0 flex-1"><span className="block font-medium break-words">{shopName(p)}</span><span className="block text-xs text-muted-foreground">{time(p.at)}</span></div>
                <div className="text-right"><span className="block font-semibold tabular-nums">{rupiah(p.amount)}</span><ToneBadge tone={PAYOUT[p.status][0]} className="mt-1">{PAYOUT[p.status][1]}</ToneBadge></div>
              </li>
            ))}
          </ul>
        )}
      </>}
    </Section>
  )
}

function CashFact({ name, note, children }: { name: string; note: string; children: ReactNode }) {
  return <div className="px-4 py-3"><dt className="text-xs text-muted-foreground">{name}, {note}</dt><dd className="mt-0.5 text-lg font-semibold">{children}</dd></div>
}

function Section({ title, description, action, children }: { title: string; description: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="@container min-w-0 overflow-hidden rounded-xl border bg-background">
      <div className="flex flex-wrap items-start gap-2 border-b px-4 py-3">
        <div className="min-w-0 flex-1 basis-56"><h2 className="font-semibold">{title}</h2><p className="mt-0.5 text-[13px] text-muted-foreground">{description}</p></div>
        {action}
      </div>
      {children}
    </section>
  )
}
