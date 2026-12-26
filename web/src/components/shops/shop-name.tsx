import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { post, shopApi, type Shop } from "@/lib/api"
import { useWrite } from "@/lib/queries"

/** The nickname is stored in this dashboard only; nothing is sent to the shop. */
export function ShopNameEditor({ shop }: { shop: Shop }) {
  const [draft, setDraft] = useState(shop.name ?? "")
  const write = useWrite(() => post(`${shopApi(shop)}/name`, { name: draft.trim() }))
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!write.isPending) write.mutate() }}>
      <Field>
        <FieldLabel htmlFor="shop-name">Nama di dashboard ini</FieldLabel>
        <div className="flex gap-2">
          <Input id="shop-name" value={draft} maxLength={60} autoComplete="off" onChange={(e) => setDraft(e.target.value)} />
          <Button type="submit" variant="outline" disabled={write.isPending || draft.trim() === (shop.name ?? "")}>{write.isPending ? <Spinner /> : null}Simpan</Button>
        </div>
        <FieldDescription className="text-xs">Nama toko di marketplace tidak berubah.</FieldDescription>
      </Field>
    </form>
  )
}
