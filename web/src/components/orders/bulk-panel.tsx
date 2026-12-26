import { useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { DownloadIcon, TruckIcon, XIcon } from "lucide-react"
import { Link } from "react-router"

import { download, fetchLabel, fromOutcome, fromWriteError, type Result } from "@/components/orders/label"
import { canLabel, canShip, deadlineTone } from "@/components/orders/rules"
import { ToneBadge, type Tone } from "@/components/shared/badges"
import { Choice } from "@/components/shared/controls"
import { PANEL_LIST, PanelBody, PanelFooter, PanelTitle } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { RadioGroup } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { get, post, shopApi, type Capability, type OrderRow, type ShippingOption, type ShopRef } from "@/lib/api"
import { ago, number } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useSession } from "@/lib/queries"
import { useLeaveGuard } from "@/lib/use-panel"

/** A snapshot of what was selected, so a list that reloads cannot change a running job. */
export interface BulkJob { kind: "ship" | "label"; shop: ShopRef; caps: Capability[]; orders: OrderRow[]; method?: Method }

type Method = Exclude<ShippingOption["method"], "other">
const METHODS: Array<[Method, string]> = [["pickup", "Dijemput kurir"], ["dropoff", "Antar ke gerai"], ["self", "Kirim sendiri"]]

const STATE: Record<Result["state"], { label: string; tone: Tone }> = {
  ok: { label: "Berhasil", tone: "ok" },
  recorded: { label: "Dicatat", tone: "info" },
  waiting: { label: "Menunggu", tone: "neutral" },
  failed: { label: "Gagal", tone: "bad" },
  unknown: { label: "Belum pasti", tone: "warn" },
  notready: { label: "Belum siap", tone: "warn" },
}

async function shipOne(shop: ShopRef, orderId: string, method: Method): Promise<Result> {
  try {
    const answer = await post(`${shopApi(shop)}/orders/${encodeURIComponent(orderId)}/ship`, { method })
    return fromOutcome(answer.outcome, answer.message)
  } catch (error) {
    return fromWriteError(error)
  }
}

/** What to do with the selected orders. */
export function BulkPanel({ shop, caps, orders, onRemove, onClear, onStart }: {
  shop: ShopRef; caps: Capability[]; orders: OrderRow[]; onRemove: (orderId: string) => void; onClear: () => void; onStart: (job: BulkJob) => void
}) {
  const sendOn = useSession().data?.sendOn
  const [method, setMethod] = useState<Method>("pickup")
  const toShip = orders.filter((o) => canShip(caps, o.status, o.shipping))
  const toLabel = orders.filter((o) => canLabel(caps, o.status))
  const skipped = orders.length - toShip.length
  return (
    <>
      <PanelBody>
        <div className="flex items-center justify-between gap-2">
          <PanelTitle>{number(orders.length)} pesanan dipilih</PanelTitle>
          <Button variant="link" className="px-1" onClick={onClear}>Batal pilih</Button>
        </div>
        <ul className={PANEL_LIST}>
          {orders.map((o) => {
            const tone = o.status === "ready_to_ship" ? deadlineTone(o.shipBy) : null
            return (
              <li key={o.orderId} className="flex items-center gap-2 py-1.5 pr-1.5 pl-3.5">
                <span className="min-w-0 flex-1">
                  <span className="block font-mono text-[12.5px] font-medium break-all">{o.orderId}</span>
                  <span className="block truncate text-xs text-muted-foreground">{o.items[0]?.name ?? "-"}</span>
                </span>
                {o.status === "ready_to_ship" && o.shipBy ? (
                  <span className={cn("shrink-0 text-xs", tone === "late" ? "text-[#a8201a]" : tone === "soon" ? "text-[#7f4500]" : "text-muted-foreground")}>{ago(o.shipBy)}</span>
                ) : null}
                <Button size="icon-sm" variant="ghost" aria-label={`Keluarkan ${o.orderId} dari pilihan`} onClick={() => onRemove(o.orderId)}><XIcon /></Button>
              </li>
            )
          })}
        </ul>
        {caps.includes("ship") && skipped ? <p className="text-muted-foreground">{number(skipped)} pesanan tidak bisa diatur kirim pada keadaan sekarang, jadi dilewati.</p> : null}
      </PanelBody>
      <PanelFooter>
        {caps.includes("ship") ? (
          <>
            <p id="bulk-method" className="text-[13px] font-semibold">Cara kirim untuk semuanya</p>
            <RadioGroup aria-labelledby="bulk-method" value={method} onValueChange={(v) => setMethod(v as Method)}>
              {METHODS.map(([value, label]) => <Choice key={value} value={value}>{label}</Choice>)}
            </RadioGroup>
            <p className="text-xs text-muted-foreground">
              Untuk tiap pesanan dipakai jadwal atau pilihan pertama yang tersedia. Yang perlu isian tambahan tidak diatur; atur satu per satu.
            </p>
          </>
        ) : null}
        <p className="text-xs font-medium">
          {sendOn ? "Ini mengubah toko asli." : "Mode uji: pengiriman dan label baru hanya dicatat, toko tidak berubah."}
          {caps.includes("label") ? " Tiap label diunduh sebagai PDF tersendiri." : ""}
        </p>
        <div className="flex gap-2 *:flex-1">
          {caps.includes("label") ? (
            <Button size="lg" variant="outline" disabled={!toLabel.length} onClick={() => onStart({ kind: "label", shop, caps, orders: toLabel })}><DownloadIcon /> Label ({number(toLabel.length)})</Button>
          ) : null}
          {caps.includes("ship") ? (
            <Button size="lg" disabled={!toShip.length} onClick={() => onStart({ kind: "ship", shop, caps, orders: toShip, method })}><TruckIcon /> {sendOn ? "Atur kirim" : "Catat"} ({number(toShip.length)})</Button>
          ) : null}
        </div>
      </PanelFooter>
    </>
  )
}

