import type { ReactNode } from "react"
import { HistoryIcon, InfoIcon, TriangleAlertIcon } from "lucide-react"
import { useLocation } from "react-router"

import type { Slot } from "@/components/charts"
import { EmptyState, LoadError } from "@/components/shared/page"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import type { Shop, ShopRef } from "@/lib/api"
import { dayLabelLong, number, shopKey } from "@/lib/format"
import type { Quality } from "@/lib/reports"
import { cn } from "@/lib/utils"

/** Chart cards: one column, two from a laptop up. Give a card `lg:col-span-2` for the full width. */
export function ReportGrid({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("grid grid-cols-1 items-stretch gap-5 lg:grid-cols-2 [&>*]:min-w-0", className)} {...props} />
}

/** A row of StatTiles in one frame. The gaps show the frame colour, so give it 2 or 4 tiles. */
export function TileGrid({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("grid grid-cols-1 gap-px overflow-hidden rounded-xl border bg-border min-[420px]:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0", className)} {...props} />
}

/** Colour of a shop. Pass every known shop, not only the filtered ones, so a filter never changes the colour. From the fifth shop on (of six or more) the slot is shared by "Lainnya". */
export function SHOP_SLOT(shop: ShopRef, shops: ShopRef[]): Slot {
  const keys = [...new Set(shops.map(shopKey))].sort()
  const at = keys.indexOf(shopKey(shop))
  return (at < 0 ? 5 : Math.min(at, 4) + 1) as Slot
}

/** Change against the period before; null when there is nothing fair to compare with. */
export function changeRatio(value: number | null, before: number | null | undefined): number | null {
  return value === null || before === null || before === undefined || before <= 0 ? null : value / before - 1
}

/** A link to another report tab that keeps the chosen period and shop. */
export function useTabLink() {
  const { search } = useLocation()
  return (tab: string) => `/laporan/${tab}${search}`
}

/** False for a day before the first complete one: its zero means "not read", not "nothing sold". */
export const isKnownDay = (date: string, quality: Quality) => quality.dataFrom !== null && date >= quality.dataFrom

/** What counts as sales, for the (i) next to the first sales figure of a page. */
export const SALES_INFO = "Harga barang × jumlah, dari pesanan yang dibuat di periode ini. Pesanan yang belum dibayar atau dibatalkan tidak dihitung. Hari mengikuti WIB."
/** The first and last column of a weekly chart look low without being low. Said once per page. */
export const PART_WEEKS = "Minggu pertama dan terakhir bisa tidak penuh."

function Note({ tone, icon: Icon, children }: { tone: "info" | "warn" | "bad"; icon: typeof InfoIcon; children: ReactNode }) {
  const look = { info: "bg-info-soft text-info", warn: "bg-warn-soft text-warn", bad: "bg-bad-soft text-bad" }[tone]
  return <li className={cn("flex items-start gap-2.5 rounded-lg px-3 py-2 text-[13px]", look)}><Icon aria-hidden className="mt-0.5 size-4 shrink-0" /><span className="min-w-0">{children}</span></li>
}

