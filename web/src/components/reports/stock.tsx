import { useCallback, useState } from "react"
import { BoxesIcon } from "lucide-react"
import { Link } from "react-router"

import { BarList, ChartCard, Donut, StatTile, type Slot } from "@/components/charts"
import { QualityNote, ReportState, TileGrid, useTabLink } from "@/components/reports/parts"
import { ToneBadge, type Tone } from "@/components/shared/badges"
import { Pager, SearchBox } from "@/components/shared/controls"
import { EmptyState } from "@/components/shared/page"
import { CELL, FilterTabs, HEAD, ROW_HIT, Strip } from "@/components/shared/workspace"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ago, number, rupiah, rupiahShort } from "@/lib/format"
import type { StockReport } from "@/lib/reports"
import { useReport } from "@/lib/use-report"
import { cn } from "@/lib/utils"

type Sku = StockReport["skus"][number]
type Group = Sku["group"]
const GROUP: Record<Group, { label: string; tone: Tone }> = {
  out: { label: "Habis", tone: "bad" }, soon: { label: "Akan habis", tone: "warn" },
  ok: { label: "Cukup", tone: "ok" }, idle: { label: "Tidak bergerak", tone: "neutral" },
}
/** Whose sales the page counts, when Shopee and other platforms are both connected. */
const PART = {
  shopee: { from: "semua toko Shopee", at: "di Shopee" }, other: { from: "semua toko selain Shopee", at: "di luar Shopee" },
} as const
const GROUP_SLOT: Record<Group, Slot> = { out: "bad", soon: 2, ok: 1, idle: "rest" }
const GROUPS = Object.keys(GROUP) as Group[]
const PAGE = 50
/** Bars of more days than this would only make the short ones hard to see. */
const LONG = 60
/** Restock advice aims at this many days of sales. */
const TARGET = 30

export function StockTab({ query }: { query: string }) {
  const report = useReport<StockReport>("stock", query)
  const oneShop = Boolean(new URLSearchParams(query).get("shop"))
  return <ReportState query={report} needsOrders={false}>{(data) => <Stock data={data} oneShop={oneShop} />}</ReportState>
}

