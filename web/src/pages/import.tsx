import { Link, useSearchParams } from "react-router"

import { PairImport } from "@/components/import/pair-import"
import { SkuImport } from "@/components/import/sku-import"
import { LoadError, LoadingRows } from "@/components/shared/page"
import { FilterTabs, PageHeader } from "@/components/shared/workspace"
import { useSession, useShops } from "@/lib/queries"

type Tab = "stok" | "pasangan"

/** Moves SKUs, stock, cost prices and product pairs over from another application, by file. */
export function ImportPage() {
  const shops = useShops()
  const sendOn = useSession().data?.sendOn === true
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get("bagian") === "pasangan" ? "pasangan" : "stok"
  const go = (next: Tab) => setParams(next === "stok" ? {} : { bagian: next })
  return (
    <>
      <PageHeader title="Pindah dari aplikasi lain" description="Bawa SKU, stok, harga modal, dan pasangan produk lewat file Excel atau CSV." />
      <FilterTabs label="Yang dipindahkan" value={tab} onChange={go} tabs={[{ value: "stok", label: "SKU dan stok" }, { value: "pasangan", label: "Pasangan produk" }]} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pt-4 pb-10 md:px-8">
        <section className="rounded-xl bg-info-soft p-4 text-[13.5px] text-info">
          <h2 className="font-semibold">Supaya stok tidak kacau</h2>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">
            <li>Sambungkan semua <Link className="underline" to="/toko">toko</Link> di sini dulu.</li>
            <li>Ekspor file dari aplikasi lama, lalu impor di sini.</li>
            <li>Matikan sinkron stok di aplikasi lama.</li>
            <li>Baru nyalakan Kirim perubahan ke toko di <Link className="underline" to="/sinkronisasi">Sinkronisasi</Link>.{sendOn ? <strong> Saat ini sudah menyala.</strong> : null}</li>
          </ol>
        </section>
        {shops.data ? (
          tab === "stok" ? <SkuImport shops={shops.data.shops} onNext={() => go("pasangan")} /> : <PairImport shops={shops.data.shops} sendOn={sendOn} />
        ) : shops.error ? <LoadError error={shops.error} retry={() => void shops.refetch()} /> : <LoadingRows />}
      </div>
    </>
  )
}
