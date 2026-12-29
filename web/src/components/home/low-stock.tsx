import { Link } from "react-router"

import { HomeCard } from "@/components/home/home-card"
import type { HomeData } from "@/lib/api"
import { number } from "@/lib/format"
import { cn } from "@/lib/utils"

export function LowStock({ data }: { data: HomeData }) {
  const { items, count, limit } = data.lowStock
  return (
    <HomeCard title="Stok menipis" note={`Dijual ${number(limit)} atau kurang`} more={{ to: "/stok?filter=menipis", label: count > 5 ? `Lihat semua ${number(count)}` : "Buka stok" }}>
      {items.length ? (
        <ul className="divide-y">
          {items.slice(0, 5).map((item) => (
            <li key={item.id}>
              <Link to={`/stok?filter=menipis&sku=${item.id}`} className="-mx-2 flex min-h-13 items-center gap-3 rounded-lg px-2 py-2 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium" title={item.name}>{item.name}</span>
                  <span className="block truncate text-[13px] text-muted-foreground">{item.sku}</span>
                </span>
                <span className={cn("shrink-0 text-sm font-semibold tabular-nums", item.sellable === 0 && "text-bad")}>{item.sellable === 0 ? "Habis" : `Sisa ${number(item.sellable)}`}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">{data.skuCount ? "Tidak ada stok yang menipis." : "Buat stok dulu supaya yang menipis terlihat di sini."}</p>}
    </HomeCard>
  )
}
