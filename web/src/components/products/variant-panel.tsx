import { LinkForm } from "@/components/products/link-form"
import { PriceForm } from "@/components/products/price-form"
import { sameSku, variantTitle, type SkuOption } from "@/components/products/sku"
import { ChangeBadge } from "@/components/shared/badges"
import { UnlinkButton } from "@/components/shared/unlink-button"
import { Fact, Facts, PanelBody, PanelTitle } from "@/components/shared/workspace"
import type { ShopRef, VariantRow } from "@/lib/api"
import { money, number } from "@/lib/format"

/** One shop variant: its stock SKU and its price. Mount it with a key per variant. */
export function VariantPanel({ shop, shopLabel, variant, skus, canPrice, sendOn }: {
  shop: ShopRef; shopLabel: string; variant: VariantRow; skus: SkuOption[]; canPrice: boolean; sendOn: boolean
}) {
  const master = variant.masterSku ? skus.find((s) => sameSku(s.sku, variant.masterSku!)) : undefined
  const change = variant.priceChange && variant.priceChange.status !== "sent" && variant.priceChange.status !== "superseded" ? variant.priceChange : null
  return (
    <PanelBody>
      <div>
        <p className="text-xs text-muted-foreground">{shopLabel}</p>
        <PanelTitle className="mt-1 text-[17px]">{variant.productName}</PanelTitle>
        <p className="text-muted-foreground">{variant.variantName ?? "Tanpa varian"}</p>
      </div>
      <Facts>
        <Fact name="SKU di toko">{variant.sku ? <span className="font-mono text-[13px] break-all">{variant.sku}</span> : "Tidak ada"}</Fact>
        <Fact name="Stok di toko">{variant.stock === null ? "Tidak diberikan toko" : number(variant.stock)}</Fact>
      </Facts>
      <section className="space-y-3 rounded-lg border bg-background p-4">
        <h3 className="font-semibold">SKU stok</h3>
        {variant.masterSku ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-mono font-semibold break-all">{variant.masterSku}</p>
                <p className="text-xs break-words text-muted-foreground">{master?.name}</p>
              </div>
              {master ? <p className="shrink-0 text-right"><span className="block text-lg font-semibold tabular-nums">{number(master.sellable)}</span><span className="block text-xs text-muted-foreground">dijual</span></p> : null}
            </div>
            <UnlinkButton target={{ ...shop, productId: variant.productId, variantId: variant.variantId }} name={`${variantTitle(variant)} di ${shopLabel}`} />
          </>
        ) : <LinkForm shop={shop} variant={variant} skus={skus} sendOn={sendOn} />}
      </section>
      <section className="space-y-3 rounded-lg border bg-background p-4">
        <div className="flex items-center justify-between gap-3"><h3 className="font-semibold">Harga di toko</h3><span className="font-semibold tabular-nums">{money(variant.price)}</span></div>
        {change ? (
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <ChangeBadge status={change.status} sendOn={sendOn} /> Harga baru {money({ amount: change.price, currency: variant.price?.currency ?? "IDR" })}
          </p>
        ) : null}
        {canPrice ? <PriceForm shop={shop} variant={variant} sendOn={sendOn} /> : <p className="text-xs text-muted-foreground">Harga toko ini tidak bisa diubah dari sini.</p>}
      </section>
    </PanelBody>
  )
}
