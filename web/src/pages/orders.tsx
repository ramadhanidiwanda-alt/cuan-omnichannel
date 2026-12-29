import { useEffect, useState } from "react"
import { InfoIcon, ShoppingBagIcon, StoreIcon, TriangleAlertIcon } from "lucide-react"
import { Link, useMatch, useNavigate, useSearchParams } from "react-router"

import { BulkPanel, JobPanel, type BulkJob } from "@/components/orders/bulk-panel"
import { OrderList } from "@/components/orders/order-list"
import { OrderPanel } from "@/components/orders/order-panel"
import { OrdersNotAllowed } from "@/components/orders/orders-not-allowed"
import { Pager, SearchBox, Segments, ShopPicker } from "@/components/shared/controls"
import { EmptyState, LoadError, LoadingRows, SyncButton, SyncProblem, UnreadOrders } from "@/components/shared/page"
import { FilterTabs, PanelHint, PlainPage, Strip, Workspace } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { useWide } from "@/hooks/use-wide"
import { post, shopApi, type OrdersData, type OrderStatus, type Shop } from "@/lib/api"
import { DUE, number, ORDER_STATUS, orderPath, PLATFORM, shopKey, shopName } from "@/lib/format"
import { isRunning, useApi, useHome, useSession, useWrite } from "@/lib/queries"
import { useOpenRow } from "@/lib/use-panel"
import { ORDER_ROUTE, rememberShop, useSelectedShop } from "@/lib/use-shop"

const ALL = "semua"
const DEFAULT_TAB: OrderStatus = "ready_to_ship"
const TABS: Array<OrderStatus | typeof ALL> = ["ready_to_ship", "processing", "shipped", "completed", "cancelled", "unpaid", ALL]

export function OrdersPage() {
  const { query, shops, shop, select } = useSelectedShop("orders")

  if (!shop) {
    return (
      <PlainPage title="Pesanan">
        {query.data ? (
          query.data.loading ? <LoadingRows /> : shops.length > 0 ? (
            <EmptyState icon={StoreIcon} title="Toko pesanan ini tidak ditemukan" action={<Button asChild><Link to="/pesanan">Buka daftar pesanan</Link></Button>} />
          ) : query.data.shops.length > 0 ? <OrdersNotAllowed shops={query.data.shops} /> : (
            <EmptyState icon={StoreIcon} title="Belum ada toko yang termuat" action={<Button asChild><Link to="/toko">Buka halaman Toko</Link></Button>}>
              Toko yang tersambung di Cuan Insight akan muncul di sini.
            </EmptyState>
          )
        ) : query.error ? <LoadError error={query.error} retry={() => void query.refetch()} /> : <LoadingRows />}
      </PlainPage>
    )
  }
  return <ShopOrders key={shopKey(shop)} shop={shop} shops={shops} all={query.data?.shops ?? []} onShop={select} />
}

