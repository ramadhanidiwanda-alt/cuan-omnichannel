import { useState } from "react"

import { PANEL_LIST, PanelBody, PanelFooter, PanelTitle } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { StepStatus, useBatch, type StepResult } from "@/components/products/batch"
import { linkFromShop, variantKey, variantTitle } from "@/components/products/sku"
import type { ShopRef, VariantRow } from "@/lib/api"
import { number } from "@/lib/format"
import { useLeaveGuard } from "@/lib/use-panel"

/** Creates a SKU from the shop's own SKU and stock, or reuses the matching one, for each picked variant. */
export function BulkLinkPanel({ shop, shopLabel, variants, sendOn, onStart, onClose }: {
  shop: ShopRef; shopLabel: string; variants: VariantRow[]; sendOn: boolean; onStart: () => void; onClose: () => void
}) {
  // Fixed at the start: linked rows leave the list while this runs.
  const [started, setStarted] = useState<VariantRow[] | null>(null)
  const items = started ?? variants

  const step = async (v: VariantRow): Promise<StepResult> => {
    const answer = await linkFromShop(shop, v)
    return { state: answer.skipped ? "skipped" : "done", message: answer.message }
  }

  const batch = useBatch(variantKey, step)
  useLeaveGuard(batch.running)
  const count = (state: StepResult["state"]) => Object.values(batch.results).filter((r) => r.state === state).length
  const untouched = items.length - Object.keys(batch.results).length

  return (
    <>
      <PanelBody>
        <div className="flex items-center justify-between gap-2">
          <PanelTitle>{started ? "Buat SKU & pasangkan" : `${number(items.length)} produk dipilih`}</PanelTitle>
          {started ? null : <Button variant="link" className="px-1" onClick={onClose}>Batal pilih</Button>}
        </div>
        {started ? (
          <p role="status" className="text-muted-foreground">
            {batch.running ? "Sedang diproses, jangan tutup halaman ini. " : "Selesai. "}
            {number(count("done"))} berhasil, {number(count("skipped"))} dilewati, {number(count("failed"))} gagal
            {count("unknown") ? `, ${number(count("unknown"))} belum pasti (proses dihentikan; periksa dulu sebelum mengulang)` : ""}
            {!batch.running && untouched ? `, ${number(untouched)} belum diproses` : ""}.
          </p>
        ) : (
          <p className="text-muted-foreground">
            Untuk {shopLabel}. Stok toko yang terakhir dibaca menjadi stok awal tiap SKU baru, dengan cadangan 0. Pesanan sesudahnya
            tetap mengurangi stok. SKU yang sudah ada hanya dipasangkan, stoknya tidak diubah.
          </p>
        )}
        <ul className={PANEL_LIST}>
          {items.map((v) => {
            const result = batch.results[variantKey(v)]
            return (
              <li key={variantKey(v)} className="grid gap-1 px-3.5 py-2.5">
                <span className="font-medium break-words">{variantTitle(v)}</span>
                {result ? <StepStatus result={result} /> : (
                  <span className="text-xs text-muted-foreground">
                    SKU {v.sku ?? "tidak ada"}, stok di toko {v.stock === null ? "tidak diberikan" : number(v.stock)}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      </PanelBody>
      <PanelFooter>
        {started ? null : (
          <p className="text-xs text-muted-foreground">
            {sendOn ? "Angka Dijual langsung dikirim ke toko, jadi untuk SKU yang sudah ada stok di toko ikut berganti."
              : "Mode uji: perubahan stok hanya dicatat, belum dikirim ke toko."}
          </p>
        )}
        {batch.running ? <Button size="lg" variant="outline" onClick={batch.stop}>Berhenti</Button>
          : started ? <Button size="lg" onClick={onClose}>Selesai</Button>
          : <Button size="lg" onClick={() => { setStarted(variants); onStart(); void batch.start(variants) }}>Buat SKU & pasangkan ({number(items.length)})</Button>}
      </PanelFooter>
    </>
  )
}
