import { RefreshCwIcon } from "lucide-react"
import { Link } from "react-router"

import { UnreadOrders } from "@/components/shared/page"
import { PANEL_LIST, PanelBody, PanelSection, PanelTitle } from "@/components/shared/workspace"
import { ShopNameEditor } from "@/components/shops/shop-name"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { post, shopApi, type Capability, type Shop, type SyncState } from "@/lib/api"
import { ago, CAPABILITY, orderPath, PLATFORM, shopKey, shopName } from "@/lib/format"
import { useWrite } from "@/lib/queries"

/** One shop: its name here, how fresh its data is, and what can be changed from here. Mount it with a key per shop. */
export function ShopPanel({ shop, demo }: { shop: Shop; demo: boolean }) {
  const has = (c: Capability) => shop.caps.includes(c)
  const search = new URLSearchParams({ toko: shopKey(shop) }).toString()
  return (
    <PanelBody>
      <div>
        <PanelTitle>{shopName(shop)}</PanelTitle>
        <p className="text-muted-foreground">{PLATFORM[shop.platform]} · <span className="font-mono text-[12.5px] break-all">{shop.shopId}</span></p>
      </div>
      <ShopNameEditor shop={shop} />
      <PanelSection title="Data dari toko">
        <div className={PANEL_LIST}>
          {has("orders") ? <Load shop={shop} what="orders" label="Pesanan" sync={shop.orders} /> : (
            <p className="px-3.5 py-3">Izin baca pesanan belum ada. Sambungkan ulang toko ini di Cuan Insight (app.cuaninsight.com), lalu tekan Muat ulang daftar toko.</p>
          )}
          {has("products") ? <Load shop={shop} what="products" label="Produk" sync={shop.products} /> : null}
        </div>
      </PanelSection>
      <PanelSection title="Yang bisa dilakukan dari sini">
        <ul className={PANEL_LIST}>
          {(Object.keys(CAPABILITY) as Capability[]).map((c) => (
            <li key={c} className="flex items-center justify-between gap-3 px-3.5 py-2">
              <span>{CAPABILITY[c]}</span>
              <span className={has(c) ? "text-[13px] font-medium text-ok" : "text-[13px] text-muted-foreground"}>{has(c) ? "Tersedia" : c === "webhooks" ? "Dimuat berkala" : c === "orders" ? "Perlu izin" : "Tidak tersedia"}</span>
            </li>
          ))}
        </ul>
      </PanelSection>
      <div className="flex gap-2 *:flex-1">
        {has("orders") ? <Button asChild variant="outline"><Link to={`/pesanan?${search}`}>Lihat pesanan</Link></Button> : null}
        {has("products") ? <Button asChild variant="outline"><Link to={`/produk?${search}`}>Lihat produk</Link></Button> : null}
      </div>
      {demo && has("orders") ? <DemoOrder shop={shop} /> : null}
    </PanelBody>
  )
}

function Load({ shop, what, label, sync }: { shop: Shop; what: "orders" | "products"; label: string; sync: SyncState }) {
  const write = useWrite(() => post(`${shopApi(shop)}/${what}/sync`))
  const running = write.isPending || sync.state === "running"
  return (
    <div role="group" aria-label={label} className="space-y-2 px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{label}</p>
          <p className="text-xs text-muted-foreground">{running ? "Sedang memuat…" : sync.lastOkAt ? `${sync.error ? "Terakhir berhasil" : "Dimuat"} ${ago(sync.lastOkAt)}` : "Belum pernah dimuat"}</p>
        </div>
        <Button size="sm" variant="outline" disabled={running} aria-label={`Muat ulang ${label.toLowerCase()}`} onClick={() => write.mutate()}>{running ? <Spinner /> : <RefreshCwIcon />} Muat ulang</Button>
      </div>
      {sync.error ? <p role="alert" className="rounded-md bg-bad-soft px-3 py-2 text-[13px] text-bad"><strong className="font-semibold">Gagal dimuat.</strong> {sync.error.message}</p> : null}
      {what === "orders" && shop.unreadOrders.length ? <p className="rounded-md bg-warn-soft px-3 py-2 text-[13px] text-warn"><UnreadOrders ids={shop.unreadOrders} platform={shop.platform} /></p> : null}
    </div>
  )
}

function DemoOrder({ shop }: { shop: Shop }) {
  const write = useWrite((action: "new" | "cancel") => post("/api/demo/order", { platform: shop.platform, shopId: shop.shopId, action }))
  const orderId = write.data?.orderId
  return (
    <section className="space-y-2.5 rounded-lg border border-dashed border-input bg-background p-4">
      <div>
        <h3 className="text-[13px] font-semibold">Pesanan contoh</h3>
        <p className="text-xs text-muted-foreground">Hanya ada pada data contoh, untuk melihat stok bergerak.</p>
      </div>
      <div className="flex gap-2 *:flex-1">
        <Button size="sm" variant="outline" disabled={write.isPending} onClick={() => write.mutate("new")}>Pesanan baru</Button>
        <Button size="sm" variant="outline" disabled={write.isPending} onClick={() => write.mutate("cancel")}>Batalkan terakhir</Button>
      </div>
      {orderId ? <Link className="block text-[13px] font-medium text-primary hover:underline" to={orderPath(shop, orderId)}>Buka pesanan {orderId}</Link> : null}
    </section>
  )
}