/** Says what is missing behind the numbers. Renders nothing when they are complete. */
export function QualityNote({ quality, from }: { quality: Quality; /** First day of the period, to name the days without data. */ from?: string }) {
  const { history, dataFrom, ordersWithoutPrice, otherCurrency, unreadOrders } = quality
  const progress = `${number(history.doneDays)} dari ${number(history.totalDays)} hari`
  const notes: ReactNode[] = []
  if (history.state === "running") notes.push(<Note key="h" tone="info" icon={HistoryIcon}><strong>Riwayat pesanan masih dimuat</strong> ({progress}). Angka di bawah masih bisa bertambah.</Note>)
  if (history.state === "waiting") notes.push(<Note key="h" tone="info" icon={HistoryIcon}><strong>Riwayat pesanan menunggu dimuat</strong> ({progress}). Angka di bawah belum lengkap.</Note>)
  if (history.state === "failed") notes.push(<Note key="h" tone="bad" icon={TriangleAlertIcon}><strong>Riwayat pesanan gagal dimuat</strong> ({progress} sudah masuk). Angka di bawah belum lengkap.</Note>)
  if (from && dataFrom && dataFrom > from) notes.push(<Note key="d" tone="warn" icon={InfoIcon}>Data lengkap baru ada sejak {dayLabelLong(dataFrom)}. Hari sebelum itu belum diketahui, bukan nol.</Note>)
  if (ordersWithoutPrice) notes.push(<Note key="p" tone="warn" icon={InfoIcon}>{number(ordersWithoutPrice)} pesanan punya barang tanpa harga. Barang itu belum masuk omzet.</Note>)
  if (otherCurrency) notes.push(<Note key="c" tone="warn" icon={InfoIcon}>{number(otherCurrency)} pesanan atau barang memakai mata uang selain rupiah dan tidak dihitung.</Note>)
  if (unreadOrders) notes.push(<Note key="u" tone="warn" icon={InfoIcon}>{number(unreadOrders)} pesanan belum bisa dibaca dari toko, jadi mungkin belum masuk angka di bawah. Nomornya ada di halaman Toko.</Note>)
  return notes.length ? <ul aria-label="Kelengkapan data" className="space-y-2">{notes}</ul> : null
}

interface QueryLike<T> { data: T | undefined; error: { message: string } | null; refetch: () => unknown; isPlaceholderData?: boolean }

/**
 * Loading, failed, first load and ready, each with its own look. `children` gets the data.
 * needsOrders={false} is for a page that also has something to show before any order was read, such as stock.
 */
export function ReportState<T extends object>({ query, needsOrders = true, children }: { query: QueryLike<T>; needsOrders?: boolean; children: (data: T) => ReactNode }) {
  const { data, error } = query
  const failed = error ? (
    <div className="overflow-hidden rounded-lg border">
      <LoadError title={data ? "Angka terbaru belum bisa dimuat" : "Laporan belum bisa dimuat"} error={{ message: `${error.message}${data ? " Yang tampil adalah angka terakhir yang berhasil dimuat." : ""}` }} retry={() => void query.refetch()} />
    </div>
  ) : null
  if (!data) {
    return failed ?? (
      <div role="status" aria-label="Sedang memuat laporan" className="space-y-5">
        <TileGrid>{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28 rounded-none bg-card" />)}</TileGrid>
        <ReportGrid><Skeleton className="h-72 border bg-card lg:col-span-2" /><Skeleton className="h-60 border bg-card" /><Skeleton className="h-60 border bg-card" /></ReportGrid>
      </div>
    )
  }
  const quality = (data as { quality?: Quality }).quality
  if (needsOrders && quality && quality.dataFrom === null) return <>{failed}<FirstLoad history={quality.history} /></>
  return (
    <div className="space-y-5">
      {failed}
      {/* The old numbers stay in place while the next period is read, but they never look current. */}
      {query.isPlaceholderData ? <p role="status" className="flex items-center gap-2 text-[13px] text-muted-foreground"><Spinner aria-hidden /> Memuat angka untuk pilihan baru…</p> : null}
      <div aria-busy={query.isPlaceholderData || undefined} className={cn("space-y-5 transition-opacity", query.isPlaceholderData && "pointer-events-none opacity-45")}>{children(data)}</div>
    </div>
  )
}

function FirstLoad({ history }: { history: Quality["history"] }) {
  if (history.state === "failed") return <EmptyState icon={TriangleAlertIcon} title="Riwayat pesanan gagal dimuat">Laporan dihitung dari pesanan, dan belum ada pesanan yang terbaca. Periksa halaman Toko, lalu muat ulang.</EmptyState>
  if (history.state === "done") return <EmptyState title="Belum ada pesanan">Laporan terisi sendiri setelah ada pesanan di toko.</EmptyState>
  return (
    <EmptyState icon={HistoryIcon} title={history.state === "running" ? "Riwayat pesanan sedang dimuat" : "Riwayat pesanan belum dimuat"}>
      {history.totalDays ? `${number(history.doneDays)} dari ${number(history.totalDays)} hari sudah masuk. ` : ""}Laporan muncul di sini begitu pesanan pertama terbaca.
    </EmptyState>
  )
}

export type NamedShop = Pick<Shop, "platform" | "shopId" | "name">
