import { PackageIcon, ShoppingBagIcon } from "lucide-react"
import { Link } from "react-router"

import { OrderBadge } from "@/components/shared/badges"
import type { Shop, ThreadData } from "@/lib/api"
import { number, orderPath, shopKey, time } from "@/lib/format"
import { cn } from "@/lib/utils"

const ROW = "flex items-start gap-2.5"
const ICON = "mt-0.5 size-4 shrink-0 text-muted-foreground"
/** More variants than this are on the product page. */
const SHOWN = 6

/** What the buyer is asking about: the newest order and the newest product named in the loaded messages. Oldest message first. */
export function About({ messages, shop }: { messages: ThreadData["messages"]; shop: Shop }) {
  const order = messages.findLast((m) => m.order)
  const product = messages.findLast((m) => m.product)
  if (!order && !product) return null
  const variants = product?.product?.variants ?? []
  return (
    <section aria-label="Yang ditanyakan" className="mt-2.5 flex max-h-40 flex-col gap-2 overflow-y-auto rounded-lg bg-muted px-3 py-2.5 text-[13px]">
      {order?.order ? (
        <div className={ROW}>
          <ShoppingBagIcon aria-hidden className={ICON} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Link className="font-mono font-medium break-all text-primary hover:underline" to={orderPath(shop, order.orderId!)}>{order.orderId}</Link>
              <OrderBadge status={order.order.status} />
            </div>
            {order.order.trackingNumber ? <p className="mt-0.5 break-words">{order.order.carrier ? `${order.order.carrier} · ` : ""}Resi <span className="font-mono select-all">{order.order.trackingNumber}</span></p>
              : order.order.status === "ready_to_ship" && order.order.shipBy ? <p className="mt-0.5">Kirim sebelum {time(order.order.shipBy)}</p> : null}
          </div>
        </div>
      ) : null}
      {product?.product ? (
        <div className={ROW}>
          <PackageIcon aria-hidden className={ICON} />
          <div className="min-w-0 flex-1">
            <Link className="font-medium break-words text-primary hover:underline" to={`/produk?toko=${encodeURIComponent(shopKey(shop))}&q=${encodeURIComponent(product.product.name)}`}>{product.product.name}</Link>
            <ul aria-label="Stok yang bisa dijual" className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5">
              {variants.slice(0, SHOWN).map((v, i) => (
                <li key={i} className={cn(v.stock === 0 && "text-bad")}>
                  {v.name ?? "Stok"}: <strong className="font-semibold tabular-nums">{v.stock === null ? "belum diketahui" : v.stock === 0 ? "habis" : number(v.stock)}</strong>
                </li>
              ))}
              {variants.length > SHOWN ? <li className="text-muted-foreground">+{number(variants.length - SHOWN)} varian</li> : null}
            </ul>
          </div>
        </div>
      ) : null}
    </section>
  )
}
