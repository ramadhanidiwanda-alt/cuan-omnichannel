import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { ToneBadge } from "@/components/shared/badges"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { isUncertain } from "@/components/products/batch"
import { createSku, linkFromShop, linkVariant, sameSku, variantTitle, type SkuOption } from "@/components/products/sku"
import type { ShopRef, VariantRow } from "@/lib/api"

/** Links one shop variant to an existing SKU, or creates the SKU first. */
export function LinkForm({ shop, variant, skus, sendOn }: { shop: ShopRef; variant: VariantRow; skus: SkuOption[]; sendOn: boolean }) {
  const match = variant.sku ? skus.find((s) => sameSku(s.sku, variant.sku!)) : undefined
  const [mode, setMode] = useState(match ? "existing" : "new")
  const [picked, setPicked] = useState<number | null>(match?.id ?? null)
  const [filter, setFilter] = useState("")
  const [sku, setSku] = useState(variant.sku ?? "")
  const [name, setName] = useState(variantTitle(variant).slice(0, 120))
  // Until the seller types another number, the field follows the shop's stock. That number already lacks the orders made before it was read.
  const [typed, setTyped] = useState<string | null>(null)
  const shopStock = variant.stock === null ? "" : String(variant.stock)
  const quantity = typed ?? shopStock
  const fromShop = variant.stock !== null && typed === null
  const [created, setCreated] = useState<{ id: number; sku: string } | null>(null)
  const client = useQueryClient()

  const save = useMutation({
    retry: false,
    mutationFn: async () => {
      if (mode === "existing" && !created) return linkVariant(shop, variant, picked!)
      let target = created
      const unsure = (error: unknown) => {
        throw isUncertain(error)
          ? new Error("Belum pasti apakah SKU sudah dibuat. Periksa daftar SKU di halaman Stok sebelum mengulang.")
          : error
      }
      if (!target && fromShop) return linkFromShop(shop, variant, { sku: sku.trim(), name: name.trim(), stock: Number(quantity) }).catch(unsure)
      if (!target) {
        const id = await createSku({ sku: sku.trim(), name: name.trim(), quantity: Number(quantity), buffer: 0 }).catch(unsure)
        target = { id, sku: sku.trim() }
        setCreated(target)
      }
      return linkVariant(shop, variant, target.id).catch((error: unknown) => {
        const why = (error as Error).message
        throw new Error(isUncertain(error)
          ? `SKU ${target.sku} sudah dibuat. Belum pasti apakah sudah dipasangkan: ${why}`
          : `SKU ${target.sku} sudah dibuat, tetapi belum dipasangkan. ${why}`)
      })
    },
    onSuccess: (answer) => { toast.success(answer.message) },
    onError: (error) => { toast.error(error.message) },
    onSettled: () => client.invalidateQueries(),
  })

  const needle = filter.trim().toLowerCase()
  const shown = skus.filter((s) => `${s.sku} ${s.name}`.toLowerCase().includes(needle))
  const ready = created !== null || (mode === "existing"
    ? picked !== null
    : sku.trim() !== "" && name.trim() !== "" && /^-?\d{1,7}$/.test(quantity))

  return (
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (ready && !save.isPending) save.mutate() }}>
          {created ? null : (
            <Tabs value={mode} onValueChange={setMode}>
              <TabsList className="w-full">
                <TabsTrigger value="existing" disabled={save.isPending}>SKU yang ada</TabsTrigger>
                <TabsTrigger value="new" disabled={save.isPending}>Buat SKU baru</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {created ? null : mode === "existing" ? (
            <div className="grid gap-2">
              <Input type="search" aria-label="Cari SKU" placeholder="Cari SKU atau nama" value={filter} onChange={(e) => setFilter(e.target.value)} />
              {shown.length === 0 ? (
                <p className="py-4 text-center text-muted-foreground">{skus.length === 0 ? "Belum ada SKU. Buat SKU baru." : "Tidak ada SKU yang cocok."}</p>
              ) : (
                <RadioGroup aria-label="SKU stok" className="max-h-64 gap-0 overflow-y-auto rounded-lg border" value={picked === null ? "" : String(picked)}
                  onValueChange={(v) => setPicked(Number(v))}>
                  {shown.map((s) => (
                    <label key={s.id} className="flex cursor-pointer items-center gap-3 border-b px-3 py-2 last:border-0 hover:bg-muted/50">
                      <RadioGroupItem value={String(s.id)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-mono text-[12.5px] font-medium">{s.sku}</span>
                        <span className="block truncate text-xs text-muted-foreground" title={s.name}>{s.name}</span>
                      </span>
                      {s.id === match?.id ? <ToneBadge tone="ok">SKU sama</ToneBadge> : null}
                    </label>
                  ))}
                </RadioGroup>
              )}
            </div>
          ) : (
            <FieldGroup className="gap-3">
              <Field>
                <FieldLabel htmlFor="link-sku">SKU</FieldLabel>
                <Input id="link-sku" maxLength={64} value={sku} onChange={(e) => setSku(e.target.value)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="link-name">Nama</FieldLabel>
                <Input id="link-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="link-qty">Stok awal</FieldLabel>
                <Input id="link-qty" inputMode="numeric" value={quantity} onChange={(e) => setTyped(e.target.value === shopStock ? null : e.target.value)} />
                <FieldDescription>
                  {fromShop ? "Dari stok toko yang terakhir dibaca. Hanya pesanan sesudahnya yang mengurangi stok. Cadangan mulai dari 0."
                    : `${variant.stock === null ? "Toko tidak memberi angka stok. " : ""}Isi stok sebelum dikurangi pesanan yang masuk sejak toko tersambung: pesanan itu langsung dikurangkan.`}
                </FieldDescription>
              </Field>
            </FieldGroup>
          )}
          {save.error ? <Alert variant="destructive"><AlertDescription>{save.error.message}</AlertDescription></Alert> : null}
          <p className="text-xs text-muted-foreground">
            {sendOn
              ? "Setelah dipasangkan, angka Dijual SKU ini langsung dikirim ke toko dan mengganti stok di toko (jika toko mengizinkan)."
              : "Mode uji: pasangan disimpan, perubahan stok hanya dicatat dan belum dikirim ke toko."}
          </p>
          <Button type="submit" size="lg" disabled={!ready || save.isPending}>
              {save.isPending ? <Spinner /> : null}
              {created ? "Pasangkan lagi" : mode === "existing" ? "Pasangkan" : "Buat SKU & pasangkan"}
          </Button>
        </form>
  )
}