/** Runs one job, order by order, and shows what happened to each. */
export function JobPanel({ job, onClose }: { job: BulkJob; onClose: () => void }) {
  const client = useQueryClient()
  const [running, setRunning] = useState(true)
  const [results, setResults] = useState<Record<string, Result>>({})
  const [stopping, setStopping] = useState(false)
  const [fetching, setFetching] = useState<string | null>(null)
  const stop = useRef(false)
  const started = useRef(false)
  const ship = job.kind === "ship"
  useLeaveGuard(running)

  const run = async () => {
    for (const order of job.orders) {
      if (stop.current) break
      const result = ship ? await shipOne(job.shop, order.orderId, job.method ?? "pickup") : await fetchLabel(job.shop, order.orderId, order.label)
      setResults((all) => ({ ...all, [order.orderId]: result }))
      // Without an answer from the server, the next orders would only pile up more unknowns.
      if (result.state === "unknown" && !(await serverAnswers())) break
    }
    setRunning(false)
    void client.invalidateQueries()
  }

  // Runs once. Unmounting (signed out) stops it before the next order.
  useEffect(() => {
    stop.current = false
    if (!started.current) {
      started.current = true
      void run()
    }
    return () => { stop.current = true }
    }, [])

  const fetchAgain = async (orderId: string) => {
    setFetching(orderId)
    const result = await download(job.shop, orderId)
    setResults((all) => ({ ...all, [orderId]: result }))
    setFetching(null)
  }

  const answered = Object.keys(results).length
  const total = job.orders.length
  return (
    <>
      <PanelBody>
        <div role="status">
          <PanelTitle>{ship ? "Atur kirim sekaligus" : "Label sekaligus"}</PanelTitle>
          <p className="mt-1 text-muted-foreground">
            {running ? `${number(Math.min(answered + 1, total))} dari ${number(total)}. Jangan tutup halaman ini.`
              : answered < total ? `Dihentikan. ${number(answered)} dari ${number(total)} pesanan dikerjakan, sisanya belum disentuh.`
              : `Selesai. ${number(total)} pesanan dikerjakan.`}
          </p>
        </div>
        <div aria-hidden className="h-1.5 shrink-0 overflow-hidden rounded-full bg-border">
          <div className="h-full bg-primary transition-[width]" style={{ width: `${(answered / total) * 100}%` }} />
        </div>
        <ul className={PANEL_LIST}>
          {job.orders.map((order, index) => {
            const result = results[order.orderId]
            return (
              <li key={order.orderId} className="flex items-start gap-2 px-3.5 py-2">
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-[12.5px] font-medium break-all">{order.orderId}</div>
                  <div className="text-xs text-muted-foreground">
                    {result?.message ?? (running && index === answered ? "Sedang dikerjakan…" : running ? "Menunggu giliran" : "Belum dikerjakan")}
                  </div>
                </div>
                {result ? <ToneBadge tone={STATE[result.state].tone}>{STATE[result.state].label}</ToneBadge>
                  : running && index === answered ? <Spinner /> : null}
                {result?.download && !running ? (
                  <Button size="icon-sm" variant="outline" aria-label={`Unduh label ${order.orderId}`} disabled={fetching !== null} onClick={() => void fetchAgain(order.orderId)}>
                    {fetching === order.orderId ? <Spinner /> : <DownloadIcon />}
                  </Button>
                ) : null}
              </li>
            )
          })}
        </ul>
        {!running && Object.values(results).some((r) => r.state === "unknown") ? (
          <p>Ada hasil yang belum pasti. Periksa di <Link to="/sinkronisasi" className="underline">Sinkronisasi</Link> sebelum mengulang.</p>
        ) : null}
      </PanelBody>
      <PanelFooter>
        {running ? (
          <Button size="lg" variant="outline" disabled={stopping} onClick={() => { stop.current = true; setStopping(true) }}>{stopping ? "Berhenti setelah pesanan ini…" : "Berhenti"}</Button>
        ) : <Button size="lg" onClick={onClose}>Selesai</Button>}
      </PanelFooter>
    </>
  )
}

async function serverAnswers(): Promise<boolean> {
  return get("/api/session").then(() => true, () => false)
}
