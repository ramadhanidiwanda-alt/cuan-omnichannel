import { useEffect, useRef } from "react"
import { StoreIcon } from "lucide-react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"

import { CostsTab } from "@/components/reports/costs"
import { FinanceTab } from "@/components/reports/finance"
import { OperationsTab } from "@/components/reports/operations"
import { OverviewTab } from "@/components/reports/overview"
import { PeriodBar, usePeriod } from "@/components/reports/period"
import { SalesTab } from "@/components/reports/sales"
import { StockTab } from "@/components/reports/stock"
import { ShopSwitch } from "@/components/shared/controls"
import { EmptyState, LoadError, LoadingRows } from "@/components/shared/page"
import { ScopeHeading, SEPARATE_NOTE } from "@/components/shared/scope-heading"
import { FilterTabs, PageHeader } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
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

export function ReportsPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const wanted = useParams().tab
  const { value: tab, Tab } = TABS.find((t) => t.value === wanted) ?? TABS[0]
  const { shopsQuery, options, value: shop, scopes, select } = useReportScope()

  const period = usePeriod()

  // On a phone the tabs scroll sideways; the open one must be in view.
  const tabs = useRef<HTMLDivElement>(null)
  useEffect(() => { tabs.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({ inline: "center", block: "nearest" }) }, [tab])

  const queryOf = (scope: ReportScope) => `${period.query}${scope.query ? `&${scope.query}` : ""}`
  const two = scopes.length > 1

  return (
    <>
      <PageHeader title="Laporan" description={tab === "biaya" ? "Harga modal, pengeluaran dan potongan toko untuk menghitung laba" : period.text}
        actions={tab === "biaya" ? null : <ShopSwitch label="Pilih toko" options={options} value={shop} onChange={select} />} />
      <div ref={tabs} className="shrink-0">
        <FilterTabs label="Bagian laporan" value={tab} onChange={(value) => navigate({ pathname: `/laporan/${value}`, search: params.toString() })} tabs={TABS.map(({ value, label }) => ({ value, label }))} />
      </div>
      {/* A new tab starts at the top. */}
      <div key={tab} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pt-4 pb-10 md:px-8">
        {tab === "biaya" ? <CostsTab /> : <>
          <PeriodBar period={period} />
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
