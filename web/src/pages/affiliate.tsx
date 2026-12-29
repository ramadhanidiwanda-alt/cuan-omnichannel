import type { ReactNode } from "react"
import { HandshakeIcon, InfoIcon, StoreIcon } from "lucide-react"
import { Link } from "react-router"

import { BarList, ChartCard, ColumnChart, Donut, foldParts, StatTile } from "@/components/charts"
import { changeRatio, ReportGrid, ReportState, TileGrid } from "@/components/reports/parts"
import { PeriodBar, usePeriod } from "@/components/reports/period"
import { steps } from "@/components/reports/steps"
import { ToneBadge } from "@/components/shared/badges"
import { ShopSwitch } from "@/components/shared/controls"
import { EmptyState, LoadError, LoadingRows, SyncButton, SyncProblem } from "@/components/shared/page"
import { ScopeHeading, SEPARATE_NOTE } from "@/components/shared/scope-heading"
import { PageHeader } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { post, shopApi } from "@/lib/api"
import { dayLabel, dayLabelLong, number, orderPath, percent, rupiah, rupiahShort, shopName, time } from "@/lib/format"
import { isRunning, useApi, useWrite } from "@/lib/queries"
import type { AffiliateReport } from "@/lib/reports"
import { useReportScope, type ReportScope } from "@/lib/report-scope"

const STATUS = { pending: ["info", "Berjalan"], completed: ["ok", "Selesai"], cancelled: ["bad", "Dibatalkan"] } as const
const NO_CREATOR = "Kreator tidak disebut"
const UNKNOWN = "Belum diketahui"
/** An amount no platform told is written as such, never as Rp0. */
const amount = (value: number | null | undefined) => (value === null || value === undefined ? UNKNOWN : rupiah(value))

export function AffiliatePage() {
  const period = usePeriod()
  const { shopsQuery, options, value, scopes, select } = useReportScope("affiliate")
  const two = scopes.length > 1
  const queryOf = (scope: ReportScope) => `${period.query}${scope.query ? `&${scope.query}` : ""}`
  return (
    <>
      <PageHeader title="Afiliasi" description={period.text} actions={<ShopSwitch label="Pilih toko" options={options} value={value} onChange={select} />} />
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pt-1 pb-10 md:px-8">
        {!shopsQuery.data ? (
          shopsQuery.error ? <div className="overflow-hidden rounded-xl border"><LoadError error={shopsQuery.error} retry={() => void shopsQuery.refetch()} /></div> : <LoadingRows />
        ) : scopes.length === 0 ? (
          <EmptyState icon={StoreIcon} title="Belum ada toko dengan data afiliasi" action={<Button asChild><Link to="/toko">Buka halaman Toko</Link></Button>}>
            Data afiliasi tersedia untuk Shopee dan TikTok Shop. Kalau tokonya sudah tersambung, sambungkan ulang di Cuan Insight (app.cuaninsight.com) supaya izin afiliasinya ikut, lalu muat ulang daftar toko.
          </EmptyState>
        ) : <>
          <PeriodBar period={period} />
          {two ? <p className="text-[13px] text-muted-foreground">{SEPARATE_NOTE}</p> : null}
          <div className="grid gap-y-10 *:min-w-0">
            {scopes.map((scope) => <section key={scope.key}>{two ? <ScopeHeading scope={scope} /> : null}<Side scope={scope} query={queryOf(scope)} /></section>)}
          </div>
        </>}
      </div>
    </>
  )
}

function Side({ scope, query }: { scope: ReportScope; query: string }) {
  const report = useApi<AffiliateReport>(`/api/reports/affiliate?${query}`, (d) => isRunning(d.sync), 300_000)
  const sync = useWrite(async () => {
    const answers = await Promise.all(scope.shops.map((s) => post(`${shopApi(s)}/affiliate/sync`)))
    return answers[0]!
  })
  return (
    <ReportState query={report}>
      {(data) => <>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="min-w-0 flex-1 basis-72 text-[13px] text-muted-foreground">Pesanan yang datang lewat kreator afiliasi, menurut tanggal pesanan dibuat. Yang dibatalkan tidak dihitung.</p>
          <SyncButton sync={data.sync} onSync={() => sync.mutate()} pending={sync.isPending} />
        </div>
        {data.sync.error ? <div className="overflow-hidden rounded-xl border"><SyncProblem sync={data.sync} what="Data afiliasi" /></div> : null}
        {data.dataFrom === null && data.rowCount === 0 ? (
          data.sync.error ? null : (
            <EmptyState icon={HandshakeIcon} title={isRunning(data.sync) ? "Data afiliasi sedang dimuat" : "Data afiliasi belum dimuat"}>
              {isRunning(data.sync) ? "Sampai 90 hari ke belakang dibaca satu kali, jadi ini bisa beberapa menit." : "Tekan Muat ulang untuk mengambilnya dari toko."}
            </EmptyState>
          )
        ) : <Figures data={data} />}
      </>}
    </ReportState>
  )
}

