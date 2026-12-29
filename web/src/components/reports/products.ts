import { foldParts, type DonutProps, type Series } from "@/components/charts"
import type { ProductSale, SalesReport } from "@/lib/reports"

const REST = "\0rest"
const productKey = (p: ProductSale, i: number) => (p.skuId === null ? `${p.sku ?? ""}|${p.name}|${i}` : String(p.skuId))

/**
 * Sales per product for a donut, and the same products over time. Both use the same colours. The report names at most
 * 50 products, so the grey rest is taken from the total and also holds the ones that are not named.
 */
export function productShares(data: SalesReport): { parts: DonutProps["parts"]; series: Series[] } {
  const rows = data.products.map((p, i) => ({ key: productKey(p, i), name: p.name, value: p.sales, daily: p.daily }))
  const total = data.days.reduce((sum, d) => sum + d.sales, 0)
  const top = foldParts(rows).filter((p) => p.key !== REST)
  const rest = total - top.reduce((sum, p) => sum + p.value, 0)
  const others = data.productCount - top.length
  // Prices can have decimals, so a difference under one rupiah is rounding.
  const hasRest = rest >= 1
  const name = others > 0 ? `Lainnya (${others})` : "Lainnya"
  const daily = new Map(rows.map((r) => [r.key, r.daily]))
  const named = top.map((p) => ({ ...p, daily: daily.get(p.key)! }))
  return {
    parts: [...top, ...(hasRest ? [{ key: REST, name, value: rest, slot: "rest" as const }] : [])],
    series: [
      ...named.map((p): Series => ({ key: p.key, label: p.name, slot: p.slot, values: p.daily })),
      ...(hasRest ? [{ key: REST, label: name, slot: "rest" as const, values: data.days.map((d, i) => Math.max(0, d.sales - named.reduce((sum, p) => sum + (p.daily[i] ?? 0), 0))) }] : []),
    ],
  }
}
