import { BellIcon, BellOffIcon, type LucideIcon } from "lucide-react"

import { Strip } from "@/components/shared/workspace"
import type { ShopsData } from "@/lib/api"

const NOTICE: Record<ShopsData["webhook"], { icon: LucideIcon; title: string; text: string }> = {
  on: { icon: BellIcon, title: "Notifikasi pesanan aktif", text: "Pesanan baru masuk dalam beberapa saat." },
  off: {
    icon: BellOffIcon, title: "Notifikasi pesanan tidak aktif",
    text: "Pesanan dimuat berkala karena alamat publik aplikasi (PUBLIC_URL) belum diisi di server.",
  },
  missing: {
    icon: BellOffIcon, title: "Notifikasi pesanan belum terdaftar",
    text: "Sementara ini pesanan tetap dimuat berkala.",
  },
}

export function WebhookNotice({ state }: { state: ShopsData["webhook"] }) {
  const { icon: Icon, title, text } = NOTICE[state]
  return <Strip tone={state === "on" ? "ok" : "neutral"} icon={Icon}><strong className="font-semibold">{title}.</strong> {text}</Strip>
}
