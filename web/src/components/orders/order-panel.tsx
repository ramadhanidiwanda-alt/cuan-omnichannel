import { AlertTriangleIcon, ChevronDownIcon, ChevronUpIcon, DownloadIcon } from "lucide-react"
import { Link } from "react-router"

import { useLabel } from "@/components/orders/label"
import { Deadline } from "@/components/orders/order-list"
import { canLabel, canShip } from "@/components/orders/rules"
import { ShipForm } from "@/components/orders/ship-form"
import { ChangeBadge, OrderBadge } from "@/components/shared/badges"
import { LoadError, LoadingRows } from "@/components/shared/page"
import { Fact, Facts, PANEL_LIST, PanelBody, PanelFooter, PanelHint, PanelSection, PanelTitle } from "@/components/shared/workspace"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { ApiError, shopApi, type Change, type OrderDetail, type OrderStatus, type Shop } from "@/lib/api"
import { money, number, PLATFORM, shopName, time } from "@/lib/format"
import { useApi, useSession } from "@/lib/queries"
import { cn } from "@/lib/utils"

interface PanelProps { shop: Shop; orderId: string; position: string | null; onPrevious: (() => void) | null; onNext: (() => void) | null }

/** One order: what it is, what was done from here, and the shipping form. Mount it with a key per order. */
export function OrderPanel({ shop, orderId, position, onPrevious, onNext }: PanelProps) {
  const query = useApi<OrderDetail>(`${shopApi(shop)}/orders/${encodeURIComponent(orderId)}`)
  if (!query.data) {
    return query.error instanceof ApiError && query.error.status === 404
      ? <PanelHint>Pesanan {orderId} tidak ditemukan. Muat ulang daftar pesanan toko ini, lalu buka lagi.</PanelHint>
      : query.error ? <LoadError error={query.error} retry={() => void query.refetch()} /> : <LoadingRows />
  }
  return (
    <>
      {query.error ? <LoadError title="Data terbaru belum bisa dimuat" error={query.error} retry={() => void query.refetch()} /> : null}
      <Detail shop={shop} data={query.data} top={
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-xs text-muted-foreground">{shopName(shop)}{position ? ` · ${position}` : ""}</span>
          <span className="flex shrink-0 gap-1.5">
            <Button size="icon-sm" variant="outline" aria-label="Pesanan sebelumnya" disabled={!onPrevious} onClick={() => onPrevious?.()}><ChevronUpIcon /></Button>
            <Button size="icon-sm" variant="outline" aria-label="Pesanan berikutnya" disabled={!onNext} onClick={() => onNext?.()}><ChevronDownIcon /></Button>
          </span>
        </div>
      } />
    </>
  )
}

const STEPS: Array<[OrderStatus, string]> = [["ready_to_ship", "Perlu dikirim"], ["processing", "Diproses"], ["shipped", "Dikirim"], ["completed", "Selesai"]]

function Steps({ status }: { status: OrderStatus }) {
  const at = STEPS.findIndex(([s]) => s === status)
  if (at < 0) return null
  return (
    <ol className="flex gap-1">
      {STEPS.map(([key, label], i) => (
        <li key={key} aria-current={i === at ? "step" : undefined} className={cn("flex-1 text-xs", i === at ? "font-semibold" : "text-muted-foreground")}>
          <span aria-hidden className={cn("mb-1 block h-1 rounded-full", i <= at ? "bg-primary" : "bg-border")} />{label}
        </li>
      ))}
    </ol>
  )
}

