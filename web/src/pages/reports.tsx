import { useEffect, useRef, useState } from "react"
import { useNavigate, useParams, useSearchParams } from "react-router"

import { CostsTab } from "@/components/reports/costs"
import { FinanceTab } from "@/components/reports/finance"
import { OperationsTab } from "@/components/reports/operations"
import { OverviewTab } from "@/components/reports/overview"
import { SalesTab } from "@/components/reports/sales"
import { StockTab } from "@/components/reports/stock"
import { FilterTabs, PageHeader } from "@/components/shared/workspace"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { addDays, dayLabelLong, PLATFORM, shopKey, shopName, wibToday } from "@/lib/format"
import { useShops } from "@/lib/queries"

const TABS = [
  { value: "ringkasan", label: "Ringkasan", Tab: OverviewTab },
  { value: "penjualan", label: "Penjualan", Tab: SalesTab },
  { value: "keuangan", label: "Keuangan", Tab: FinanceTab },
  { value: "biaya", label: "Biaya", Tab: CostsTab },
  { value: "stok", label: "Stok", Tab: StockTab },
  { value: "operasional", label: "Operasional", Tab: OperationsTab },
] as const

const PERIODS = [["7", "7 hari"], ["30", "30 hari"], ["90", "90 hari"], ["bulan-ini", "Bulan ini"], ["bulan-lalu", "Bulan lalu"], ["atur", "Atur sendiri"]] as const
type PeriodKey = (typeof PERIODS)[number][0]
interface Range { from: string; to: string }

/** The server reads at most this many days at once. */
const MAX_DAYS = 366

function problem({ from, to }: Range): string | null {
  const real = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= "2015-01-01" && !Number.isNaN(Date.parse(d)) && addDays(d, 0) === d
  if (!real(from) || !real(to)) return "Isi kedua tanggalnya dulu."
  if (from > to) return "Tanggal mulai harus sebelum tanggal akhir."
  if (to > wibToday()) return "Tanggal akhir paling jauh hari ini."
  if (addDays(from, MAX_DAYS - 1) < to) return `Paling panjang ${MAX_DAYS} hari sekaligus.`
  return null
}

function rangeOf(period: PeriodKey, custom: Range): Range {
  const today = wibToday()
  const month = `${today.slice(0, 7)}-01`
  if (period === "bulan-ini") return { from: month, to: today }
  if (period === "bulan-lalu") {
    const to = addDays(month, -1)
    return { from: `${to.slice(0, 7)}-01`, to }
  }
  if (period === "atur" && problem(custom) === null) return custom
  return { from: addDays(today, 1 - (period === "7" ? 7 : period === "90" ? 90 : 30)), to: today }
}

/** Two dates that count only once they make sense, because a date field reports half-typed years too. */
function CustomDates({ range, onChange }: { range: Range; onChange: (range: Range) => void }) {
  const [draft, setDraft] = useState(range)
  const wrong = problem(draft)
  const edit = (next: Range) => {
    setDraft(next)
    if (problem(next) === null) onChange(next)
  }
  // Side by side on most phones, below each other on the narrowest.
  const field = "min-w-0 max-sm:flex-1 max-sm:basis-36 sm:w-38"
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px] max-sm:w-full">
      <Input type="date" aria-label="Dari tanggal" className={field} value={draft.from} max={wibToday()} aria-invalid={wrong !== null} onChange={(e) => edit({ ...draft, from: e.target.value })} />
      <span aria-hidden className="max-[359px]:hidden">–</span>
      <Input type="date" aria-label="Sampai tanggal" className={field} value={draft.to} max={wibToday()} aria-invalid={wrong !== null} onChange={(e) => edit({ ...draft, to: e.target.value })} />
      {wrong ? <p role="alert" className="text-[#a8201a]">{wrong} Laporan masih memakai tanggal sebelumnya.</p> : null}
    </div>
  )
}

type ShopLike = Parameters<typeof shopKey>[0]
/** What can be read together: Shopee data is never shown mixed with other platforms (the server refuses it too). */
function shopGroups(shops: ShopLike[], separate: boolean) {
  const shopee = shops.filter((s) => s.platform === "shopee").length
  const other = shops.length - shopee
  if (!separate) return shops.length > 1 ? [{ value: "", label: "Semua toko" }] : []
  return [...(other > 1 ? [{ value: "other", label: "Semua selain Shopee" }] : []), ...(shopee > 1 ? [{ value: "shopee", label: "Semua toko Shopee" }] : [])]
}

