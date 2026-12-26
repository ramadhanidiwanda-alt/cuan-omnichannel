import { useState } from "react"

import { PlatformBadge } from "@/components/shared/badges"
import { PANEL_LIST, PanelBody, PanelFooter, PanelTitle } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { StepStatus, useBatch } from "@/components/products/batch"
import { linkVariant, variantTitle } from "@/components/products/sku"
import type { ShopLabel } from "@/components/stock/channel-state"
import type { Suggestion } from "@/lib/api"
import { number, PLATFORM, shopKey } from "@/lib/format"
import { useLeaveGuard } from "@/lib/use-panel"

const keyOf = (s: Suggestion) => `${shopKey(s)}|${s.productId}|${s.variantId}`

export function SuggestionsPanel({ suggestions, sendOn, shopLabel, onClose }: {
  suggestions: Suggestion[]; sendOn: boolean; shopLabel: ShopLabel; onClose: () => void
}) {
  // Fixed at opening, so confirmed rows stay and show their result.
  const [items] = useState(suggestions)
  const batch = useBatch(keyOf, async (s: Suggestion) => {
    await linkVariant(s, s, s.skuId)
    return { state: "done" as const, message: "Dipasangkan." }
  })
  useLeaveGuard(batch.running)
  const open = items.filter((s) => batch.results[keyOf(s)]?.state !== "done")
  const stopped = !batch.running && Object.values(batch.results).some((r) => r.state === "unknown")
  return (
    <>
      <PanelBody>
        <div>
          <PanelTitle>Tinjau saran pasangan</PanelTitle>
          <p className="mt-1 text-muted-foreground">SKU di toko sama dengan SKU stok Anda. Periksa dulu bahwa barangnya memang sama.</p>
        </div>
        <ul className={PANEL_LIST}>
          {items.map((s) => {
            const result = batch.results[keyOf(s)]
            return (
              <li key={keyOf(s)} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                <div className="grid min-w-0 gap-1">
                  <span className="break-words">{variantTitle(s)}</span>
                  <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <PlatformBadge platform={s.platform} /> {shopLabel(s) === PLATFORM[s.platform] ? "" : `${shopLabel(s)} · `}SKU {s.sku}
                  </span>
                  {result ? <StepStatus result={result} /> : null}
                </div>
                {result?.state === "done" ? null : (
                  <Button size="sm" variant="outline" disabled={batch.running} aria-label={`Pasangkan ${variantTitle(s)} di ${shopLabel(s)}`}
                    onClick={() => void batch.start([s])}>Pasangkan</Button>
                )}
              </li>
            )
          })}
        </ul>
        {stopped ? <p role="status">Ada hasil yang belum pasti. Tutup dan periksa daftar stok sebelum mengulang.</p> : null}
      </PanelBody>
      <PanelFooter>
        <p className="text-xs text-muted-foreground">
          {sendOn ? "Setelah dipasangkan, angka Dijual langsung mengganti stok di toko (jika toko mengizinkan)." : "Mode uji: pasangan disimpan, stok toko belum diubah."}
        </p>
        <div className="flex gap-2 *:flex-1">
          {batch.running ? <Button size="lg" variant="outline" onClick={batch.stop}>Berhenti</Button> : (
            <>
              <Button size="lg" variant="outline" onClick={onClose}>Tutup</Button>
              {open.length ? <Button size="lg" onClick={() => void batch.start(open)}>Pasangkan semua ({number(open.length)})</Button> : null}
            </>
          )}
        </div>
      </PanelFooter>
    </>
  )
}