function Detail({ shop, data, top }: { shop: Shop; data: OrderDetail; top: React.ReactNode }) {
  const { order, lines, caps, actions } = data
  const sendOn = useSession().data?.sendOn ?? false
  const label = useLabel(shop)
  const open = actions.find((a) => a.kind === "ship" && (a.status === "unknown" || a.status === "pending" || a.status === "sending"))
  const lastShip = actions.find((a) => a.kind === "ship" && a.status !== "superseded")?.status ?? null
  const lastLabel = actions.find((a) => a.kind === "label" && a.status !== "superseded")?.status ?? null
  const ship = canShip(caps, order.status, open?.status ?? lastShip)
  const labelButton = canLabel(caps, order.status) ? (
    <Button type="button" size="lg" variant="outline" disabled={label.busy !== null} onClick={() => void label.run(order.orderId, lastLabel)}>
      {label.busy ? <Spinner /> : <DownloadIcon />} {shop.platform === "tiktok_shop" || lastLabel === "sent" ? "Unduh label" : "Buat label"}
    </Button>
  ) : null
  const outside = !caps.includes("ship") && order.status === "ready_to_ship"

  return (
    <>
      <PanelBody>
        <div className="flex flex-col gap-2.5">
          {top}
          <div className="flex items-start justify-between gap-3"><PanelTitle mono>{order.orderId}</PanelTitle><OrderBadge status={order.status} /></div>
          <Steps status={order.status} />
        </div>
        {open ? <OpenShipment change={open} sendOn={sendOn} /> : null}
        <Facts>
          <Fact name="Kirim sebelum"><Deadline shipBy={order.shipBy} active={order.status === "ready_to_ship"} /></Fact>
          <Fact name="Total"><span className="tabular-nums">{money(order.total)}</span></Fact>
          <Fact name="Kurir">{order.carrier ?? "Belum ada"}</Fact>
          <Fact name="Resi">{order.trackingNumber ? <span className="font-mono text-[13px]">{order.trackingNumber}</span> : "Belum ada"}</Fact>
          <Fact name="Dibuat">{time(order.createdAt)}</Fact>
        </Facts>
        <PanelSection title="Barang">
          <ul className={PANEL_LIST}>
            {lines.map((line, i) => (
              <li key={i} className="flex gap-3 px-3.5 py-2.5">
                <span className="min-w-6 font-semibold tabular-nums">{number(line.quantity)}×</span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium break-words">{line.name}</p>
                  <p className="text-xs break-words text-muted-foreground">{line.sku ? <>SKU toko <span className="font-mono">{line.sku}</span></> : "Tanpa SKU di toko"}</p>
                  <p className={cn("text-xs", line.masterSku ? "text-muted-foreground" : "text-[#7f4500]")}>{line.effect}</p>
                  {line.masterSku ? null : <Link to={`/produk?${new URLSearchParams({ toko: `${shop.platform}:${shop.shopId}`, belum: "1", ...(line.sku ? { q: line.sku } : {}) })}`} className="text-[13px] font-medium text-primary hover:underline">Pasangkan</Link>}
                </div>
              </li>
            ))}
          </ul>
        </PanelSection>
        <PanelSection title="Yang dilakukan dari dashboard ini">
          {actions.length ? (
            <ul className="flex flex-col gap-2.5">
              {actions.map((a) => (
                <li key={a.id} className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium break-words">{a.summary}</p>
                    <p className="text-xs text-muted-foreground">{time(a.createdAt)}{a.note ? ` · ${a.note}` : ""}</p>
                  </div>
                  <ChangeBadge status={a.status} sendOn={sendOn} />
                </li>
              ))}
            </ul>
          ) : <p className="text-muted-foreground">Belum ada pengiriman atau label yang diatur dari sini.</p>}
        </PanelSection>
      </PanelBody>
      {ship || labelButton || outside ? (
        <PanelFooter>
          {outside ? <p className="text-muted-foreground">Pengiriman {PLATFORM[shop.platform]} tidak bisa diatur dari sini. Atur langsung di {PLATFORM[shop.platform]}, lalu statusnya ikut berubah di daftar ini.</p> : null}
          {ship ? <ShipForm shop={shop} orderId={order.orderId} extra={labelButton} /> : labelButton}
        </PanelFooter>
      ) : null}
    </>
  )
}

function OpenShipment({ change, sendOn }: { change: Change; sendOn: boolean }) {
  const unknown = change.status === "unknown"
  return (
    <Alert className={cn("border-0", unknown ? "bg-[#ffefd0] text-[#5a3000]" : "bg-secondary")}>
      <AlertTriangleIcon />
      <AlertTitle>{unknown ? "Hasil pengiriman sebelumnya belum pasti" : sendOn ? "Pengiriman sebelumnya belum selesai" : "Pengiriman sudah dicatat, belum dikirim ke toko"}</AlertTitle>
      <AlertDescription className="text-inherit">
        {unknown ? "Jangan atur kirim ulang. Pesanan ini mungkin sudah diatur di toko. " : "Jangan atur kirim ulang. "}
        <Link to={`/sinkronisasi?tab=${unknown ? "perlu-dicek" : "menunggu"}&buka=${change.id}`}>Periksa di Sinkronisasi</Link>
      </AlertDescription>
    </Alert>
  )
}
