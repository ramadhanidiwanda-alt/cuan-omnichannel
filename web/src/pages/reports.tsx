import { useEffect, useRef, useState } from "react"
import { StoreIcon } from "lucide-react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"

import { CostsTab } from "@/components/reports/costs"
import { FinanceTab } from "@/components/reports/finance"
import { OperationsTab } from "@/components/reports/operations"
import { OverviewTab } from "@/components/reports/overview"
import { SalesTab } from "@/components/reports/sales"
import { StockTab } from "@/components/reports/stock"
import { Segments, ShopSwitch } from "@/components/shared/controls"
import { EmptyState, LoadError, LoadingRows } from "@/components/shared/page"
import { ScopeHeading, SEPARATE_NOTE } from "@/components/shared/scope-heading"
import { FilterTabs, PageHeader } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { addDays, dayLabel, dayLabelLong, wibToday } from "@/lib/format"
import { useReportScope, type ReportScope } from "@/lib/report-scope"
import { cn } from "@/lib/utils"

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

/** Two dates, always in view. They count only once they make sense, because a date field reports half-typed years too. */
function CustomDates({ range, onChange }: { range: Range; onChange: (range: Range) => void }) {
  const [draft, setDraft] = useState(range)
  // Another period was chosen outside this field: show its dates.
  const [seen, setSeen] = useState(range)
  if (seen.from !== range.from || seen.to !== range.to) {
    setSeen(range)
    setDraft(range)
  }
  const wrong = problem(draft)
  const edit = (next: Range) => {
    setDraft(next)
    if (problem(next) === null) onChange(next)
  }
  const field = "bg-background sm:w-38"
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm max-sm:w-full sm:px-2">
      <label className="flex items-center gap-2 max-sm:flex-1 max-sm:basis-36 max-sm:flex-col max-sm:items-start max-sm:gap-1">Dari
        <Input type="date" className={field} value={draft.from} max={wibToday()} aria-invalid={wrong !== null} onChange={(e) => edit({ ...draft, from: e.target.value })} /></label>
      <label className="flex items-center gap-2 max-sm:flex-1 max-sm:basis-36 max-sm:flex-col max-sm:items-start max-sm:gap-1">sampai
        <Input type="date" className={field} value={draft.to} max={wibToday()} aria-invalid={wrong !== null} onChange={(e) => edit({ ...draft, to: e.target.value })} /></label>
      {wrong ? <p role="alert" className="text-[13px] text-bad">{wrong} Laporan masih memakai tanggal sebelumnya.</p> : null}
    </div>
  )
}

export function ReportsPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const wanted = useParams().tab
  const { value: tab, Tab } = TABS.find((t) => t.value === wanted) ?? TABS[0]
  const { shopsQuery, options, value: shop, scopes, select } = useReportScope()

  const period = PERIODS.find(([key]) => key === params.get("periode"))?.[0] ?? "30"
  const range = rangeOf(period, { from: params.get("dari") ?? "", to: params.get("sampai") ?? "" })
  const days = Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000) + 1

  // On a phone the tabs scroll sideways; the open one must be in view.
  const tabs = useRef<HTMLDivElement>(null)
  useEffect(() => { tabs.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({ inline: "center", block: "nearest" }) }, [tab])

  const change = (next: Record<string, string | null>) => {
    const out = new URLSearchParams(params)
    for (const [key, value] of Object.entries(next)) if (value === null) out.delete(key); else out.set(key, value)
    setParams(out, { replace: true })
  }
  const queryOf = (scope: ReportScope) => `from=${range.from}&to=${range.to}${scope.query ? `&${scope.query}` : ""}`
  const two = scopes.length > 1

  return (
    <>
      <PageHeader title="Laporan" description={tab === "biaya" ? "Harga modal, pengeluaran dan potongan toko untuk menghitung laba" : `${dayLabelLong(range.from)} sampai ${dayLabelLong(range.to)} (WIB)`}
        actions={tab === "biaya" ? null : <ShopSwitch label="Pilih toko" options={options} value={shop} onChange={select} />} />
      <div ref={tabs} className="shrink-0">
        <FilterTabs label="Bagian laporan" value={tab} onChange={(value) => navigate({ pathname: `/laporan/${value}`, search: params.toString() })} tabs={TABS.map(({ value, label }) => ({ value, label }))} />
      </div>
      {/* A new tab starts at the top. */}
      <div key={tab} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pt-4 pb-10 md:px-8">
        {tab === "biaya" ? <CostsTab /> : <>
          <div role="group" aria-label="Periode laporan" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-muted p-1 pr-4 max-sm:p-3">
            <Segments label="Periode" className="p-0 sm:p-1" value={period} onChange={(key) => change({ periode: key, dari: null, sampai: null })}
              options={PERIODS.filter(([key]) => key !== "atur").map(([value, label]) => ({ value, label }))} />
            <CustomDates range={range} onChange={({ from, to }) => change({ periode: "atur", dari: from, sampai: to })} />
            <p className="text-[13px] text-muted-foreground sm:px-2 sm:py-1">Dibanding {dayLabel(addDays(range.from, -days))} sampai {dayLabel(addDays(range.from, -1))}</p>
          </div>
          {!shopsQuery.data ? (
            shopsQuery.error ? <div className="overflow-hidden rounded-xl border"><LoadError error={shopsQuery.error} retry={() => void shopsQuery.refetch()} /></div> : <LoadingRows />
          ) : scopes.length === 0 ? (
            <EmptyState icon={StoreIcon} title="Belum ada toko yang pesanannya bisa dibaca" action={<Button asChild><Link to="/toko">Buka halaman Toko</Link></Button>} />
          ) : two ? <>
            <p className="text-[13px] text-muted-foreground">{SEPARATE_NOTE}</p>
            <div className={cn("grid gap-x-5 gap-y-10 *:min-w-0", tab === "ringkasan" && "xl:grid-cols-2")}>
              {scopes.map((scope) => <section key={scope.key}><ScopeHeading scope={scope} /><Tab query={queryOf(scope)} half={tab === "ringkasan"} /></section>)}
            </div>
          </> : <Tab key={scopes[0]!.key} query={queryOf(scopes[0]!)} />}
        </>}
      </div>
    </>
  )
}
