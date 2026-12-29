import type { Capability, ChangeStatus, Due, Money, OrderStatus, Platform, ShopRef } from "@/lib/api"

export const PLATFORM: Record<Platform, string> = { shopee: "Shopee", tiktok_shop: "TikTok Shop", scalev: "Scalev" }
export const ORDER_STATUS: Record<OrderStatus, string> = {
  unpaid: "Belum dibayar", ready_to_ship: "Perlu dikirim", processing: "Diproses", shipped: "Dikirim",
  completed: "Selesai", cancelled: "Dibatalkan", other: "Lainnya",
}
export const CHANGE_STATUS: Record<ChangeStatus, string> = {
  pending: "Menunggu", sending: "Sedang dikirim", sent: "Terkirim", failed: "Gagal", unknown: "Belum pasti", superseded: "Diganti",
}
export const CAPABILITY: Record<Capability, string> = {
  orders: "Pesanan", products: "Produk", stock: "Stok", prices: "Harga", ship: "Pengiriman", label: "Label", webhooks: "Notifikasi", finance: "Biaya dan pencairan", returns: "Retur",
  chat: "Baca chat", chat_reply: "Balas chat", affiliate: "Pesanan afiliasi",
}

/** Deadline groups, most urgent first. Tomorrow ends at midnight WIB. */
export const DUE: Array<{ key: Due; label: string; note: string }> = [
  { key: "late", label: "Terlambat", note: "lewat tenggat" },
  { key: "h6", label: "< 6 jam", note: "segera kirim" },
  { key: "h24", label: "< 24 jam", note: "6 sampai 24 jam" },
  { key: "tomorrow", label: "Besok", note: "lebih dari 24 jam" },
  { key: "later", label: "Lusa+", note: "atau tanpa tenggat" },
]

const dateTime = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" })
const integer = new Intl.NumberFormat("id-ID")
const relative = new Intl.RelativeTimeFormat("id-ID", { numeric: "auto" })

export function number(value: number): string {
  return integer.format(value)
}

export function money(value: Money | null): string {
  if (!value) return "-"
  const n = Number(value.amount)
  if (!Number.isFinite(n)) return `${value.amount} ${value.currency}`
  return `${value.currency === "IDR" ? "Rp" : `${value.currency} `}${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(n)}`
}

/** "24 Des, 14.30 WIB" */
export function time(iso: string | null): string {
  const date = iso ? new Date(iso) : null
  return date && !Number.isNaN(date.getTime()) ? `${dateTime.format(date)} WIB` : "-"
}

/** "2 jam yang lalu", "dalam 3 jam" */
export function ago(iso: string | null): string {
  const t = iso ? Date.parse(iso) : Number.NaN
  if (Number.isNaN(t)) return "-"
  const minutes = Math.round((t - Date.now()) / 60_000)
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute")
  if (Math.abs(minutes) < 48 * 60) return relative.format(Math.round(minutes / 60), "hour")
  return relative.format(Math.round(minutes / 1440), "day")
}

export function shopName(shop: ShopRef & { name?: string | null }): string {
  return shop.name || `${PLATFORM[shop.platform]} · ${shop.shopId}`
}

/** A short name for tight places: without a nickname, the platform alone says enough while it has only one shop. */
export function shortShopName(shop: ShopRef & { name?: string | null }, all: ShopRef[]): string {
  return shop.name || (all.filter((s) => s.platform === shop.platform).length === 1 ? PLATFORM[shop.platform] : shopName(shop))
}

export function shopKey(shop: ShopRef): string {
  return `${shop.platform}:${shop.shopId}`
}

export function orderPath(shop: ShopRef, orderId: string): string {
  return `/pesanan/${shop.platform}/${encodeURIComponent(shop.shopId)}/${encodeURIComponent(orderId)}`
}

export function chatPath(shop: ShopRef, conversationId: string): string {
  return `/chat?toko=${encodeURIComponent(shopKey(shop))}&percakapan=${encodeURIComponent(conversationId)}`
}

const day = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" })
/** "Kamis, 24 Desember 2026" */
export function today(): string {
  return day.format(new Date())
}

/** "Rp1.250.000", and "-Rp5.000" below zero. */
export function rupiah(value: number): string {
  const n = Math.round(value)
  return `${n < 0 ? "-" : ""}Rp${integer.format(Math.abs(n))}`
}

const compact = new Intl.NumberFormat("id-ID", { notation: "compact", maximumSignificantDigits: 3 })
/** "Rp1,25 jt", "Rp12 rb", "Rp1,2 M". For axes and tight places; the full number is always nearby. */
export function rupiahShort(value: number): string {
  return `${value < 0 ? "-" : ""}Rp${compact.format(Math.abs(value))}`
}

const ratioFormat = new Intl.NumberFormat("id-ID", { style: "percent", maximumFractionDigits: 1 })
/** 0.125 is "12,5%" */
export function percent(ratio: number): string {
  return ratioFormat.format(ratio)
}

// A plain WIB date has no time zone left, so it is read and written as UTC.
const shortDay = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" })
const longDay = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
/** "2026-12-24" is "24 Des" */
export function dayLabel(date: string): string {
  return shortDay.format(new Date(`${date}T00:00:00Z`))
}
/** "2026-12-24" is "24 Des 2026" */
export function dayLabelLong(date: string): string {
  return longDay.format(new Date(`${date}T00:00:00Z`))
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}
/** Today in WIB, whatever the browser's own time zone is. */
export function wibToday(): string {
  return new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10)
}