function Notes({ data }: { data: AffiliateReport }) {
  const notes: ReactNode[] = []
  if (data.dataFrom === null) notes.push("Pembacaan pertama belum selesai, jadi angka di bawah belum lengkap.")
  else if (data.dataFrom > data.period.from) notes.push(`Data lengkap baru ada sejak ${dayLabelLong(data.dataFrom)}. Hari sebelum itu belum diketahui, bukan nol.`)
  if (data.withoutAmount) notes.push(`${number(data.withoutAmount)} barang belum punya nilai penjualan atau komisi dari platform, jadi jumlahnya bisa lebih besar.`)
  if (data.otherCurrency) notes.push(`${number(data.otherCurrency)} barang memakai mata uang selain rupiah dan tidak dihitung.`)
  if (!notes.length) return null
  return (
    <ul aria-label="Kelengkapan data" className="space-y-2">
      {notes.map((note, i) => <li key={i} className="flex items-start gap-2.5 rounded-lg bg-warn-soft px-3 py-2 text-[13px] text-warn"><InfoIcon aria-hidden className="mt-0.5 size-4 shrink-0" /><span className="min-w-0">{note}</span></li>)}
    </ul>
  )
}

/** The largest creators, and the rest as one part, also those the server left out of its list. */
function creatorParts({ creators, creatorCount, sales }: AffiliateReport) {
  const parts = foldParts(creators.flatMap((c) => (c.sales === null ? [] : [{ key: c.creator ?? "\0none", name: c.creator ?? NO_CREATOR, value: c.sales }])))
  if (creatorCount <= creators.length) return parts
  const shown = parts.filter((p) => p.slot !== "rest")
  return [...shown, { key: "\0rest", name: `Lainnya (${number(creatorCount - shown.length)})`, value: (sales.value ?? 0) - shown.reduce((sum, p) => sum + p.value, 0), slot: "rest" as const }]
}

function Figures({ data }: { data: AffiliateReport }) {
  const { sales, orders, commission, days, creators, products } = data
  const group = steps(days.map((d) => d.date))
  // A day before the first complete one is not known, and that is not zero.
  const mask = (values: Array<number | null>) => group.sum(values.map((v, i) => (data.dataFrom !== null && days[i]!.date >= data.dataFrom ? v : null)))
  const perSales = mask(days.map((d) => d.sales))
  const perCommission = mask(days.map((d) => d.commission))
  const per = group.weekly ? "minggu" : "hari"
  const none = sales.value === null ? "Omzet afiliasi di periode ini belum diketahui." : "Belum ada penjualan lewat afiliasi di periode ini."
  const empty = sales.value !== null && sales.value > 0 ? null : none
  const open = (commission.value ?? 0) - commission.final
  const share = sales.value !== null && sales.value > 0 && commission.value !== null ? commission.value / sales.value : null
  const each = commission.value !== null && orders.value ? commission.value / orders.value : null
  const ratio = (c: { value: number | null; before: number | null }, upIsGood: boolean) => ({ ratio: changeRatio(c.value, c.before), upIsGood })
  return (
    <>
      <Notes data={data} />
      <TileGrid>
        <StatTile label="Omzet dari afiliasi" value={amount(sales.value)} change={ratio(sales, true)} />
        <StatTile label="Pesanan" value={orders.value === null ? UNKNOWN : number(orders.value)} change={ratio(orders, true)} note={data.cancelled ? `${number(data.cancelled)} lagi dibatalkan` : undefined} />
        <StatTile label="Komisi" value={amount(commission.value)} change={ratio(commission, false)} note={open > 0 ? `${rupiah(open)} masih perkiraan` : undefined} />
        <StatTile label="Komisi dari omzet" value={share !== null ? percent(share) : sales.value === null || commission.value === null ? UNKNOWN : "-"} note={each !== null ? `Rata-rata ${rupiah(each)} per pesanan` : undefined} />
      </TileGrid>
      <ReportGrid>
        <ChartCard
          className="lg:col-span-2" title={`Omzet afiliasi per ${per}`} description={group.weekly ? "Dijumlahkan per minggu mulai Senin. Minggu pertama dan terakhir bisa tidak penuh." : undefined} empty={empty}
          table={{ head: [group.weekly ? "Minggu" : "Tanggal", "Omzet", "Komisi"], numeric: [1, 2], rows: group.x.map((date, i) => [`${group.weekly ? "Mulai " : ""}${dayLabelLong(date)}`, amount(perSales[i]), amount(perCommission[i])]) }}
        >
          <ColumnChart label={`Omzet afiliasi per ${per}`} x={group.x} xLabel={dayLabel} series={[{ key: "sales", label: "Omzet", slot: 1, values: perSales }]} format={rupiah} axis={rupiahShort} height={240} />
        </ChartCard>
        <ChartCard
          title="Porsi omzet per kreator" description={data.creatorCount > creators.length ? `Tabelnya memuat ${number(creators.length)} kreator teratas dari ${number(data.creatorCount)}.` : undefined} empty={empty}
          table={{ head: ["Kreator", "Pesanan", "Barang", "Omzet", "Komisi"], numeric: [1, 2, 3, 4], rows: creators.map((c) => [c.creator ?? NO_CREATOR, number(c.orders), number(c.units), amount(c.sales), amount(c.commission)]) }}
        >
          <Donut label="Omzet per kreator" parts={creatorParts(data)} format={rupiah} center={{ value: rupiahShort(sales.value ?? 0), note: "omzet afiliasi" }} />
        </ChartCard>
        <ChartCard
          title="Omzet per produk" empty={empty}
          table={{ head: ["Produk", "Pesanan", "Barang", "Omzet", "Komisi"], numeric: [1, 2, 3, 4], rows: products.map((p) => [p.name ?? `Produk ${p.productId}`, number(p.orders), number(p.units), amount(p.sales), amount(p.commission)]) }}
        >
          <BarList label="Omzet afiliasi per produk" format={rupiah} rows={products.filter((p) => p.sales !== null).slice(0, 6).map((p) => ({
            key: `${p.platform}:${p.shopId}:${p.productId}`, name: p.name ?? `Produk ${p.productId}`, value: p.sales ?? 0, note: `${number(p.units)} barang · komisi ${p.commission === null ? "belum diketahui" : rupiah(p.commission)}`,
          }))} />
        </ChartCard>
      </ReportGrid>
      <Orders data={data} />
    </>
  )
}

