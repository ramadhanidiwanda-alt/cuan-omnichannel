import { useState } from "react"

import { PanelBody, PanelFooter, PanelTitle } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { post } from "@/lib/api"
import { number } from "@/lib/format"
import { useWrite } from "@/lib/queries"

export function AddSkuPanel({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number | undefined) => void }) {
  const [sku, setSku] = useState("")
  const [name, setName] = useState("")
  const [quantity, setQuantity] = useState("")
  const [buffer, setBuffer] = useState("0")
  const save = useWrite(
    () => post("/api/skus", { sku: sku.trim(), name: name.trim(), quantity: Number(quantity), buffer: Number(buffer) }),
    (answer) => onCreated(answer.id),
  )
  const valid = sku.trim() !== "" && name.trim() !== "" && /^\d{1,7}$/.test(quantity) && /^\d{1,7}$/.test(buffer)
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); if (valid && !save.isPending) save.mutate() }}>
      <PanelBody>
        <div>
          <PanelTitle>Tambah SKU</PanelTitle>
          <p className="mt-1 text-muted-foreground">SKU baru belum terhubung ke toko. Pasangkan dari halaman Produk.</p>
        </div>
          <FieldGroup className="gap-3">
            <Field>
              <FieldLabel htmlFor="add-sku">SKU</FieldLabel>
              <Input id="add-sku" maxLength={64} autoFocus value={sku} onChange={(e) => setSku(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="add-name">Nama</FieldLabel>
              <Input id="add-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field>
                <FieldLabel htmlFor="add-qty">Stok</FieldLabel>
                <Input id="add-qty" inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value.trim())} />
              </Field>
              <Field>
                <FieldLabel htmlFor="add-buffer">Cadangan</FieldLabel>
                <Input id="add-buffer" inputMode="numeric" value={buffer} onChange={(e) => setBuffer(e.target.value.trim())} />
              </Field>
            </div>
            <FieldDescription>Cadangan adalah stok yang tidak ikut dijual.</FieldDescription>
          </FieldGroup>
        <div className="flex items-center justify-between rounded-lg border bg-background px-4 py-3">
          <span className="font-semibold">Dijual</span>
          <span className="text-2xl font-semibold tabular-nums">{valid ? number(Math.max(0, Number(quantity) - Number(buffer))) : "-"}</span>
        </div>
      </PanelBody>
      <PanelFooter>
        <div className="flex gap-2 *:flex-1">
          <Button type="button" size="lg" variant="outline" onClick={onClose} disabled={save.isPending}>Batal</Button>
          <Button type="submit" size="lg" disabled={!valid || save.isPending}>{save.isPending ? <Spinner /> : null}Simpan SKU</Button>
        </div>
      </PanelFooter>
    </form>
  )
}
