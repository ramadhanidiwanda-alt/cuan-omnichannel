import { ToneBadge, type Tone } from "@/components/shared/badges"
import type { Shop } from "@/lib/api"

/** One word for how well this shop's data is being read. */
export function shopState(shop: Shop): { label: string; tone: Tone } {
  if (shop.orders.state === "running" || shop.products.state === "running") return { label: "Sedang memuat", tone: "info" }
  if (shop.orders.error || shop.products.error) return { label: "Gagal dimuat", tone: "bad" }
  if (!shop.caps.includes("orders")) return { label: "Perlu izin pesanan", tone: "warn" }
  if (!shop.orders.lastOkAt || (shop.caps.includes("products") && !shop.products.lastOkAt)) return { label: "Belum dimuat", tone: "neutral" }
  if (shop.unreadOrders.length) return { label: "Belum lengkap", tone: "warn" }
  return { label: "Normal", tone: "ok" }
}

export function ShopStateBadge({ shop }: { shop: Shop }) {
  const { label, tone } = shopState(shop)
  return <ToneBadge tone={tone}>{label}</ToneBadge>
}
