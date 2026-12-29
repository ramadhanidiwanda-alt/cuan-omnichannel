import { Link } from "react-router"

import { HomeCard } from "@/components/home/home-card"
import { deadlineTone } from "@/components/orders/rules"
import { LoadError } from "@/components/shared/page"
import { Skeleton } from "@/components/ui/skeleton"
import { shopApi, type OrdersData, type Shop } from "@/lib/api"
import { ago, money, number, orderPath, shopKey, time } from "@/lib/format"
import { isRunning, useApi } from "@/lib/queries"
import { cn } from "@/lib/utils"

const FEW = 6

/** The orders of one shop that have to leave first. */
export function NearestOrders({ shop, className }: { shop: Shop; className?: string }) {
  const { data, error, refetch } = useApi<OrdersData>(`${shopApi(shop)}/orders?status=ready_to_ship`, (d) => isRunning(d.sync))
  const list = `?toko=${encodeURIComponent(shopKey(shop))}`
  const rows = data?.orders.slice(0, FEW) ?? []
  return (
    <HomeCard title="Perlu dikirim paling dekat" className={className} more={{ to: `/pesanan${list}`, label: data?.total ? `Lihat semua ${number(data.total)}` : "Buka pesanan" }}>
      {error ? <div className="mb-3 overflow-hidden rounded-lg"><LoadError error={error} retry={() => void refetch()} title={data ? "Pesanan terbaru belum bisa dimuat" : undefined} /></div> : null}
      {!data ? (error ? null : <Skeleton className="h-60 w-full" />) : rows.length ? (
        <ul className="divide-y">
          {rows.map((o) => {
            const late = o.shipBy !== null && deadlineTone(o.shipBy) === "late"
            return (
              <li key={o.orderId}>
                <Link to={orderPath(shop, o.orderId) + list} className="-mx-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 rounded-lg px-2 py-3 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring md:grid-cols-[9.5rem_minmax(0,1fr)_7rem_9rem]">
                  <span className="truncate font-semibold">{o.orderId}</span>
                  <span className="min-w-0 truncate max-md:order-last max-md:col-span-2 max-md:text-muted-foreground">
                    {o.items[0] ? `${number(o.items[0].quantity)}× ${o.items[0].name}` : "-"}{o.items.length > 1 ? `, +${number(o.items.length - 1)} barang lain` : ""}
                  </span>
                  <span className="text-right tabular-nums max-md:hidden">{money(o.total)}</span>
                  <span className={cn("text-right tabular-nums", late ? "font-semibold text-bad" : "text-muted-foreground")}>{o.shipBy === null ? "Tanpa tenggat" : late ? `Telat ${ago(o.shipBy).replace(" yang lalu", "")}` : time(o.shipBy).replace(" WIB", "")}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      ) : <p className="py-6 text-sm text-muted-foreground">{data.sync.lastOkAt ? "Tidak ada pesanan yang perlu dikirim." : "Pesanan toko ini belum pernah dimuat."}</p>}
    </HomeCard>
  )
}
