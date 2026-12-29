import { Link } from "react-router"

import { ChangeBadge } from "@/components/shared/badges"
import { PanelBody, PanelFooter, PanelSection, PanelTitle } from "@/components/shared/workspace"
import { ChangeActions } from "@/components/sync/change-actions"
import { KIND } from "@/components/sync/change-table"
import type { Change } from "@/lib/api"
import { chatPath, orderPath, time } from "@/lib/format"

function meaning({ status, kind, check }: Change, sendOn: boolean): string {
  if (status === "unknown" && check === "mismatch") return "Sudah diperiksa, dan keadaan di toko belum sesuai perubahan ini. Baca keterangannya sebelum memutuskan."
  switch (status) {
    case "pending": return sendOn ? "Menunggu giliran dikirim ke toko." : "Baru dicatat di sini, belum dikirim ke toko. Aktifkan pengiriman supaya perubahan ini dikirim."
    case "sending": return "Sedang dikirim. Hasilnya muncul di sini sebentar lagi."
    case "sent": return "Toko sudah menerima perubahan ini."
    case "failed": return "Perubahan ini gagal dikirim. Baca keterangannya, lalu coba lagi."
    case "unknown": return `Toko mungkin sudah menerapkan perubahan ini.${kind === "label" ? "" : " Periksa dulu sebelum mengirim lagi."}`
    case "superseded": return kind === "message" ? "Balasan ini tidak dikirim. Alasannya ada di keterangan." : "Sudah diganti perubahan yang lebih baru, jadi yang ini tidak dikirim."
  }
}

/** One change: what happened to it, what that means, and what the seller can do. */
export function ChangePanel({ change, shopLabel, sendOn }: { change: Change; shopLabel: string; sendOn: boolean }) {
  return (
    <>
      <PanelBody>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate text-xs text-muted-foreground">{KIND[change.kind]} · {shopLabel}</span>
            <ChangeBadge status={change.status} sendOn={sendOn} />
          </div>
          <PanelTitle className="text-[17px]">{change.summary}</PanelTitle>
          <p className="text-xs text-muted-foreground">Dibuat {time(change.createdAt)}{change.updatedAt === change.createdAt ? "" : `, diperbarui ${time(change.updatedAt)}`}</p>
        </div>
        <PanelSection title="Artinya"><p>{meaning(change, sendOn)}</p></PanelSection>
        {change.note || change.code ? (
          <PanelSection title="Keterangan">
            <div className="space-y-1.5 rounded-lg border bg-background px-4 py-3">
              {change.note ? <p className="break-words">{change.note}</p> : null}
              {change.code ? <p className="text-xs text-muted-foreground">Kode <span className="font-mono break-all">{change.code}</span></p> : null}
            </div>
          </PanelSection>
        ) : null}
        {change.orderId ? <Link className="font-medium text-primary hover:underline" to={orderPath(change, change.orderId)}>Buka pesanan {change.orderId}</Link> : null}
        {change.conversationId ? <Link className="font-medium text-primary hover:underline" to={chatPath(change, change.conversationId)}>Buka percakapannya</Link> : null}
      </PanelBody>
      {change.status === "failed" || change.status === "unknown" ? <PanelFooter><ChangeActions key={change.id} change={change} sendOn={sendOn} /></PanelFooter> : null}
    </>
  )
}
