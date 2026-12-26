import { CircleCheckIcon, CircleIcon } from "lucide-react"
import { Link } from "react-router"

import type { HomeData } from "@/lib/api"
import { cn } from "@/lib/utils"

/** Shown until every step of the first use is done. */
export function SetupChecklist({ data, sendOn }: { data: HomeData; sendOn: boolean }) {
  const steps = [
    { label: "Toko tersambung", done: data.shops.length > 0, to: "/toko" },
    { label: "Produk dimuat", done: data.variants > 0, to: "/produk" },
    { label: "Stok (SKU) dibuat", done: data.skuCount > 0, to: "/stok" },
    { label: "Produk dipasangkan", done: data.variants > data.unmapped, to: "/produk?belum=1" },
    { label: "Kirim ke toko diaktifkan", done: sendOn, to: "/sinkronisasi" },
  ]
  const done = steps.filter((s) => s.done).length
  if (done === steps.length) return null
  return (
    <section className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-[15px] font-semibold">Persiapan awal</h2>
        <span className="text-xs text-muted-foreground">{done} dari {steps.length} selesai</span>
      </div>
      <div aria-hidden className="flex gap-1">
        {steps.map((step, i) => <span key={step.label} className={cn("h-1 flex-1 rounded-full", i < done ? "bg-[#1f7a48]" : "bg-border")} />)}
      </div>
      <ol>
        {steps.map((step) => (
          <li key={step.label}>
            <Link to={step.to} className={cn("flex min-h-8 items-center gap-2 text-[13.5px] font-medium hover:underline max-md:min-h-11", step.done && "text-muted-foreground")}>
              {step.done ? <CircleCheckIcon className="size-4 shrink-0 text-[#1f7a48]" aria-label="Selesai" />
                : <CircleIcon className="size-4 shrink-0 text-muted-foreground" aria-label="Belum" />}
              {step.label}
            </Link>
          </li>
        ))}
      </ol>
    </section>
  )
}
