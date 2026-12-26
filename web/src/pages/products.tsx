import { useEffect, useState } from "react"
import { PackageIcon, StoreIcon } from "lucide-react"
import { Link, useSearchParams } from "react-router"

import { EmptyState, LoadError, LoadingRows, SyncButton, SyncProblem } from "@/components/shared/page"
import { FilterTabs, PanelHint, PlainPage, Workspace } from "@/components/shared/workspace"
import { Pager, SearchBox, ShopPicker } from "@/components/shared/controls"
import { Button } from "@/components/ui/button"
import { BulkLinkPanel } from "@/components/products/bulk-link-panel"
import { ProductTable } from "@/components/products/product-table"
import { variantKey } from "@/components/products/sku"
import { VariantPanel } from "@/components/products/variant-panel"
import { useWide } from "@/hooks/use-wide"
import { post, shopApi, type ProductsData, type Shop } from "@/lib/api"
import { number, shopKey, shopName } from "@/lib/format"
import { isRunning, useApi, useSession, useWrite } from "@/lib/queries"
import { useOpenRow } from "@/lib/use-panel"
import { rememberShop, useSelectedShop } from "@/lib/use-shop"

export function ProductsPage() {
  const { query, shops, shop, select } = useSelectedShop("products")
  if (!shop) {
    return (
      <PlainPage title="Produk">
        {query.data && !query.data.loading ? (
          <EmptyState icon={StoreIcon} title="Belum ada toko dengan daftar produk"
            action={<Button asChild><Link to="/toko">Buka halaman Toko</Link></Button>}>
            Sambungkan toko dulu, lalu produknya tampil di sini.
          </EmptyState>
        ) : query.error ? <LoadError error={query.error} retry={() => void query.refetch()} /> : <LoadingRows />}
      </PlainPage>
    )
  }
  // A different shop starts with nothing selected and nothing open.
  return <ShopProducts key={shopKey(shop)} shop={shop} shops={shops} onShop={select} />
}

