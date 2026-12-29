import { useState } from "react"
import type { UseQueryResult } from "@tanstack/react-query"

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { post, type QueueData } from "@/lib/api"
import { number } from "@/lib/format"
import { useSession, useWrite } from "@/lib/queries"

/** The one switch that decides whether changes reach the real shops. */
export function SendSwitch({ queue }: { queue: UseQueryResult<QueueData> }) {
  const session = useSession()
  const [confirming, setConfirming] = useState(false)
  const write = useWrite((on: boolean) => post("/api/send", { on }))
  const on = session.data?.sendOn ?? false
  // The number of waiting changes must be fresh before sending can be switched on.
  const known = queue.data !== undefined && !queue.isError && !queue.isFetching
  const waiting = queue.data?.counts.pending ?? 0

  const change = (next: boolean) => {
    if (!next) return write.mutate(false)
    setConfirming(true)
    void queue.refetch()
  }

  return (
    <div className="flex items-center gap-3.5 border-b bg-background px-4 py-3 text-sm md:px-5">
        <div className="order-2 min-w-0">
          <label htmlFor="send-switch" className="font-semibold">Kirim perubahan ke toko</label>
          <p className="text-[13px] text-muted-foreground">
            {on
              ? "Aktif. Perubahan stok, harga, pengiriman, label, dan balasan chat dikirim ke toko asli."
              : "Mode uji. Perubahan hanya dicatat di sini, toko tidak diubah."}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Switch id="send-switch" checked={on} disabled={write.isPending || !session.data} onCheckedChange={change} />
        </div>
        {write.isPending ? <Spinner className="order-3" /> : null}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Kirim perubahan ke toko asli?</AlertDialogTitle>
            <AlertDialogDescription>
              {queue.isError
                ? "Jumlah perubahan yang menunggu belum bisa dibaca, jadi pengiriman belum bisa diaktifkan."
                : !known
                  ? "Memeriksa perubahan yang menunggu…"
                  : waiting > 0
                    ? `${number(waiting)} perubahan yang sudah dicatat sedang menunggu dan akan dikirim ke toko asli. Perubahan baru juga langsung dikirim.`
                    : "Tidak ada perubahan yang menunggu. Perubahan baru akan langsung dikirim ke toko asli."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction disabled={!known} onClick={() => write.mutate(true)}>Aktifkan pengiriman</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