function ShopOrders({ shop, shops, all, onShop }: { shop: Shop; shops: Shop[]; all: Shop[]; onShop: (key: string) => void }) {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const wide = useWide()
  const sendOn = useSession().data?.sendOn ?? false
  const home = useHome().data
  // Zero is only true after one good load.
  const mine = home?.shops.find((s) => shopKey(s) === shopKey(shop))
  const ready = mine && (mine.ready > 0 || mine.orders.lastOkAt) ? mine : null
  const opened = useMatch(ORDER_ROUTE)?.params.orderId ?? null
  const tab = TABS.find((t) => t === params.get("status")) ?? DEFAULT_TAB
  const due = tab === DEFAULT_TAB ? DUE.find((d) => d.key === params.get("due")) : undefined
  const q = params.get("q") ?? ""
  const page = Math.max(1, Math.trunc(Number(params.get("page"))) || 1)
  useEffect(() => rememberShop(shop), [shop])

  const search = new URLSearchParams()
  if (tab !== ALL) search.set("status", tab)
  if (due) search.set("due", due.key)
  if (q) search.set("q", q)
  if (page > 1) search.set("page", String(page))
  const orders = useApi<OrdersData>(`${shopApi(shop)}/orders?${search}`, (d) => isRunning(d.sync))
  const data = orders.data

  // The address keeps the shop, the filters and the open order, so back and a shared link both work.
  const filters = (next: { status?: string; q?: string; page?: number; due?: string } = {}) => {
    const values = { status: tab as string, q, page, due: due?.key as string | undefined, ...next }
    const url = new URLSearchParams({ toko: shopKey(shop) })
    if (values.status !== DEFAULT_TAB) url.set("status", values.status)
    else if (values.due) url.set("due", values.due)
    if (values.q) url.set("q", values.q)
    if (values.page > 1) url.set("page", String(values.page))
    return `?${url}`
  }
  const show = (next: Parameters<typeof filters>[0], replace = false) => void navigate(`/pesanan${filters({ page: 1, ...next })}`, { replace })
  const linkTo = (orderId: string) => orderPath(shop, orderId) + filters()

  const scope = search.toString()
  const [picked, setPicked] = useState({ scope, ids: new Set<string>() })
  if (picked.scope !== scope) setPicked({ scope, ids: new Set() })
  const rows = data?.orders ?? []
  const selected = rows.filter((r) => picked.scope === scope && picked.ids.has(r.orderId))
  // The selection takes over the panel; opening an order shows that order and keeps the selection.
  const [bulk, setBulk] = useState(false)
  const pick = (ids: Set<string>) => {
    setPicked({ scope, ids })
    if (wide) setBulk(ids.size > 0)
  }
  const [job, setJob] = useState<BulkJob | null>(null)
  const sync = useWrite(() => post(`${shopApi(shop)}/orders/sync`))

  const showBulk = bulk && selected.length > 0
  const current = useOpenRow(scope, opened, orders.isPlaceholderData ? null : rows[0]?.orderId ?? null)
  const at = rows.findIndex((r) => r.orderId === current)
  const step = (by: number) => {
    const row = at < 0 ? undefined : rows[at + by]
    return row ? () => void navigate(linkTo(row.orderId), { replace: true }) : null
  }

  const caps = data?.caps ?? shop.caps
  const actionable = caps.includes("ship") || caps.includes("label")
  const totalAll = data ? Object.values(data.counts).reduce((sum, n) => sum + n, 0) : null
  // Without one good load, an empty list says nothing about the shop.
  const neverLoaded = data !== undefined && !data.sync.lastOkAt && rows.length === 0

  const panel = job ? <JobPanel job={job} onClose={() => { setJob(null); setBulk(false); setPicked({ scope, ids: new Set() }) }} />
    : showBulk ? (
      <BulkPanel shop={shop} caps={caps} orders={selected} onClear={() => { setBulk(false); pick(new Set()) }} onStart={setJob}
        onRemove={(id) => setPicked({ scope, ids: new Set([...picked.ids].filter((x) => x !== id)) })} />
    )
    : current ? (
      <OrderPanel key={current} shop={shop} orderId={current} onPrevious={step(-1)} onNext={step(1)}
        position={data && at >= 0 ? `${number((data.page - 1) * data.pageSize + at + 1)} dari ${number(data.total)}` : null} />
    )
    : <PanelHint>Pilih pesanan di daftar untuk melihat isinya.</PanelHint>

  return (
    <Workspace
      title="Pesanan"
      description={`${shopName(shop)}${ready ? `, ${number(ready.ready)} perlu dikirim${ready.due.late ? `, ${number(ready.due.late)} lewat batas` : ""}` : ""}${sendOn ? "" : ". Mode uji: pengiriman dan label baru hanya dicatat."}`}
      actions={<>
        <ShopPicker shops={shops} value={shop} onChange={onShop} late={new Map(home?.shops.map((s) => [shopKey(s), s.due.late]))} />
        <SyncButton sync={data?.sync ?? shop.orders} onSync={() => sync.mutate()} pending={sync.isPending} />
      </>}
      top={<>
        <OrdersNotAllowed shops={all} />
        <FilterTabs label="Status pesanan" value={tab} onChange={(status) => show({ status, due: undefined })}
          tabs={TABS.map((t) => ({ value: t, label: t === ALL ? "Semua" : ORDER_STATUS[t], count: !data ? null : t === ALL ? totalAll : data.counts[t] ?? 0 }))} />
        {data ? <SyncProblem sync={data.sync} what="Pesanan" /> : null}
        {data?.unreadOrders.length ? <Strip tone="warn" icon={TriangleAlertIcon}><UnreadOrders ids={data.unreadOrders} platform={shop.platform} /></Strip> : null}
        {orders.error ? <LoadError error={orders.error} retry={() => void orders.refetch()} /> : null}
        {actionable ? null : <Strip tone="neutral" icon={InfoIcon}>Pengiriman dan label {PLATFORM[shop.platform]} tidak bisa diatur dari sini. Atur langsung di {PLATFORM[shop.platform]}.</Strip>}
      </>}
      toolbar={<>
        <SearchBox key={tab} value={q} placeholder="Cari nomor, resi, atau barang" onSearch={(text) => show({ q: text }, true)} />
        {tab === DEFAULT_TAB ? (
          <Segments label="Tenggat kirim" value={due?.key ?? "all"} onChange={(key) => show({ due: key === "all" ? undefined : key })}
            options={[{ value: "all", label: "Semua" }, ...DUE.map((d) => ({ value: d.key, label: d.label, count: ready?.due[d.key] }))]} />
        ) : null}
      </>}
      listLabel="Daftar pesanan"
      panelLabel="Panel pesanan"
      panel={panel}
      open={job !== null || showBulk || opened !== null}
      onBack={() => { if (!job && showBulk) setBulk(false); else if (!job) void navigate(`/pesanan${filters()}`) }}
      footer={<>
        {selected.length && !showBulk && !job ? (
          <div role="region" aria-label="Pesanan terpilih" className="flex shrink-0 items-center gap-2 border-t bg-background px-4 py-2.5">
            <span className="mr-auto text-sm font-semibold">{number(selected.length)} dipilih</span>
            <Button variant="outline" onClick={() => pick(new Set())}>Batal</Button>
            <Button onClick={() => setBulk(true)}>Lanjut</Button>
          </div>
        ) : null}
        {data && !orders.isPlaceholderData ? <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => show({ page: p })} /> : null}
      </>}
    >
      {!data ? (orders.error ? null : <LoadingRows />)
        : rows.length ? (
          <OrderList
            rows={rows} actionable={actionable} sendOn={sendOn} stale={orders.isPlaceholderData} active={showBulk || job ? null : current}
            selected={new Set(selected.map((r) => r.orderId))} onSelect={pick} linkTo={linkTo} replace={wide} onOpen={() => setBulk(false)}
          />
        )
        : orders.isPlaceholderData || (neverLoaded && isRunning(data.sync)) ? <LoadingRows />
        : neverLoaded ? (data.sync.error ? null : (
          <EmptyState icon={ShoppingBagIcon} title="Pesanan belum pernah dimuat">Tekan Muat ulang untuk mengambil pesanan toko ini.</EmptyState>
        ))
        : q || due ? (
          <EmptyState icon={ShoppingBagIcon} title="Tidak ada pesanan yang cocok" action={<Button variant="outline" onClick={() => show({ q: "", due: undefined, status: q ? ALL : DEFAULT_TAB })}>Hapus saringan</Button>}>
            {q ? `Tidak ditemukan untuk “${q}” di sini.` : `Tidak ada pesanan dengan tenggat “${due?.label}”.`}
          </EmptyState>
        )
        : <EmptyState icon={ShoppingBagIcon} title={tab === "ready_to_ship" ? "Tidak ada pesanan yang perlu dikirim" : "Belum ada pesanan di sini"} />}
    </Workspace>
  )
}
