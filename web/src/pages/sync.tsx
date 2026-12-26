import { useState } from "react"
import { useSearchParams } from "react-router"

import { ActivityTimeline } from "@/components/sync/activity-timeline"
import { ChangePanel } from "@/components/sync/change-panel"
import { ChangeTable } from "@/components/sync/change-table"
import { SendSwitch } from "@/components/sync/send-switch"
import { LoadError, LoadingRows } from "@/components/shared/page"
import { FilterTabs, PanelHint, Workspace } from "@/components/shared/workspace"
import { useWide } from "@/hooks/use-wide"
import type { ChangeStatus, QueueData, ShopRef } from "@/lib/api"
import { shopKey, shortShopName } from "@/lib/format"
import { useApi, useSession, useShops } from "@/lib/queries"
import { useOpenRow } from "@/lib/use-panel"

type QueueTab = "perlu-dicek" | "menunggu" | "terkirim" | "semua"
type Tab = QueueTab | "aktivitas"

const QUEUE_TABS: Array<{ tab: QueueTab; label: string; statuses: ChangeStatus[] | null; empty: string }> = [
  { tab: "perlu-dicek", label: "Perlu dicek", statuses: ["failed", "unknown"], empty: "Tidak ada yang perlu dicek" },
  { tab: "menunggu", label: "Menunggu", statuses: ["pending", "sending"], empty: "Tidak ada perubahan yang menunggu" },
  { tab: "terkirim", label: "Terkirim", statuses: ["sent"], empty: "Belum ada perubahan yang terkirim" },
  { tab: "semua", label: "Semua", statuses: null, empty: "Belum ada perubahan" },
]

const isTab = (value: string | null): value is Tab => value === "aktivitas" || QUEUE_TABS.some((t) => t.tab === value)

export function SyncPage() {
  const sendOn = useSession().data?.sendOn ?? false
  const queue = useApi<QueueData>("/api/queue", (d) => d.counts.sending > 0 || (sendOn && d.counts.pending > 0))
  const [params, setParams] = useSearchParams()
  const counts = queue.data?.counts
  const countOf = (statuses: ChangeStatus[] | null) =>
    counts && statuses ? statuses.reduce((sum, s) => sum + counts[s], 0) : null

  // Picked once, so resolving the last problem does not move the seller to another tab.
  const [firstTab, setFirstTab] = useState<QueueTab | null>(null)
  if (firstTab === null && counts) {
    setFirstTab(counts.failed + counts.unknown > 0 ? "perlu-dicek" : counts.pending + counts.sending > 0 ? "menunggu" : "semua")
  }
  const wanted = params.get("tab")
  const tab: Tab = isTab(wanted) ? wanted : (firstTab ?? "semua")

  const wide = useWide()
  const shops = useShops().data?.shops ?? []
  const shopLabel = (ref: ShopRef) => shortShopName(shops.find((s) => shopKey(s) === shopKey(ref)) ?? ref, shops)
  const view = QUEUE_TABS.find((t) => t.tab === tab)
  const rows = queue.data?.rows.filter((r) => view?.statuses?.includes(r.status) ?? true) ?? []
  const opened = params.get("buka")
  const current = useOpenRow(tab, opened, rows[0] ? String(rows[0].id) : null)
  // Looked up in all changes: one that was just solved stays open and shows its result.
  const change = queue.data?.rows.find((r) => String(r.id) === current)

  return (
    <Workspace
      title="Sinkronisasi" description="Perubahan yang dikirim dari dashboard ini ke toko."
      top={<>
        <SendSwitch queue={queue} />
        <FilterTabs<Tab> label="Saringan perubahan" value={tab} onChange={(next) => setParams({ tab: next })}
          tabs={[
            ...QUEUE_TABS.map((t) => ({ value: t.tab, label: t.label, count: t.tab === "terkirim" ? null : countOf(t.statuses) })),
            { value: "aktivitas", label: "Catatan aktivitas" },
          ]} />
        {view && queue.error ? <LoadError error={queue.error} retry={() => void queue.refetch()} title="Daftar perubahan belum bisa dimuat" /> : null}
      </>}
      listLabel={view ? "Daftar perubahan" : "Catatan aktivitas"} panelLabel="Panel perubahan"
      open={view !== undefined && opened !== null && change !== undefined}
      onBack={() => setParams({ tab })}
      panel={!view ? null : change ? <ChangePanel change={change} shopLabel={shopLabel(change)} sendOn={sendOn} />
        : <PanelHint>{queue.data && rows.length === 0 ? "Tidak ada perubahan untuk ditampilkan." : "Pilih perubahan di daftar untuk melihat keterangannya."}</PanelHint>}
    >
      {!view ? <ActivityTimeline /> : queue.data ? (
        <ChangeTable
          rows={rows} emptyTitle={view.empty} sendOn={sendOn} shopLabel={shopLabel} active={change?.id ?? null}
          total={countOf(view.statuses) ?? Object.values(queue.data.counts).reduce((sum, n) => sum + n, 0)}
          onOpen={(id) => setParams({ tab, buka: String(id) }, { replace: wide })}
        />
      ) : queue.error ? null : <LoadingRows />}
    </Workspace>
  )
}
