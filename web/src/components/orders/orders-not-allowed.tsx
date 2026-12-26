import { LockIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import type { Shop } from "@/lib/api"
import { shopName } from "@/lib/format"

/** Names the shops whose orders cannot be read, so a shop never just goes missing from the list. */
export function OrdersNotAllowed({ shops }: { shops: Shop[] }) {
  const closed = shops.filter((s) => !s.caps.includes("orders"))
  if (closed.length === 0) return null
  return (
    <Alert className="rounded-none border-0 border-b bg-muted px-4 md:px-5">
      <LockIcon />
      <AlertTitle>Pesanan {closed.map(shopName).join(", ")} belum bisa dibaca</AlertTitle>
      <AlertDescription>
        Izin baca pesanannya belum ada. Sambungkan ulang toko itu di Cuan Insight (app.cuaninsight.com), lalu tekan
        Muat ulang daftar toko di halaman Toko.
      </AlertDescription>
    </Alert>
  )
}