function ShopProducts({ shop, shops, onShop }: { shop: Shop; shops: Shop[]; onShop: (key: string) => void }) {
  const [params, setParams] = useSearchParams()
  const unpaired = params.get("belum") === "1"
  const q = params.get("q") ?? ""
  const page = Number(params.get("page")) || 1

  const wide = useWide()
  useEffect(() => rememberShop(shop), [shop])

  const search = new URLSearchParams()
  if (unpaired) search.set("unpaired", "1")
  if (q) search.set("q", q)
  if (page > 1) search.set("page", String(page))
  const { data, error, refetch, isPlaceholderData } = useApi<ProductsData>(`${shopApi(shop)}/products?${search}`, (d) => isRunning(d.sync))
  const sendOn = useSession().data?.sendOn === true
  const sync = useWrite(() => post(`${shopApi(shop)}/products/sync`))

  // Selection belongs to what is on screen: another tab, page or search starts empty.
  const view = search.toString()
  const [selection, setSelection] = useState<{ view: string; keys: Set<string> }>({ view, keys: new Set() })
  const selected = selection.view === view ? selection.keys : new Set<string>()
  // The selection takes over the panel; a started job keeps it until the seller closes it.
  const [bulk, setBulk] = useState<"off" | "picking" | "started">("off")

  const go = (next: { belum?: boolean; q?: string; page?: number; varian?: string }) => {
    const merged = { belum: unpaired, q, page: next.varian === undefined ? 1 : page, ...next }
    const out: Record<string, string> = { toko: shopKey(shop) }
    if (merged.belum) out.belum = "1"
    if (merged.q) out.q = merged.q
    if (merged.page > 1) out.page = String(merged.page)
    if (merged.varian) out.varian = merged.varian
    setParams(out, { replace: next.q !== undefined || (wide && next.varian !== undefined) })
  }
  const picked = data?.variants.filter((v) => !v.masterSku && selected.has(variantKey(v))) ?? []
  const label = shopName(shop)
  // Before a first successful load, a count of 0 would pass a missing list off as an empty one.
  const counts = data && (data.counts.all > 0 || data.sync.lastOkAt) ? data.counts : null

  const opened = params.get("varian")
  const first = data?.variants[0]
  const current = useOpenRow(view, opened, first && !isPlaceholderData ? variantKey(first) : null,
    (id) => data?.variants.some((v) => variantKey(v) === id) === true)
  const variant = data?.variants.find((v) => variantKey(v) === current)
  const showBulk = bulk === "started" || (bulk === "picking" && picked.length > 0)
  const clear = () => { setBulk("off"); setSelection({ view, keys: new Set() }) }

  return (
    <Workspace
      title="Produk" description="Produk per toko dan pasangannya ke SKU stok."
      actions={<>
        <ShopPicker shops={shops} value={shop} onChange={onShop} />
        <SyncButton sync={data?.sync ?? shop.products} onSync={() => sync.mutate()} pending={sync.isPending} />
      </>}
      top={<>
        <FilterTabs label="Saringan produk" value={unpaired ? "belum" : "semua"} onChange={(v) => go({ belum: v === "belum" })}
          tabs={[{ value: "semua", label: "Semua", count: counts?.all }, { value: "belum", label: "Belum dipasangkan", count: counts?.unpaired }]} />
        {data ? <SyncProblem sync={data.sync} what="Produk" /> : null}
        {error ? <LoadError error={error} retry={() => void refetch()} /> : null}
      </>}
      toolbar={<SearchBox value={q} onSearch={(text) => go({ q: text })} placeholder="Cari nama produk atau SKU" />}
      listLabel="Daftar produk" panelLabel="Panel produk"
      open={showBulk || (opened !== null && variant !== undefined)}
      onBack={() => { if (bulk === "picking") setBulk("off"); else if (bulk === "off") go({ varian: "" }) }}
      panel={showBulk && data ? (
        <BulkLinkPanel shop={shop} shopLabel={label} variants={picked} skus={data.skus} sendOn={sendOn} onStart={() => setBulk("started")} onClose={clear} />
      ) : variant && data ? (
        <VariantPanel key={current} shop={shop} shopLabel={label} variant={variant} skus={data.skus} canPrice={data.caps.includes("prices")} sendOn={sendOn} />
      ) : <PanelHint>Pilih produk di daftar untuk memasangkan SKU atau mengubah harganya.</PanelHint>}
      footer={<>
        {picked.length && !showBulk ? (
          <div role="region" aria-label="Produk terpilih" className="flex shrink-0 items-center gap-2 border-t bg-background px-4 py-2.5">
            <span className="mr-auto text-sm font-semibold">{number(picked.length)} dipilih</span>
            <Button variant="outline" onClick={clear}>Batal</Button>
            <Button onClick={() => setBulk("picking")}>Lanjut</Button>
          </div>
        ) : null}
        {data?.variants.length ? <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => go({ page: p })} /> : null}
      </>}
    >
      {!data ? (error ? null : <LoadingRows />) : data.variants.length ? (
        <ProductTable variants={data.variants} sendOn={sendOn} selected={selected} active={showBulk ? null : current}
          onOpen={(varian) => { if (bulk === "picking") setBulk("off"); go({ varian }) }}
          onSelect={(keys, on) => {
            const next = new Set(selected)
            for (const key of keys) if (on) next.add(key); else next.delete(key)
            setSelection({ view, keys: next })
            if (wide && bulk !== "started") setBulk(next.size ? "picking" : "off")
          }} />
      ) : <NoProducts data={data} filtered={q !== ""} unpaired={unpaired} />}
    </Workspace>
  )
}

/** Empty only when a load really found nothing; a running or failed load says so instead. */
function NoProducts({ data, filtered, unpaired }: { data: ProductsData; filtered: boolean; unpaired: boolean }) {
  if (filtered) return <EmptyState icon={PackageIcon} title="Tidak ada produk yang cocok">Coba kata lain.</EmptyState>
  if (data.counts.all > 0 && unpaired) return <EmptyState icon={PackageIcon} title="Semua produk sudah dipasangkan" />
  if (data.sync.state === "running") return <LoadingRows />
  if (data.sync.error) return null
  if (!data.sync.lastOkAt) {
    return <EmptyState icon={PackageIcon} title="Produk belum pernah dimuat">Tekan Muat ulang untuk membaca produk dari toko.</EmptyState>
  }
  return <EmptyState icon={PackageIcon} title="Toko ini belum punya produk" />
}
