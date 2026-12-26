import { Link } from "react-router"

import type { Due, HomeData } from "@/lib/api"
import { DUE, number, shopKey, shortShopName } from "@/lib/format"
import { cn } from "@/lib/utils"

const FILLED: Record<Due, string> = {
  late: "bg-[#fce9e7] text-[#a8201a] hover:bg-[#f9d5d1]",
  h6: "bg-[#ffe2ad] text-[#5a3000] hover:bg-[#ffd68c]",
  h24: "bg-[#fff3dc] text-[#6b3a00] hover:bg-[#ffe9c2]",
  tomorrow: "bg-[#eceff4] hover:bg-[#dfe3ea]",
  later: "bg-[#eceff4] hover:bg-[#dfe3ea]",
}

/** Orders to ship, per shop and per deadline. Every number opens exactly those orders of that one shop. */
export function DeadlineGrid({ shops }: { shops: HomeData["shops"] }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-background">
      <table className="w-full table-fixed text-sm">
        <thead className="border-b bg-muted text-left text-xs">
          <tr>
            <th scope="col" className="w-22 px-2.5 py-2 align-top font-medium text-muted-foreground md:w-44">Toko</th>
            {DUE.map((d) => (
              <th key={d.key} scope="col" className="py-2 text-center align-top font-semibold max-md:tracking-tighter md:px-2.5">
                {d.label}<span className="hidden font-normal text-muted-foreground xl:block">{d.note}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {shops.map((shop) => {
            const name = shortShopName(shop, shops)
            const to = `/pesanan?toko=${encodeURIComponent(shopKey(shop))}`
            // Zero is only true after one good load.
            const known = shop.ready > 0 || shop.orders.lastOkAt !== null
            return (
              <tr key={shopKey(shop)}>
                <th scope="row" className="px-2.5 py-1.5 text-left font-normal">
                  <Link to={to} className="block font-semibold break-words hover:underline">{name}</Link>
                  <span className="text-xs text-muted-foreground">{known ? `${number(shop.ready)} pesanan` : "Belum dimuat"}</span>
                </th>
                {DUE.map(({ key, label }) => {
                  const n = shop.due[key]
                  return (
                    <td key={key} className="p-0.5 md:p-1">
                      {n ? (
                        <Link to={`${to}&due=${key}`} aria-label={`${number(n)} pesanan ${name}, ${label}`}
                          className={cn("flex h-12 items-center justify-center rounded-md text-lg font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring", FILLED[key])}>
                          {number(n)}
                        </Link>
                      ) : <span className="flex h-12 items-center justify-center text-muted-foreground">{known ? 0 : "–"}</span>}
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
