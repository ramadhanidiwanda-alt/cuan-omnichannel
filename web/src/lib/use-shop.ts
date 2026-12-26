import { useMatch, useSearchParams } from "react-router"

import type { Capability, ShopRef } from "@/lib/api"
import { shopKey } from "@/lib/format"
import { useShops } from "@/lib/queries"

const LAST_SHOP = "omni:last-shop"
export const rememberShop = (shop: ShopRef) => localStorage.setItem(LAST_SHOP, shopKey(shop))

export const ORDER_ROUTE = "/pesanan/:platform/:shopId/:orderId"

/** The shop picked in the address (an open order, or ?toko=platform:id), else the last used one, else the first with the capability. */
export function useSelectedShop(needs: Capability) {
  const [params, setParams] = useSearchParams()
  const query = useShops()
  const shops = (query.data?.shops ?? []).filter((s) => s.caps.includes(needs))
  const order = useMatch(ORDER_ROUTE)?.params
  const wanted = order ? `${order.platform}:${order.shopId}` : params.get("toko") ?? localStorage.getItem(LAST_SHOP)
  const shop = shops.find((s) => shopKey(s) === wanted) ?? (order ? null : shops[0]) ?? null
  const select = (key: string) => {
    localStorage.setItem(LAST_SHOP, key)
    setParams({ toko: key })
  }
  return { query, shops, shop, select }
}
