import { useState } from "react"
import { Link } from "react-router"

import { PANEL_LIST, PanelSection } from "@/components/shared/workspace"
import type { ShopLabel } from "@/components/stock/channel-state"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import type { StockEvent, StockHistoryData } from "@/lib/api"
import { number, orderPath, time } from "@/lib/format"
import { useApi } from "@/lib/queries"
import { cn } from "@/lib/utils"

const FIRST = 5
const TITLE: Record<StockEvent["kind"], string> = { created: "Stok awal", edited: "Diubah manual", sale: "Terjual", restore: "Dikembalikan" }

/** Why the stock of one SKU went up or down. */
export function StockHistory({ skuId, shopLabel }: { skuId: number; shopLabel: ShopLabel }) {
  const { data, error, refetch } = useApi<StockHistoryData>(`/api/skus/${skuId}/history`)
  const [all, setAll] = useState(false)
  const events = data?.events ?? []
  const shown = all ? events : events.slice(0, FIRST)
  return (
    <PanelSection title="Riwayat stok">
      {error ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg bg-[#fce9e7] px-3.5 py-2.5 text-[13px] text-[#7d1510]">
          Riwayat belum bisa dimuat.
          <Button type="button" size="sm" variant="outline" className="text-foreground" onClick={() => void refetch()}>Coba lagi</Button>
        </div>
      ) : null}
      {!data ? (error ? null : <Skeleton className="h-24" />) : events.length === 0 ? <p className="text-muted-foreground">Belum ada perubahan stok yang tercatat.</p> : (
        <>
          <ul className={PANEL_LIST}>
            {shown.map((e, i) => (
              // Newest first and only added to, so the distance from the end stays the same for a row.
              <li key={events.length - i} className="flex items-start justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="font-medium">{TITLE[e.kind]}</p>
                  {e.order ? <p className="text-xs break-words">{shopLabel(e.order)} · <Link className="font-medium text-primary hover:underline" to={orderPath(e.order, e.order.orderId)}>{e.order.orderId}</Link></p> : null}
                  <p className="text-xs text-muted-foreground">{time(e.at)}</p>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className={cn("font-semibold", e.change > 0 && "text-[#145c34]", e.change < 0 && "text-[#7d1510]")}>{e.change > 0 ? "+" : e.change < 0 ? "−" : ""}{number(Math.abs(e.change))}</p>
                  {e.after === null ? null : <p className="text-xs text-muted-foreground">stok {number(e.after)}</p>}
                </div>
              </li>
            ))}
          </ul>
          {events.length > FIRST ? <Button type="button" size="sm" variant="outline" className="self-start" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Ringkas" : `Tampilkan ${number(events.length)} perubahan`}</Button> : null}
          {all && data.more ? <p className="text-xs text-muted-foreground">Hanya 50 perubahan terbaru yang tampil.</p> : null}
        </>
      )}
    </PanelSection>
  )
}
