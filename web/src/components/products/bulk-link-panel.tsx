import { useRef, useState } from "react"

import { PANEL_LIST, PanelBody, PanelFooter, PanelTitle } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { StepStatus, useBatch, type StepResult } from "@/components/products/batch"
import { createSku, linkVariant, sameSku, variantKey, variantTitle, type SkuOption } from "@/components/products/sku"
import type { ShopRef, VariantRow } from "@/lib/api"
import { number } from "@/lib/format"
import { useLeaveGuard } from "@/lib/use-panel"

/** Creates a SKU from the shop's own SKU and stock, or reuses the matching one, for each picked variant. */
export function BulkLinkPanel({ shop, shopLabel, variants, skus, sendOn, onStart, onClose }: {
  shop: ShopRef; shopLabel: string; variants: VariantRow[]; skus: SkuOption[]; sendOn: boolean; onStart: () => void; onClose: () => void
}) {
  // Fixed at the start: linked rows leave the list while this runs.
  const [started, setStarted] = useState<VariantRow[] | null>(null)
  const items = started ?? variants
  const made = useRef<Array<Pick<SkuOption, "id" | "sku" | "name">>>([])

  const step = async (v: VariantRow): Promise<StepResult> => {
    const code = v.sku?.trim()
    if (!code) return { state: "skipped", message: "Produk ini tidak punya SKU di toko. Pasangkan satu per satu." }
    let found: Pick<SkuOption, "id" | "sku" | "name"> | undefined = [...made.current, ...skus].find((s) => sameSku(s.sku, code))
    const existed = found !== undefined
    if (!found) {
      if (v.stock === null) return { state: "skipped", message: "Toko tidak memberi angka stok. Pasangkan satu per satu." }
      const name = variantTitle(v).slice(0, 120)
      found = { id: await createSku({ sku: code, name, quantity: v.stock, buffer: 0 }), sku: code, name }
      made.current.push(found)
    }
    try {
      await linkVariant(shop, v, found.id)
    } catch (error) {
      if (!existed) throw new Error(`SKU ${found.sku} sudah dibuat, tetapi belum dipasangkan. Pasangkan dari daftar. ${(error as Error).message}`, { cause: error })
      throw error
    }
    return { state: "done", message: existed ? `Dipasangkan ke SKU ${found.sku}.` : `SKU ${found.sku} dibuat dengan stok ${number(v.stock!)}.` }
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
            Untuk {shopLabel}. Stok di toko saat ini menjadi stok awal tiap SKU baru, dengan cadangan 0. SKU yang sudah ada hanya
            dipasangkan, stoknya tidak diubah.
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
