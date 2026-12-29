import { useState } from "react"
import { useNavigate } from "react-router"

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { post, type Change } from "@/lib/api"
import { orderPath } from "@/lib/format"
import { useWrite } from "@/lib/queries"

type Action = "check" | "retry" | "resend"

export function ChangeActions({ change, sendOn }: { change: Change; sendOn: boolean }) {
  const navigate = useNavigate()
  const [confirming, setConfirming] = useState<"retry" | "resend" | null>(null)
  const releaseShip = change.kind === "ship"
  const write = useWrite(
    (action: Action) => post(`/api/queue/${change.id}/${action}`),
    // A released shipment is not sent again by itself: the seller picks the option again on the order.
    () => { if (releaseShip && write.variables === "resend" && change.orderId) navigate(orderPath(change, change.orderId)) },
  )

  const canCheck = change.status === "unknown" && change.kind !== "label"
  const canResend = canCheck && change.check === "mismatch"
  const canRetry = change.status === "failed"
  if (change.status === "unknown" && change.kind === "label") {
    return <p className="text-muted-foreground">Label tidak bisa diperiksa otomatis. Cek di dasbor toko sebelum membuat ulang.</p>
  }
  if (!canCheck && !canRetry) return null

  const resendText = releaseShip ? "Lepas, lalu atur lagi" : "Kirim ulang"
  const confirmText = confirming === "retry" ? "Coba lagi" : resendText
  const consequence = confirming === "resend" && releaseShip
    ? "Catatan pengiriman ini dilepas dan tidak ada yang dikirim sekarang. Sesudahnya Anda memilih cara kirim lagi di halaman pesanan. Pastikan di dasbor toko bahwa pesanan ini memang belum diatur, supaya tidak diatur dua kali."
    : sendOn
      ? change.kind === "message" ? "Teks yang sama akan dikirim lagi ke pembeli." : "Perubahan ini akan dikirim lagi ke toko asli."
      : "Mode uji: perubahan hanya dicatat, belum dikirim ke toko."

  return (
    <div className="flex flex-col gap-2">
      {canCheck ? (
        <>
          <Button size="lg" variant={canResend ? "outline" : "default"} disabled={write.isPending} onClick={() => write.mutate("check")}>{write.isPending ? <Spinner /> : null}Periksa di toko</Button>
          <p className="text-xs text-muted-foreground">{change.kind === "message" ? "Hanya membaca percakapannya." : "Hanya membaca keadaan di toko."} Tidak ada yang dikirim.</p>
        </>
      ) : null}
      {canResend ? <Button size="lg" disabled={write.isPending} onClick={() => setConfirming("resend")}>{resendText}</Button> : null}
      {canRetry ? <Button size="lg" disabled={write.isPending} onClick={() => setConfirming("retry")}>Coba lagi</Button> : null}

      <AlertDialog open={confirming !== null} onOpenChange={(open) => { if (!open) setConfirming(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmText}?</AlertDialogTitle>
            <AlertDialogDescription>{change.summary}. {consequence}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (confirming) write.mutate(confirming) }}>{confirmText}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
