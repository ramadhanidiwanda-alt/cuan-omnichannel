import { RefreshCwIcon, StoreIcon } from "lucide-react"
import { Link } from "react-router"

import { DeadlineGrid } from "@/components/home/deadline-grid"
import { LowStock } from "@/components/home/low-stock"
import { SetupChecklist } from "@/components/home/setup-checklist"
import { TaskList } from "@/components/home/task-list"
import { OrdersNotAllowed } from "@/components/orders/orders-not-allowed"
import { EmptyState, LoadError, LoadingRows, SyncProblem } from "@/components/shared/page"
import { PageHeader } from "@/components/shared/workspace"
import { ShopStateBadge } from "@/components/shops/shop-state"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { post } from "@/lib/api"
import { ago, shopKey, shopName, today } from "@/lib/format"
import { isRunning, useHome, useSession, useWrite } from "@/lib/queries"

export function HomePage() {
  const home = useHome()
  const sendOn = useSession().data?.sendOn ?? false
  const refresh = useWrite(() => post("/api/shops/refresh"))
  const data = home.data
  const loadingShops = refresh.isPending || isRunning(data?.shopsSync)
  const orderShops = data?.shops.filter((s) => s.caps.includes("orders")) ?? []

  return (
    <>
      <PageHeader title="Beranda" description={today()} />
      {home.error ? <LoadError error={home.error} retry={() => void home.refetch()} /> : null}
      {data ? <SyncProblem sync={data.shopsSync} what="Daftar toko" /> : null}
      {!data ? (home.error ? null : <LoadingRows />) : (
        <div className="min-h-0 flex-1 overflow-y-auto lg:flex lg:overflow-hidden">
          <div className="min-w-0 flex-1 space-y-6 p-3.5 md:p-5 lg:overflow-y-auto">
            {data.shops.length ? (
              <>
                {orderShops.length ? (
                  <section className="space-y-2.5">
                    <div>
                      <h2 className="text-[15px] font-semibold">Tenggat kirim</h2>
                      <p className="text-[13px] text-muted-foreground">Pesanan yang perlu dikirim. Tekan angkanya untuk membuka daftarnya.</p>
                    </div>
                    <DeadlineGrid shops={orderShops} />
                  </section>
                ) : null}
                <OrdersNotAllowed shops={data.shops} />
                <TaskList data={data} sendOn={sendOn} />
              </>
            ) : (
              <EmptyState
                icon={StoreIcon}
                title={loadingShops ? "Sedang memuat toko" : data.shopsSync.error ? "Daftar toko belum termuat" : "Belum ada toko"}
                action={<Button onClick={() => refresh.mutate()} disabled={loadingShops}>{loadingShops ? <Spinner /> : <RefreshCwIcon />} Muat toko</Button>}
              >
                  Toko yang sudah tersambung di Cuan Insight dimuat otomatis. Kalau belum muncul, tekan Muat toko.
              </EmptyState>
            )}
          </div>
          <aside aria-label="Ringkasan" className="space-y-6 bg-panel p-3.5 md:p-5 lg:w-75 lg:shrink-0 lg:overflow-y-auto lg:border-l xl:w-85">
            <SetupChecklist data={data} sendOn={sendOn} />
            <LowStock data={data} />
            {data.shops.length ? (
              <section className="space-y-2.5">
                <h2 className="text-[15px] font-semibold">Keadaan toko</h2>
                <ul className="divide-y border-y">
                  {data.shops.map((shop) => (
                    <li key={shopKey(shop)}>
                      <Link to={`/toko?toko=${encodeURIComponent(shopKey(shop))}`} className="flex min-h-12.5 items-center gap-2.5 py-1.5 hover:bg-secondary">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13.5px] font-medium">{shopName(shop)}</span>
                          <span className="block truncate text-xs text-muted-foreground">{shop.orders.lastOkAt ? `Pesanan dimuat ${ago(shop.orders.lastOkAt)}` : "Pesanan belum dimuat"}</span>
                        </span>
                        <ShopStateBadge shop={shop} />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </aside>
        </div>
      )}
    </>
  )
}