function Stock({ data, oneShop }: { data: StockReport; oneShop: boolean }) {
  const link = useTabLink()
  const valued = data.skus.filter((s) => s.value !== null && s.value > 0).sort((a, b) => b.value! - a.value!)
  const running = data.skus.filter((s) => s.daysLeft !== null).sort((a, b) => a.daysLeft! - b.daysLeft!).slice(0, 8)
  const valueKnown = valued.length > 0 || data.skusWithoutCost === 0
  if (data.skus.length === 0) {
    return <div className="rounded-xl border bg-background"><EmptyState icon={BoxesIcon} title="Belum ada SKU">Tambah SKU di halaman Stok supaya laporannya terisi.</EmptyState></div>
  }
  return (
    <div className="space-y-5">
      {data.part || oneShop ? (
        <div className="overflow-hidden rounded-lg border *:border-b-0">
          <Strip tone="neutral">
            {data.part
              ? `Stok dipakai bersama semua toko, tetapi yang dihitung terjual di sini hanya dari ${PART[data.part].from}. Stok bisa habis lebih cepat dari perkiraan.`
              : "Stok dipakai bersama, jadi halaman ini menghitung penjualan semua toko."}
          </Strip>
        </div>
      ) : null}
      <QualityNote quality={data.quality} from={data.period.from} />
      <TileGrid>
        <StatTile label="Nilai stok" value={valueKnown ? rupiah(data.value) : "Belum diketahui"} href={data.skusWithoutCost ? link("biaya") : undefined}
          note={data.skusWithoutCost ? `${number(data.skusWithoutCost)} SKU belum punya modal${valueKnown ? ", belum ikut dihitung" : ""}` : `${number(data.units)} barang, dihitung dari modal`} />
        <StatTile label="Habis" value={`${number(data.groups.out)} SKU`} note="tidak bisa dijual sekarang" />
        <StatTile label="Akan habis" value={`${number(data.groups.soon)} SKU`} note="perkiraan 14 hari atau kurang" />
        <StatTile label="Tidak bergerak" value={`${number(data.groups.idle)} SKU`} note={`tidak terjual ${data.part ? `${PART[data.part].at} ` : ""}dalam ${number(data.period.days)} hari`} />
      </TileGrid>
      <div className="grid gap-5 lg:grid-cols-2 *:min-w-0">
        <ChartCard title="Keadaan stok" description="Jumlah SKU di tiap kelompok."
          table={{ head: ["Kelompok", "SKU"], numeric: [1], rows: GROUPS.map((g) => [GROUP[g].label, number(data.groups[g])]) }}>
          <Donut label="Jumlah SKU per kelompok" format={number} parts={GROUPS.map((g) => ({ key: g, name: GROUP[g].label, value: data.groups[g], slot: GROUP_SLOT[g] }))} center={{ value: number(data.skus.length), note: "SKU" }} />
        </ChartCard>
        <ChartCard title="Kapan stok habis" description={`Sisa hari kalau lakunya sama seperti periode ini${data.part ? `, dari penjualan ${PART[data.part].at}` : ""}.`}
          empty={running.length ? null : "Belum ada SKU yang terjual di periode ini, jadi belum bisa diperkirakan."}
          table={{ head: ["SKU", "Sisa hari"], numeric: [1], rows: running.map((s) => [s.sku, s.sellable === 0 ? "Habis" : number(Math.floor(s.daysLeft!))]) }}>
          <BarList label="Sisa hari stok per SKU" format={number}
            rows={running.map((s) => ({ key: String(s.id), name: s.name, title: s.sku, value: Math.min(s.daysLeft!, LONG), slot: s.sellable === 0 || s.daysLeft! <= 7 ? "bad" : GROUP_SLOT[s.group], text: s.sellable === 0 ? "Habis" : s.daysLeft! < 1 ? "< 1 hari" : s.daysLeft! > LONG ? `> ${LONG} hari` : `${number(Math.floor(s.daysLeft!))} hari` }))} />
        </ChartCard>
        <ChartCard className="lg:col-span-2" title="Modal tertanam terbesar" description="SKU dengan nilai stok tertinggi. Stok dikali modal."
          empty={valued.length ? null : "Belum diketahui. Isi modal per SKU di halaman Biaya."}
          table={{ head: ["SKU", "Nilai stok"], numeric: [1], rows: valued.slice(0, 8).map((s) => [s.sku, rupiah(s.value!)]) }}>
          <BarList label="Nilai stok per SKU" format={rupiahShort}
            rows={valued.slice(0, 8).map((s) => ({ key: String(s.id), name: s.sku, title: s.name, value: s.value!, note: s.group === "idle" ? "tidak bergerak" : undefined }))} />
        </ChartCard>
      </div>
      <StockList data={data} />
    </div>
  )
}

/** Soonest gone first. Without sales there is no estimate, so those come last, sold out ones before the rest. */
const bySoonest = (a: Sku, b: Sku) =>
  (a.daysLeft ?? Number.MAX_VALUE) - (b.daysLeft ?? Number.MAX_VALUE) || Number(b.group === "out") - Number(a.group === "out") || a.sku.localeCompare(b.sku, "id")

