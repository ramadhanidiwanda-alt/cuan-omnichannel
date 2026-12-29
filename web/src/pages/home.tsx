import { lazy, Suspense } from "react"
import { RefreshCwIcon, StoreIcon } from "lucide-react"

import { DeadlineGrid } from "@/components/home/deadline-grid"
import { HomeCard } from "@/components/home/home-card"
import { LowStock } from "@/components/home/low-stock"
import { SetupChecklist } from "@/components/home/setup-checklist"
import { TaskList } from "@/components/home/task-list"
import { NearestOrders } from "@/components/orders/nearest-orders"
import { OrdersNotAllowed } from "@/components/orders/orders-not-allowed"
import { ShopSwitch } from "@/components/shared/controls"
import { EmptyState, LoadError, LoadingRows, SyncProblem } from "@/components/shared/page"
import { ScopeHeading, SEPARATE_NOTE } from "@/components/shared/scope-heading"
import { PageHeader } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { post, type HomeData } from "@/lib/api"
import { today } from "@/lib/format"
import { isRunning, useHome, useSession, useWrite } from "@/lib/queries"
import { useReportScope } from "@/lib/report-scope"
import { cn } from "@/lib/utils"

// The charts load after the page itself, so the orders to ship are never waiting for them.
const SalesOverview = lazy(() => import("@/components/home/sales-overview"))

export function HomePage() {
  const home = useHome()
  const { options, value, scopes, select } = useReportScope()
  const refresh = useWrite(() => post("/api/shops/refresh"))
  const data = home.data
  const loadingShops = refresh.isPending || isRunning(data?.shopsSync)
  return (
    <>
      <PageHeader title="Beranda" description={today()} actions={<ShopSwitch label="Pilih toko" options={options} value={value} onChange={select} />} />
      {home.error ? <LoadError error={home.error} retry={() => void home.refetch()} /> : null}
      {data ? <SyncProblem sync={data.shopsSync} what="Daftar toko" /> : null}
      {!data ? (home.error ? null : <LoadingRows />) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-8 md:px-8">
          {data.shops.length ? <Content data={data} scopes={scopes} /> : (
            <EmptyState
              icon={StoreIcon}
              title={loadingShops ? "Sedang memuat toko" : data.shopsSync.error ? "Daftar toko belum termuat" : "Belum ada toko"}
              action={<Button onClick={() => refresh.mutate()} disabled={loadingShops}>{loadingShops ? <Spinner /> : <RefreshCwIcon />} Muat toko</Button>}
            >
              Toko yang sudah tersambung di Cuan Insight dimuat otomatis. Kalau belum muncul, tekan Muat toko.
            </EmptyState>
          )}
        </div>
      )}
    </>
  )
}

const COLUMN = "max-lg:contents lg:flex lg:min-w-0 lg:flex-col lg:gap-5"

function Content({ data, scopes }: { data: HomeData; scopes: ReturnType<typeof useReportScope>["scopes"] }) {
  const sendOn = useSession().data?.sendOn ?? false
  const orderShops = data.shops.filter((s) => s.caps.includes("orders"))
  const one = scopes.length === 1 && scopes[0]!.shops.length === 1 ? scopes[0]!.shops[0]! : null
  const two = scopes.length > 1
  const wait = <Skeleton className="h-96 rounded-xl border bg-card" />
  const tasks = <TaskList data={data} sendOn={sendOn} className="max-lg:-order-1" />
  return (
    <div className="flex flex-col gap-5">
      <OrdersNotAllowed shops={data.shops} />
      {two ? (
        <div className="space-y-3 max-lg:order-1">
          <div className="grid gap-x-5 gap-y-8 xl:grid-cols-2 *:min-w-0">
            {scopes.map((scope) => <section key={scope.key}><ScopeHeading scope={scope} /><Suspense fallback={wait}><SalesOverview scope={scope} home={data} half /></Suspense></section>)}
          </div>
          <p className="text-[13px] text-muted-foreground">{SEPARATE_NOTE}</p>
        </div>
      ) : null}
      {/* Two columns that fill up on their own. On a phone they become one list, with the work before the figures. */}
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-3 lg:items-start">
        <div className={cn(COLUMN, "lg:col-span-2")}>
          {!two && scopes[0] ? <div className="max-lg:order-1"><Suspense fallback={wait}><SalesOverview key={scopes[0].key} scope={scopes[0]} home={data} /></Suspense></div> : null}
          {two ? tasks : null}
          {one ? <NearestOrders shop={one} /> : orderShops.length ? (
            <HomeCard title="Tenggat kirim" note="Pesanan yang perlu dikirim di tiap toko. Tekan angkanya untuk membuka daftarnya."><DeadlineGrid shops={orderShops} /></HomeCard>
          ) : null}
        </div>
        <div className={COLUMN}>
          {two ? null : tasks}
          <LowStock data={data} />
          <SetupChecklist data={data} sendOn={sendOn} />
        </div>
      </div>
    </div>
  )
}
