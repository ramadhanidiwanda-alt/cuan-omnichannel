import { useState } from "react"
import { Link } from "react-router"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { post, shopApi, type ShopRef, type VariantRow } from "@/lib/api"
import { number } from "@/lib/format"
import { useWrite } from "@/lib/queries"

export function PriceForm({ shop, variant, sendOn }: { shop: ShopRef; variant: VariantRow; sendOn: boolean }) {
  const [price, setPrice] = useState("")
  const save = useWrite(
    () => post(`${shopApi(shop)}/price`, { productId: variant.productId, variantId: variant.variantId, price }),
    () => setPrice(""),
  )
  const valid = /^\d{1,12}$/.test(price) && Number(price) > 0
  if (variant.priceChange?.status === "unknown") {
    return (
      <Alert className="border-0 bg-[#ffefd0]">
        <AlertDescription className="text-[#5a3000]">Perubahan harga sebelumnya belum pasti. <Link to="/sinkronisasi?tab=perlu-dicek">Periksa dulu di Sinkronisasi</Link>.</AlertDescription>
      </Alert>
    )
  }
  return (
    <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); if (valid && !save.isPending) save.mutate() }}>
      <Field>
        <FieldLabel htmlFor="new-price">Harga baru</FieldLabel>
        <div className="flex gap-2">
          <Input id="new-price" inputMode="numeric" autoComplete="off" placeholder="89000" maxLength={12} value={price}
            onChange={(e) => setPrice(e.target.value.replace(/\D/g, ""))} />
          <Button type="submit" disabled={!valid || save.isPending}>{save.isPending ? <Spinner /> : null}{sendOn ? "Kirim harga" : "Catat harga"}</Button>
        </div>
        <FieldDescription className="text-xs">
          {valid ? `Rp${number(Number(price))}. ` : "Angka saja, tanpa titik. "}
          {sendOn ? "Harga langsung dikirim ke toko dan dilihat pembeli." : "Mode uji: hanya dicatat, belum dikirim ke toko."}
        </FieldDescription>
      </Field>
    </form>
  )
}