function StockList({ data }: { data: StockReport }) {
  const [group, setGroup] = useState<Group | "all">("all")
  const [q, setQ] = useState("")
  const [page, setPage] = useState(1)
  const search = useCallback((text: string) => { setQ(text); setPage(1) }, [])
  const needle = q.trim().toLowerCase()
  const rows = data.skus.filter((s) => (group === "all" || s.group === group) && `${s.sku} ${s.name}`.toLowerCase().includes(needle)).sort(bySoonest)
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / PAGE)))
  return (
    <section aria-label="Perkiraan stok per SKU" className="@container min-w-0 overflow-hidden rounded-xl border bg-background">
      <div className="border-b px-4 py-3">
        <h2 className="font-semibold">Perkiraan stok per SKU</h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground">Dihitung dari rata-rata penjualan {number(data.period.days)} hari di periode ini. Penjualan bisa berubah, jadi ini perkiraan.</p>
      </div>
      <FilterTabs label="Kelompok stok" value={group} onChange={(g) => { setGroup(g); setPage(1) }}
        tabs={[{ value: "all", label: "Semua", count: data.skus.length }, ...GROUPS.map((g) => ({ value: g, label: GROUP[g].label, count: data.groups[g] }))]} />
      <div className="border-b px-4 py-2.5"><SearchBox value={q} onSearch={search} placeholder="Cari SKU atau nama" /></div>
      {rows.length === 0 ? <EmptyState icon={BoxesIcon} title={needle ? "Tidak ada SKU yang cocok" : "Tidak ada SKU di kelompok ini"} /> : (
        <Table className="table-fixed text-[13.5px]">
          <TableHeader>
            <TableRow>
              <TableHead className={cn(HEAD, "pl-4")}>SKU</TableHead>
              <TableHead className={cn(HEAD, "hidden w-20 text-right @2xl:table-cell")}>Dijual</TableHead>
              <TableHead className={cn(HEAD, "hidden w-24 text-right @2xl:table-cell")}>Terjual</TableHead>
              <TableHead className={cn(HEAD, "hidden w-32 text-right @2xl:table-cell")}>Nilai stok</TableHead>
              <TableHead className={cn(HEAD, "w-34 pr-4 text-right @2xl:w-44 @2xl:pr-2.5")}>Perkiraan habis</TableHead>
              <TableHead className={cn(HEAD, "hidden w-56 pr-4 @2xl:table-cell")}>Saran</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice((current - 1) * PAGE, current * PAGE).map((s) => (
              <TableRow key={s.id} className="relative">
                <TableCell className={cn(CELL, "pl-4")}>
                  <Link to={`/stok?sku=${s.id}`} className={cn(ROW_HIT, "font-mono text-[12.5px] tracking-tight break-all")}>{s.sku}</Link>
                  <span className="block text-xs break-words text-muted-foreground">{s.name}</span>
                  <span className="block text-xs text-muted-foreground tabular-nums @2xl:hidden">Bisa dijual {number(s.sellable)}, terjual {number(s.sold)}</span>
                  <span className="mt-0.5 block text-xs @2xl:hidden">{hint(s, data.part)}</span>
                </TableCell>
                <TableCell className={cn(CELL, "hidden text-right tabular-nums @2xl:table-cell")}>{number(s.sellable)}</TableCell>
                <TableCell className={cn(CELL, "hidden text-right tabular-nums @2xl:table-cell")}>{number(s.sold)}</TableCell>
                <TableCell className={cn(CELL, "hidden text-right tabular-nums @2xl:table-cell")}>{s.value !== null ? rupiah(s.value) : s.quantity > 0 ? <span className="text-xs text-muted-foreground">Belum diketahui</span> : "-"}</TableCell>
                <TableCell className={cn(CELL, "pr-4 text-right @2xl:pr-2.5")}>
                  <ToneBadge tone={GROUP[s.group].tone}>{GROUP[s.group].label}</ToneBadge>
                  <span className="mt-1 block text-xs text-muted-foreground tabular-nums">{left(s)}</span>
                </TableCell>
                <TableCell className={cn(CELL, "hidden pr-4 text-[13px] @2xl:table-cell")}>{hint(s, data.part)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pager inCard page={current} pageSize={PAGE} total={rows.length} onPage={setPage} />
    </section>
  )
}

function left(s: Sku): string {
  if (s.group === "out") return s.lastSoldAt ? `terakhir laku ${ago(s.lastSoldAt)}` : ""
  if (s.daysLeft === null) return "belum bisa diperkirakan"
  if (s.daysLeft < 1) return "kurang dari 1 hari lagi"
  return s.daysLeft > 365 ? "lebih dari 1 tahun lagi" : `sekitar ${number(Math.floor(s.daysLeft))} hari lagi`
}

function hint(s: Sku, part: StockReport["part"]): string {
  const need = Math.ceil(s.perDay * TARGET - s.sellable)
  if ((s.group === "out" || s.group === "soon") && need > 0) return `Tambah sekitar ${number(need)} supaya cukup ${TARGET} hari${part ? ` untuk penjualan ${PART[part].at}` : ""}.`
  // Sales of the other side are not in these numbers, so they cannot say "stop buying".
  if (part && (s.group === "out" || s.group === "idle")) {
    return s.lastSoldAt ? `Terakhir laku ${PART[part].at} ${ago(s.lastSoldAt)}. Cek juga penjualan toko lain.` : `Belum pernah tercatat laku ${PART[part].at}. Cek juga penjualan toko lain.`
  }
  if (part && s.group === "ok") return `Cukup untuk penjualan ${PART[part].at}.`
  if (s.group === "out") return "Tidak terjual di periode ini. Isi lagi hanya bila masih dijual."
  if (s.group === "idle") return s.lastSoldAt ? `Terakhir laku ${ago(s.lastSoldAt)}. Tahan dulu belanjanya.` : "Belum pernah tercatat laku. Tahan dulu belanjanya."
  return "Belum perlu ditambah."
}
