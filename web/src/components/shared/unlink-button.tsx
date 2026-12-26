import { useState } from "react"

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { post, type ShopRef } from "@/lib/api"
import { useWrite } from "@/lib/queries"

/** Removes the link between a shop product and its stock SKU, after asking. */
export function UnlinkButton({ target, name }: { target: ShopRef & { productId: string; variantId: string }; name: string }) {
  const [asking, setAsking] = useState(false)
  const remove = useWrite(() => post("/api/mappings/remove", {
    platform: target.platform, shopId: target.shopId, productId: target.productId, variantId: target.variantId,
  }))
  return (
    <>
      <Button size="sm" variant="outline" disabled={remove.isPending} aria-label={`Lepas ${name}`} onClick={() => setAsking(true)}>Lepas</Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Lepas pasangan ini?</AlertDialogTitle>
            <AlertDialogDescription>{name}. Stok produk itu di toko tidak lagi diubah dari sini. Angkanya di toko tetap seperti sekarang.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove.mutate()}>Lepas</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
