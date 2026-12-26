import { RefreshCwIcon, StoreIcon } from "lucide-react"
import { useSearchParams } from "react-router"

import { ShopPanel } from "@/components/shops/shop-panel"
import { ShopTable } from "@/components/shops/shop-table"
import { WebhookNotice } from "@/components/shops/webhook-notice"
import { EmptyState, LoadError, LoadingRows, SyncProblem } from "@/components/shared/page"
import { PanelHint, Workspace } from "@/components/shared/workspace"
import { useWide } from "@/hooks/use-wide"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { post } from "@/lib/api"
import { shopKey } from "@/lib/format"
import { isRunning, useHome, useSession, useShops, useWrite } from "@/lib/queries"
import { useOpenRow } from "@/lib/use-panel"

export function ShopsPage() {
  const query = useShops()
  // Only the home data says whether reading the shop list itself failed.
  const home = useHome()
  const demo = useSession().data?.demo
  const refresh = useWrite(() => post("/api/shops/refresh"))
  const data = query.data
  const listSync = home.data?.shopsSync
  const loading = refresh.isPending || data?.loading || isRunning(listSync)

  const wide = useWide()
  const [params, setParams] = useSearchParams()
  const opened = params.get("toko")
  const first = data?.shops[0]
  const current = useOpenRow("toko", opened, first ? shopKey(first) : null)
  const shop = data?.shops.find((s) => shopKey(s) === current)

  return (
    <Workspace
      title="Toko"
      description="Untuk menambah toko, sambungkan dulu di Cuan Insight (app.cuaninsight.com), lalu muat ulang daftarnya."
      actions={<Button variant="outline" onClick={() => refresh.mutate()} disabled={loading}>{loading ? <Spinner /> : <RefreshCwIcon />} Muat ulang daftar toko</Button>}
      top={<>
        {query.error ? <LoadError error={query.error} retry={() => void query.refetch()} title="Daftar toko belum bisa dimuat" /> : null}
        {listSync ? <SyncProblem sync={listSync} what="Daftar toko" /> : null}
        {data?.shops.length ? <WebhookNotice state={data.webhook} /> : null}
      </>}
      listLabel="Daftar toko" panelLabel="Panel toko"
      open={opened !== null && shop !== undefined} onBack={() => setParams({})}
      panel={shop ? <ShopPanel key={current} shop={shop} demo={demo === true} /> : data?.shops.length ? <PanelHint>Pilih toko di daftar untuk melihat rinciannya.</PanelHint> : null}
    >
      {!data ? (query.error ? null : <LoadingRows rows={3} />) : data.shops.length === 0 ? (
        loading || (!home.data && !home.error) ? <LoadingRows rows={3} />
          : listSync?.error || home.error ? null
            : <EmptyState icon={StoreIcon} title="Belum ada toko">Sambungkan toko di app.cuaninsight.com, lalu tekan “Muat ulang daftar toko”.</EmptyState>
      ) : (
        <ShopTable
          shops={data.shops} active={shop ? shopKey(shop) : null} onOpen={(toko) => setParams({ toko }, { replace: wide })}
          readyOf={(s) => {
            const known = home.data?.shops.find((x) => shopKey(x) === shopKey(s))
            return known && s.caps.includes("orders") && (known.ready > 0 || s.orders.lastOkAt) ? known.ready : null
          }}
        />
      )}
    </Workspace>
  )
}
