import type { DonutProps, Series } from "@/components/charts"
import { SHOP_SLOT, type NamedShop } from "@/components/reports/parts"
import type { ShopRef } from "@/lib/api"
import { shopKey, shortShopName } from "@/lib/format"
import { useShops } from "@/lib/queries"
import type { ShopShare } from "@/lib/reports"

/** Every connected shop plus shops that only appear in the report (disconnected since). Colours and short names come from this full list, so a filter changes neither. */
export function useKnownShops(inReport: NamedShop[]) {
  const connected: NamedShop[] = useShops().data?.shops ?? []
  const keys = new Set(connected.map(shopKey))
  const shops = [...connected, ...inReport.filter((s) => !keys.has(shopKey(s)))]
  return { shops, label: (shop: NamedShop) => shortShopName(shop, shops), slot: (shop: ShopRef) => SHOP_SLOT(shop, shops), folded: (shop: ShopRef) => shops.length > 5 && SHOP_SLOT(shop, shops) === 5 }
}
export type KnownShops = ReturnType<typeof useKnownShops>

const REST = { key: "rest", name: "Toko lainnya" }

/** Parts of a donut. With six shops or more, those without an own colour become one part. */
export function shopParts(shares: ShopShare[], all: KnownShops): DonutProps["parts"] {
  const own = shares.filter((s) => !all.folded(s)).map((s) => ({ key: shopKey(s), name: all.label(s), value: s.sales, slot: all.slot(s) }))
  const rest = shares.filter((s) => all.folded(s))
  return [...own.sort((a, b) => Number(a.slot) - Number(b.slot)), ...(rest.length ? [{ ...REST, value: rest.reduce((sum, s) => sum + s.sales, 0), slot: 5 as const }] : [])]
}

/** The same folding for a series per shop. */
export function shopSeries(rows: Array<NamedShop & { values: Array<number | null> }>, all: KnownShops): Series[] {
  const own = rows.filter((s) => !all.folded(s)).map((s): Series => ({ key: shopKey(s), label: all.label(s), slot: all.slot(s), values: s.values }))
  const rest = rows.filter((s) => all.folded(s))
  const add = (i: number) => (rest.every((s) => s.values[i] === null) ? null : rest.reduce((sum, s) => sum + (s.values[i] ?? 0), 0))
  return [...own.sort((a, b) => Number(a.slot) - Number(b.slot)), ...(rest.length ? [{ key: REST.key, label: REST.name, slot: 5 as const, values: rest[0]!.values.map((_, i) => add(i)) }] : [])]
}
