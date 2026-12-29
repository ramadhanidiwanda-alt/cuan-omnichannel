import { CostCharts } from "@/components/reports/costs-charts"
import { Expenses } from "@/components/reports/costs-expense"
import { FeeRates } from "@/components/reports/costs-fee"
import { SkuCosts } from "@/components/reports/costs-sku"
import { LoadError, LoadingRows } from "@/components/shared/page"
import { useApi } from "@/lib/queries"
import type { CostsData } from "@/lib/reports"

/** Everything the seller writes down by hand. Not bound to the chosen period or shop. */
export function CostsTab() {
  const { data, error, refetch } = useApi<CostsData>("/api/costs")
  return (
    <div className="space-y-5">
      {error ? <LoadError error={error} retry={() => void refetch()} title={data ? "Biaya terbaru belum bisa dimuat" : undefined} /> : null}
      {data ? <>
        <CostCharts data={data} />
        <SkuCosts data={data} />
        <Expenses data={data} />
        <FeeRates fees={data.fees} />
      </> : error ? null : <LoadingRows />}
    </div>
  )
}
