import { Link } from "react-router"

import { ToneBadge, type Tone } from "@/components/shared/badges"
import { Button } from "@/components/ui/button"
import type { HomeData } from "@/lib/api"
import { ago, number, PLATFORM, shopKey, shortShopName } from "@/lib/format"

interface Task { key: string; tone: Tone; tag: string; title: string; note: string; action: string; to: string }

/** What needs the seller, most urgent first. Orders are named per shop, never added up across shops. */
function tasksOf(data: HomeData, sendOn: boolean): Task[] {
  const orderShops = data.shops.filter((s) => s.caps.includes("orders"))
  const orders = (s: HomeData["shops"][number], due: string) => `/pesanan?toko=${encodeURIComponent(shopKey(s))}&due=${due}`
  const tasks: Task[] = []
  for (const s of orderShops) {
    if (!s.due.late) continue
    const can = s.caps.includes("ship")
    tasks.push({
      key: `late-${shopKey(s)}`, tone: "bad", tag: "Terlambat", title: `${number(s.due.late)} pesanan ${shortShopName(s, data.shops)} lewat tenggat`,
      note: `Paling lama ${ago(s.firstDue)}.${can ? "" : ` Atur pengirimannya di ${PLATFORM[s.platform]}.`}`,
      action: can ? "Atur kirim" : "Lihat", to: orders(s, "late"),
    })
  }
  const { failed, unknown, pending } = data.queue
  if (unknown) tasks.push({ key: "unknown", tone: "warn", tag: "Belum pasti", title: `${number(unknown)} perubahan belum pasti hasilnya`, note: "Toko mungkin sudah menerapkannya. Periksa sebelum mengulang.", action: "Periksa", to: "/sinkronisasi?tab=perlu-dicek" })
  if (failed) tasks.push({ key: "failed", tone: "bad", tag: "Gagal", title: `${number(failed)} perubahan gagal dikirim`, note: "Baca sebabnya, lalu coba lagi.", action: "Buka", to: "/sinkronisasi?tab=perlu-dicek" })
  for (const s of data.shops) {
    const what = [s.orders.error ? "Pesanan" : null, s.products.error ? "Produk" : null].filter(Boolean).join(" dan ")
    if (what) tasks.push({
      key: `load-${shopKey(s)}`, tone: "bad", tag: "Gagal dimuat", title: `${what} ${shortShopName(s, data.shops)} belum bisa dimuat`,
      note: (s.orders.error ?? s.products.error)!.message, action: "Buka toko", to: `/toko?toko=${encodeURIComponent(shopKey(s))}`,
    })
  }
  for (const s of orderShops) {
    if (s.due.h6) tasks.push({
      key: `h6-${shopKey(s)}`, tone: "warn", tag: "< 6 jam", title: `${number(s.due.h6)} pesanan ${shortShopName(s, data.shops)} harus dikirim dalam 6 jam`,
      note: "Kerjakan sebelum pesanan lain.", action: "Buka", to: orders(s, "h6"),
    })
  }
  const empty = data.lowStock.items.filter((i) => i.sellable === 0).length
  if (empty) tasks.push({
    key: "empty", tone: "warn", tag: "Stok habis", title: `${number(empty)}${empty === data.lowStock.items.length && data.lowStock.count > empty ? " atau lebih" : ""} SKU habis dijual`,
    note: "Tambah stoknya, atau biarkan kosong di toko.", action: "Isi stok", to: "/stok?filter=menipis",
  })
  if (data.unmapped) tasks.push({ key: "unmapped", tone: "info", tag: "Pasangkan", title: `${number(data.unmapped)} produk belum dipasangkan`, note: "Stoknya belum ikut diatur dari sini.", action: "Pasangkan", to: "/produk?belum=1" })
  if (pending && !sendOn) tasks.push({ key: "pending", tone: "neutral", tag: "Dicatat", title: `${number(pending)} perubahan belum dikirim ke toko`, note: "Mode uji sedang aktif, jadi perubahan hanya dicatat.", action: "Lihat", to: "/sinkronisasi?tab=menunggu" })
  return tasks
}

export function TaskList({ data, sendOn }: { data: HomeData; sendOn: boolean }) {
  const tasks = tasksOf(data, sendOn)
  const unread = data.shops.some((s) => s.caps.includes("orders") && !s.orders.lastOkAt)
  return (
    <section className="space-y-2.5">
      <div>
        <h2 className="text-[15px] font-semibold">Kerjakan sekarang</h2>
        {tasks.length ? <p className="text-[13px] text-muted-foreground">{number(tasks.length)} hal, yang paling mendesak di atas.</p> : null}
      </div>
      {tasks.length ? (
        <ol className="divide-y rounded-lg border bg-background">
          {tasks.map((t) => (
            <li key={t.key} className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 px-3.5 py-2.5 sm:flex-nowrap">
              <span className="w-full shrink-0 sm:w-27"><ToneBadge tone={t.tone}>{t.tag}</ToneBadge></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium break-words">{t.title}</span>
                <span className="block text-xs break-words text-muted-foreground">{t.note}</span>
              </span>
              <Button asChild size="sm" variant="outline" className="min-w-24"><Link to={t.to} aria-label={`${t.action}: ${t.title}`}>{t.action}</Link></Button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="rounded-lg border bg-background px-6 py-10 text-center text-sm text-muted-foreground">
          {unread ? "Pesanan belum selesai dimuat, jadi belum diketahui apakah ada yang mendesak." : "Tidak ada yang mendesak. Semua pesanan dan perubahan sudah beres."}
        </p>
      )}
    </section>
  )
}
