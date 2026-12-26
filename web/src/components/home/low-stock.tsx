import { Link } from "react-router"

import type { HomeData } from "@/lib/api"
import { number } from "@/lib/format"
import { cn } from "@/lib/utils"

export function LowStock({ data }: { data: HomeData }) {
  const { items, count, limit } = data.lowStock
  return (
    <section className="space-y-2.5">
      <div>
        <h2 className="text-[15px] font-semibold">Stok menipis</h2>
        <p className="text-[13px] text-muted-foreground">Dijual {number(limit)} atau kurang</p>
      </div>
      {items.length ? (
        <ul className="divide-y border-y">
          {items.map((item) => (
            <li key={item.id}>
              <Link to={`/stok?filter=menipis&sku=${item.id}`} className="flex min-h-12.5 items-center gap-2.5 py-1.5 hover:bg-secondary">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[12.5px] font-medium">{item.sku}</span>
                  <span className="block truncate text-xs text-muted-foreground" title={item.name}>{item.name}</span>
                </span>
                <span className={cn("text-lg font-semibold tabular-nums", item.sellable === 0 ? "text-[#a8201a]" : "text-[#7f4500]")}>{number(item.sellable)}</span>
                <span className="w-9 text-xs text-muted-foreground">{item.sellable === 0 ? "habis" : "dijual"}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="text-[13px] text-muted-foreground">{data.skuCount ? "Tidak ada stok yang menipis." : "Buat stok dulu supaya yang menipis terlihat di sini."}</p>}
      {count > items.length ? <Link to="/stok?filter=menipis" className="text-[13px] font-medium text-primary hover:underline">Lihat {number(count - items.length)} SKU lain</Link> : null}
    </section>
  )
}
