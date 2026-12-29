import { useState } from "react"
import { ChevronRightIcon, TriangleAlertIcon } from "lucide-react"
import { Link } from "react-router"

import { HomeCard } from "@/components/home/home-card"
import { Button } from "@/components/ui/button"
import type { HomeData } from "@/lib/api"
import { ago, number, PLATFORM, shopKey, shortShopName } from "@/lib/format"
import { cn } from "@/lib/utils"

/** count stands in front of the row; null for something that is not counted, such as a failed load. */
interface Task { key: string; bad?: boolean; count: number | null; title: string; note: string; to: string }

/** What needs the seller, most urgent first. Orders are named per shop, never added up across shops. */
function tasksOf(data: HomeData, sendOn: boolean): Task[] {
  const orderShops = data.shops.filter((s) => s.caps.includes("orders"))
  const orders = (s: HomeData["shops"][number], due: string) => `/pesanan?toko=${encodeURIComponent(shopKey(s))}&due=${due}`
  const tasks: Task[] = []
  for (const s of orderShops) {
    if (!s.due.late) continue
    tasks.push({
      key: `late-${shopKey(s)}`, bad: true, count: s.due.late, title: `Pesanan ${shortShopName(s, data.shops)} lewat tenggat`,
      note: `Paling lama ${ago(s.firstDue)}.${s.caps.includes("ship") ? "" : ` Atur pengirimannya di ${PLATFORM[s.platform]}.`}`, to: orders(s, "late"),
    })
  }
  const { failed, unknown, pending } = data.queue
  if (unknown) tasks.push({ key: "unknown", bad: true, count: unknown, title: "Perubahan belum pasti hasilnya", note: "Toko mungkin sudah menerapkannya. Periksa sebelum mengulang.", to: "/sinkronisasi?tab=perlu-dicek" })
  if (failed) tasks.push({ key: "failed", bad: true, count: failed, title: "Perubahan gagal dikirim", note: "Baca sebabnya, lalu coba lagi.", to: "/sinkronisasi?tab=perlu-dicek" })
  for (const s of data.shops) {
    const what = [s.orders.error ? "Pesanan" : null, s.products.error ? "Produk" : null].filter(Boolean).join(" dan ")
    if (what) tasks.push({
      key: `load-${shopKey(s)}`, bad: true, count: null, title: `${what} ${shortShopName(s, data.shops)} belum bisa dimuat`,
      note: (s.orders.error ?? s.products.error)!.message, to: `/toko?toko=${encodeURIComponent(shopKey(s))}`,
    })
  }
  for (const s of orderShops) {
    if (s.unreadOrders.length) tasks.push({
      key: `unread-${shopKey(s)}`, bad: true, count: s.unreadOrders.length, title: `Pesanan ${shortShopName(s, data.shops)} belum bisa dibaca`,
      note: `Dicoba lagi otomatis. Sementara itu, lihat langsung di ${PLATFORM[s.platform]}.`, to: `/toko?toko=${encodeURIComponent(shopKey(s))}`,
    })
  }
  for (const s of orderShops) {
    if (s.due.h6) tasks.push({
      key: `h6-${shopKey(s)}`, count: s.due.h6, title: `Pesanan ${shortShopName(s, data.shops)} harus dikirim dalam 6 jam`,
      note: "Kerjakan sebelum pesanan lain.", to: orders(s, "h6"),
    })
  }
  const empty = data.lowStock.items.filter((i) => i.sellable === 0).length
  if (empty) tasks.push({
    key: "empty", count: empty, title: `SKU${empty === data.lowStock.items.length && data.lowStock.count > empty ? " atau lebih" : ""} habis dijual`,
    note: "Tambah stoknya, atau biarkan kosong di toko.", to: "/stok?filter=menipis",
  })
  if (data.unmapped) tasks.push({ key: "unmapped", count: data.unmapped, title: "Produk belum dipasangkan", note: "Stoknya belum ikut diatur dari sini.", to: "/produk?belum=1" })
  if (pending && !sendOn) tasks.push({ key: "pending", count: pending, title: "Perubahan belum dikirim ke toko", note: "Mode uji sedang aktif, jadi perubahan hanya dicatat.", to: "/sinkronisasi?tab=menunggu" })
  return tasks
}

const FEW = 5

export function TaskList({ data, sendOn, className }: { data: HomeData; sendOn: boolean; className?: string }) {
  const [all, setAll] = useState(false)
  const tasks = tasksOf(data, sendOn)
  const unread = data.shops.some((s) => s.caps.includes("orders") && !s.orders.lastOkAt)
  // One hidden row would cost as much room as the button.
  const shown = all || tasks.length <= FEW + 1 ? tasks : tasks.slice(0, FEW)
  return (
    <HomeCard title="Kerjakan dulu" note={tasks.length ? "Dari semua toko, yang paling mendesak di atas." : undefined} className={className}>
      {tasks.length ? <>
        <ol className="divide-y">
          {shown.map((t) => (
            <li key={t.key}>
              <Link to={t.to} className="-mx-2 flex min-h-15 items-center gap-3 rounded-lg px-2 py-2.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                <span className={cn("flex w-8 shrink-0 justify-end text-xl leading-6 font-semibold tabular-nums", t.bad && "text-bad")}>{t.count === null ? <TriangleAlertIcon aria-label="Gagal" className="size-5" /> : number(t.count)}</span>
                <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{t.title}</span><span className="block text-[13px] text-muted-foreground">{t.note}</span></span>
                <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ol>
        {shown.length < tasks.length || all ? <Button variant="ghost" size="sm" className="mt-1 -ml-2 text-primary" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Tampilkan sedikit" : `Tampilkan ${number(tasks.length - shown.length)} lagi`}</Button> : null}
      </> : <p className="py-6 text-sm text-muted-foreground">
        {unread ? "Pesanan belum selesai dimuat, jadi belum diketahui apakah ada yang mendesak." : "Tidak ada yang mendesak. Semua pesanan dan perubahan sudah beres."}
      </p>}
    </HomeCard>
  )
}
