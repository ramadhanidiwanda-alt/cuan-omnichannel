import { useState } from "react"
import { BoxesIcon, FileUpIcon, Link2Icon, PlusIcon } from "lucide-react"
import { Link, useSearchParams } from "react-router"

import { SearchBox } from "@/components/shared/controls"
import { EmptyState, LoadError, LoadingRows } from "@/components/shared/page"
import { FilterTabs, PanelHint, Strip, Workspace } from "@/components/shared/workspace"
import { AddSkuPanel } from "@/components/stock/add-sku-panel"
import { shopLabelFrom } from "@/components/stock/channel-state"
import { SkuPanel } from "@/components/stock/sku-panel"
import { StockTable } from "@/components/stock/stock-table"
import { SuggestionsPanel } from "@/components/stock/suggestions-panel"
import { Button } from "@/components/ui/button"
import { useWide } from "@/hooks/use-wide"
import type { SkuRow, StockData } from "@/lib/api"
import { number } from "@/lib/format"
import { useApi, useSession, useShops } from "@/lib/queries"
import { useOpenRow } from "@/lib/use-panel"

type Filter = "semua" | "menipis" | "belum"

export function StockPage() {
  const { data, error, refetch } = useApi<StockData>("/api/stock")
  const shopLabel = shopLabelFrom(useShops().data?.shops ?? [])
  const sendOn = useSession().data?.sendOn === true
  const wide = useWide()
  const [params, setParams] = useSearchParams()
  const [mode, setMode] = useState<"sku" | "add" | "review">("sku")

  const raw = params.get("filter")
  const filter: Filter = raw === "menipis" || raw === "belum" ? raw : "semua"
  const q = params.get("q") ?? ""
  const opened = params.get("sku")
  const go = (next: { filter?: Filter; q?: string; sku?: string }) => {
    const merged = { filter, q, ...next }
    const out: Record<string, string> = {}
    if (merged.filter !== "semua") out.filter = merged.filter
    if (merged.q) out.q = merged.q
    if (merged.sku) out.sku = merged.sku
    setParams(out, { replace: next.q !== undefined || (wide && next.sku !== undefined) })
  }

  const matches: Record<Filter, (s: SkuRow) => boolean> = {
    semua: () => true,
    menipis: (s) => s.sellable <= (data?.limit ?? 0),
    belum: (s) => s.channels.length === 0,
  }
  const needle = q.trim().toLowerCase()
  const rows = data?.skus.filter((s) => matches[filter](s) && `${s.sku} ${s.name}`.toLowerCase().includes(needle)) ?? []
  const current = useOpenRow(`${filter}|${needle}`, opened, rows[0] ? String(rows[0].id) : null)
  // Looked up in all SKUs: one that leaves the filter after a save stays open.
  const row = data?.skus.find((s) => String(s.id) === current)
  const tabs: Array<[Filter, string]> = [["semua", "Semua"], ["menipis", "Menipis"], ["belum", "Belum dipasangkan"]]

  return (
    <Workspace
      title="Stok" description="Dijual = Stok - Cadangan. Angka Dijual itulah yang dikirim ke toko."
      actions={<>
        <Button variant="outline" asChild><Link to="/pindah"><FileUpIcon /> Impor file</Link></Button>
        <Button onClick={() => setMode("add")}><PlusIcon /> Tambah SKU</Button>
      </>}
      top={<>
        {data?.suggestions.length ? (
          <Strip tone="info" icon={Link2Icon} action={<Button size="sm" variant="outline" onClick={() => setMode("review")}>Tinjau</Button>}>
            <strong className="font-semibold">{number(data.suggestions.length)} produk toko punya SKU yang sama.</strong> Periksa dulu sebelum dipasangkan.
          </Strip>
        ) : null}
        <FilterTabs label="Saringan stok" value={filter} onChange={(v) => go({ filter: v })}
          tabs={tabs.map(([value, label]) => ({ value, label, count: data?.skus.filter(matches[value]).length }))} />
        {error ? <LoadError error={error} retry={() => void refetch()} /> : null}
      </>}
      toolbar={<SearchBox value={q} onSearch={(text) => go({ q: text })} placeholder="Cari SKU atau nama" />}
      listLabel="Daftar SKU" panelLabel="Panel stok"
      open={mode !== "sku" || (opened !== null && row !== undefined)}
      onBack={() => { if (mode !== "sku") setMode("sku"); else go({ sku: "" }) }}
      panel={mode === "add" ? <AddSkuPanel onClose={() => setMode("sku")} onCreated={(id) => { setMode("sku"); if (id !== undefined) go({ sku: String(id) }) }} />
        : mode === "review" && data ? <SuggestionsPanel suggestions={data.suggestions} sendOn={sendOn} shopLabel={shopLabel} onClose={() => setMode("sku")} />
        : row ? <SkuPanel key={row.id} row={row} sendOn={sendOn} shopLabel={shopLabel} />
        : <PanelHint>Pilih SKU di daftar untuk mengubah stoknya.</PanelHint>}
    >
      {!data ? (error ? null : <LoadingRows />) : rows.length ? (
        <StockTable skus={rows} limit={data.limit} sendOn={sendOn} shopLabel={shopLabel} active={mode === "sku" ? row?.id ?? null : null}
          onOpen={(id) => { setMode("sku"); go({ sku: String(id) }) }} />
      ) : data.skus.length === 0 ? (
        <EmptyState icon={BoxesIcon} title="Belum ada SKU" action={<Button variant="outline" asChild><Link to="/pindah"><FileUpIcon /> Pindah dari aplikasi lain</Link></Button>}>Tambah SKU di sini, buat sekaligus dari halaman Produk, atau impor file dari aplikasi lama.</EmptyState>
      ) : (
        <EmptyState icon={BoxesIcon} title={needle ? "Tidak ada SKU yang cocok" : filter === "menipis" ? "Tidak ada stok yang menipis" : "Semua SKU sudah dipasangkan"}>
          {filter === "menipis" && !needle ? `Menipis berarti Dijual ${number(data.limit)} atau kurang.` : undefined}
        </EmptyState>
      )}
    </Workspace>
  )
}
