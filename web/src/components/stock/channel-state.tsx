import { ChangeBadge, ToneBadge } from "@/components/shared/badges"
import type { Channel, ShopRef } from "@/lib/api"
import { shopKey, shortShopName } from "@/lib/format"

/** The seller's name for a shop, else a short one. */
export type ShopLabel = (shop: ShopRef) => string
export const shopLabelFrom = (shops: Array<ShopRef & { name: string | null }>): ShopLabel => (shop) =>
  shortShopName(shops.find((s) => shopKey(s) === shopKey(shop)) ?? shop, shops)

/** How the shop's own stock compares with the number sold from here. */
export function ChannelState({ channel, sellable, sendOn }: { channel: Channel; sellable: number; sendOn: boolean }) {
  if (!channel.writable) return <span className="text-muted-foreground">Tidak bisa diubah dari sini</span>
  if (channel.status === "failed") return <ToneBadge tone="bad">Gagal dikirim</ToneBadge>
  if (channel.status === "unknown") return <ToneBadge tone="warn">Belum pasti</ToneBadge>
  const waiting = channel.status === "pending" || channel.status === "sending" ? <ChangeBadge status={channel.status} sendOn={sendOn} /> : null
  if (channel.stock === null) return waiting ?? <span className="text-muted-foreground">Belum bisa dibandingkan</span>
  if (channel.stock === sellable) return waiting ?? <span className="text-[#145c34]">Sama</span>
  return <><ToneBadge tone="warn">Berbeda</ToneBadge>{waiting}</>
}
