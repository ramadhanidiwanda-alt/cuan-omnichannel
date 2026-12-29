import { Link } from "react-router"

import type { Due, HomeData } from "@/lib/api"
import { DUE, number, shopKey, shortShopName } from "@/lib/format"
import { cn } from "@/lib/utils"

const FILLED: Record<Due, string> = {
  late: "bg-bad-soft text-bad hover:brightness-97",
  h6: "bg-warn-soft text-warn hover:brightness-97",
  h24: "bg-secondary hover:brightness-97",
  tomorrow: "bg-muted hover:brightness-97",
  later: "bg-muted hover:brightness-97",
}

/** Orders to ship, per shop and per deadline. Every number opens exactly those orders of that one shop. */
export function DeadlineGrid({ shops }: { shops: HomeData["shops"] }) {
  return (
    <div className="overflow-hidden">
      <table className="w-full table-fixed text-sm">
        <thead className="border-b text-left text-[13px]">
          <tr>
            <th scope="col" className="w-22 py-2 pr-2.5 align-top font-medium text-muted-foreground md:w-40">Toko</th>
            {DUE.map((d) => (
              <th key={d.key} scope="col" className="py-2 text-center align-top font-semibold max-md:text-xs max-md:tracking-tight md:px-2.5">
                {d.key === "late" ? <><span className="md:hidden">Telat</span><span className="max-md:hidden">{d.label}</span></> : d.label}<span className="hidden font-normal text-muted-foreground xl:block">{d.note}</span>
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
                <th scope="row" className="py-1.5 pr-2.5 text-left font-normal">
                  <Link to={to} className="block font-semibold break-words hover:underline">{name}</Link>
                  <span className="text-xs text-muted-foreground">{known ? `${number(shop.ready)} pesanan` : "Belum dimuat"}</span>
                </th>
                {DUE.map(({ key, label }) => {
                  const n = shop.due[key]
                  return (
                    <td key={key} className="p-0.5 md:p-1">
                      {n ? (
                        <Link to={`${to}&due=${key}`} aria-label={`${number(n)} pesanan ${name}, ${label}`}
                          className={cn("flex h-12 items-center justify-center rounded-lg text-lg font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring", FILLED[key])}>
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