function Orders({ data: { orders, rows, rowCount, shopsWithout } }: { data: AffiliateReport }) {
  return (
    <section aria-label="Pesanan afiliasi" className="rounded-xl border bg-card">
      <header className="px-5 pt-5 pb-3">
        <h2 className="text-base font-semibold">Pesanan afiliasi</h2>
        <p className="text-[13px] text-muted-foreground">{rowCount > rows.length ? `${number(rows.length)} terbaru dari ${number(rowCount)}. ` : ""}Komisi “perkiraan” masih bisa berubah sampai platform menyelesaikannya.</p>
      </header>
      {rows.length === 0 ? <p className="border-t px-5 py-8 text-center text-[13px] text-muted-foreground">{orders.value === null ? "Pesanan afiliasi di periode ini belum diketahui." : "Belum ada pesanan lewat afiliasi di periode ini."}</p> : (
        <Table className="min-w-190 border-t text-[13px]">
          <TableHeader>
            <TableRow>{["Pesanan", "Barang", "Kreator", "Omzet", "Komisi", "Keadaan"].map((h, i) => <TableHead key={h} className={i === 0 ? "pl-5" : i === 3 || i === 4 ? "text-right" : undefined}>{h}</TableHead>)}</TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={i}>
                <TableCell className="pl-5 align-top">
                  {r.known ? <Link className="font-medium text-primary hover:underline" to={orderPath(r, r.orderId)}>{r.orderId}</Link> : <span className="font-medium">{r.orderId}</span>}
                  <span className="block text-xs text-muted-foreground">{time(r.createdAt)}</span>
                </TableCell>
                <TableCell className="max-w-72 align-top break-words whitespace-normal"><span className="tabular-nums">{number(r.quantity)}×</span> {r.name ?? `Produk ${r.productId}`}</TableCell>
                <TableCell className="max-w-44 align-top break-words whitespace-normal">{r.creator ?? <span className="text-muted-foreground">Tidak disebut</span>}</TableCell>
                <TableCell className="text-right align-top tabular-nums">{r.sales === null ? <span className="text-muted-foreground">Belum diketahui</span> : rupiah(r.sales)}</TableCell>
                <TableCell className="text-right align-top tabular-nums">
                  {r.commission === null ? <span className="text-muted-foreground">Belum diketahui</span> : rupiah(r.commission)}
                  {r.commission !== null && r.status !== "cancelled" ? <span className="block text-xs text-muted-foreground">{r.final ? "Pasti" : "Perkiraan"}</span> : null}
                </TableCell>
                <TableCell className="align-top"><ToneBadge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</ToneBadge></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {shopsWithout.length ? <p className="border-t px-5 py-3 text-[13px] text-muted-foreground">{shopsWithout.map(shopName).join(", ")} tidak memberi data afiliasi, jadi tidak termasuk.</p> : null}
    </section>
  )
}
