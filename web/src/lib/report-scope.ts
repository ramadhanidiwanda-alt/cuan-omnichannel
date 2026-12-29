import { useSearchParams } from "react-router"

import type { Capability, Shop, Platform } from "@/lib/api"
import { PLATFORM, shopKey, shortShopName } from "@/lib/format"
import { useShops } from "@/lib/queries"

/** The address value for every shop at once. */
export const ALL_SHOPS = "semua"

/** What one report request covers: one shop, or shops whose figures may be added up. */
export interface ReportScope { key: string; label: string; mark: Platform | "group"; shops: Shop[]; /** The shop part of a report address, empty for every shop. */ query: string }

/**
 * Shops whose figures may be added up. Shopee data is never mixed with other platforms (the server refuses it too),
 * so with both connected this gives two scopes, and every figure, chart and table belongs to one of them.
 */
export function sidesOf(connected: Shop[], needs: Capability = "orders"): ReportScope[] {
  const isShopee = (s: Shop) => s.platform === "shopee"
  // Counted over every connected shop, like the server does.
  const separate = connected.some(isShopee) && !connected.every(isShopee)
  const side = (key: string, query: string, keep: (s: Shop) => boolean): ReportScope => {
    const shops = connected.filter((s) => s.caps.includes(needs) && keep(s))
    const platforms = [...new Set(shops.map((s) => s.platform))]
    return {
      // A side with one shop is that shop: it has its own entry in the choices.
      key: shops.length === 1 ? shopKey(shops[0]!) : key, query, shops, mark: platforms.length === 1 ? platforms[0]! : "group",
      label: shops.length === 1 ? shortShopName(shops[0]!, connected) : platforms.map((p) => PLATFORM[p]).join(" + "),
    }
  }
  const sides = separate ? [side("shopee", "group=shopee", isShopee), side("other", "group=other", (s) => !isShopee(s))] : [side("", "", () => true)]
  return sides.filter((s) => s.shops.length > 0)
}

/** The shop choice of the home and report pages, kept in the address as ?toko=. Only shops with the capability take part. */
export function useReportScope(needs: Capability = "orders") {
  const [params, setParams] = useSearchParams()
  const query = useShops()
  const connected = query.data?.shops ?? []
  const shops = connected.filter((s) => s.caps.includes(needs))
  const sides = sidesOf(connected, needs)
  const single = (s: Shop): ReportScope => ({ key: shopKey(s), label: shortShopName(s, connected), mark: s.platform, shops: [s], query: `shop=${encodeURIComponent(shopKey(s))}` })
  const options: Array<Pick<ReportScope, "key" | "label" | "mark">> = [
    ...(shops.length > 1 ? [{ key: ALL_SHOPS, label: "Semua toko", mark: "group" as const }] : []),
    ...(sides.length > 1 ? sides.filter((s) => s.shops.length > 1) : []),
    ...shops.map(single),
  ]
  const picked = params.get("toko")
  const value = options.some((o) => o.key === picked) ? picked! : options[0]?.key ?? ALL_SHOPS
  const shop = shops.find((s) => shopKey(s) === value)
  const scopes = shop ? [single(shop)] : value === ALL_SHOPS ? sides : sides.filter((s) => s.key === value)
  const select = (key: string) => setParams((old) => { const next = new URLSearchParams(old); next.set("toko", key); return next }, { replace: true })
  return { shopsQuery: query, connected, options, value, scopes, select }
}