export function ReportsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const wanted = useParams().tab
  const { value: tab, Tab } = TABS.find((t) => t.value === wanted) ?? TABS[0]
  const shopsQuery = useShops()
  const connected = shopsQuery.data?.shops ?? []
  const shops = connected.filter((s) => s.caps.includes("orders"))

  const period = PERIODS.find(([key]) => key === params.get("periode"))?.[0] ?? "30"
  const range = rangeOf(period, { from: params.get("dari") ?? "", to: params.get("sampai") ?? "" })
  const picked = params.get("toko")
  // Counted over every connected shop, like the server does.
  const separate = connected.some((s) => s.platform === "shopee") && connected.some((s) => s.platform !== "shopee")
  const groups = shopGroups(shops, separate)
  // Until the shop list is here, trust the address. A choice that is gone falls back to the first one.
  const choices = [...groups.map((g) => g.value), ...shops.map(shopKey)]
  const shop = picked !== null && (!shopsQuery.data || choices.includes(picked)) ? picked : choices[0] ?? (separate ? "other" : "")
  const ready = Boolean(shopsQuery.data) || shopsQuery.isError || picked !== null

  // On a phone the tabs scroll sideways; the open one must be in view.
  const tabs = useRef<HTMLDivElement>(null)
  useEffect(() => { tabs.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({ inline: "center", block: "nearest" }) }, [tab])

  const change = (next: Record<string, string | null>) => {
    const out = new URLSearchParams(params)
    for (const [key, value] of Object.entries(next)) if (value === null) out.delete(key); else out.set(key, value)
    setParams(out, { replace: true })
  }
  const setPeriod = (key: PeriodKey) => change(key === "atur" ? { periode: key, dari: range.from, sampai: range.to } : { periode: key, dari: null, sampai: null })

  const query = `from=${range.from}&to=${range.to}${shop ? `&${shop.includes(":") ? "shop" : "group"}=${encodeURIComponent(shop)}` : ""}`
  const search = params.toString()

  return (
    <>
      <PageHeader title="Laporan" description={tab === "biaya" ? "Harga modal, pengeluaran dan potongan toko untuk menghitung laba" : `${dayLabelLong(range.from)} sampai ${dayLabelLong(range.to)} (WIB)`} />
      <div ref={tabs} className="shrink-0">
        <FilterTabs label="Bagian laporan" value={tab} onChange={(value) => navigate({ pathname: `/laporan/${value}`, search })} tabs={TABS.map(({ value, label }) => ({ value, label }))} />
      </div>
      {tab === "biaya" ? null : (
        <div role="group" aria-label="Saringan laporan" className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-background px-4 py-2.5 md:px-5">
          <NativeSelect aria-label="Periode" className="max-sm:min-w-0 max-sm:flex-1" value={period} onChange={(e) => setPeriod(e.target.value as PeriodKey)}>
            {PERIODS.map(([key, label]) => <NativeSelectOption key={key} value={key}>{label}</NativeSelectOption>)}
          </NativeSelect>
          {period === "atur" ? <CustomDates range={range} onChange={({ from, to }) => change({ dari: from, sampai: to })} /> : null}
          <NativeSelect aria-label="Toko" className="max-w-52 max-sm:min-w-0 max-sm:flex-1" value={shop} onChange={(e) => change({ toko: e.target.value || null })}>
            {groups.map((g) => <NativeSelectOption key={g.value} value={g.value}>{g.label}</NativeSelectOption>)}
            {shop && !shopsQuery.data ? <NativeSelectOption value={shop}>Toko pilihan</NativeSelectOption> : null}
            {shops.map((s) => <NativeSelectOption key={shopKey(s)} value={shopKey(s)}>{s.name ? `${s.name} (${PLATFORM[s.platform]})` : shopName(s)}</NativeSelectOption>)}
          </NativeSelect>
          {separate ? <p className="text-[13px] text-muted-foreground max-sm:basis-full">Data Shopee ditampilkan terpisah dari platform lain.</p> : null}
        </div>
      )}
      {/* A new tab starts at the top. */}
      <div key={tab} className="min-h-0 flex-1 overflow-y-auto p-4 md:p-5"><div className="mx-auto max-w-6xl space-y-4">{ready ? <Tab query={query} /> : null}</div></div>
    </>
  )
}
