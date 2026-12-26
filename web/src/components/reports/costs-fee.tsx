import { useState } from "react"
import { StoreIcon } from "lucide-react"

import { CostSection, parsePercent } from "@/components/reports/costs-input"
import { ToneBadge } from "@/components/shared/badges"
import { EmptyState } from "@/components/shared/page"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { post } from "@/lib/api"
import { shopKey, shopName } from "@/lib/format"
import { useWrite } from "@/lib/queries"
import type { CostsData } from "@/lib/reports"

type ShopFee = CostsData["fees"][number]
const percentText = (value: number | null) => (value === null ? "" : String(value).replace(".", ","))

export function FeeRates({ fees }: { fees: ShopFee[] }) {
  return (
    <CostSection
      id="biaya-platform" title="Persentase biaya platform"
      description="Perkiraan potongan platform dari penjualan. Hanya dipakai untuk pesanan yang angka potongannya belum diberikan platform."
    >
      {fees.length === 0 ? <EmptyState icon={StoreIcon} title="Belum ada toko yang tersambung" /> : (
        <ul className="divide-y">{fees.map((f) => <FeeRow key={shopKey(f)} fee={f} />)}</ul>
      )}
    </CostSection>
  )
}

function FeeRow({ fee }: { fee: ShopFee }) {
  // null: not being edited, so the field follows the stored number.
  const [draft, setDraft] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const save = useWrite(
    (percent: number | null) => post("/api/costs/fee", { platform: fee.platform, shopId: fee.shopId, percent }),
    () => { setDraft(null); setTried(false) },
  )
  const text = draft ?? percentText(fee.percent)
  const percent = parsePercent(text)
  const changed = draft !== null && draft.trim() !== percentText(fee.percent)
  const bad = tried && percent === null
  const id = `fee-${shopKey(fee)}`
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3 text-[13.5px]">
      <div className="min-w-0 flex-1 basis-52">
        <label htmlFor={id} className="font-medium break-words">{shopName(fee)}</label>
        <div className="mt-1 text-xs text-muted-foreground">
          {fee.actual ? <><ToneBadge tone="ok">Angka dari platform</ToneBadge> <span className="mt-1 block">Persentase hanya untuk pesanan yang belum ada angkanya.</span></>
            : fee.percent === null ? <><ToneBadge tone="warn">Belum diketahui</ToneBadge> <span className="mt-1 block">Toko ini belum menyediakan data biaya. Isi persentasenya supaya laba lebih tepat.</span></>
            : <><ToneBadge tone="neutral">Perkiraan Anda</ToneBadge> <span className="mt-1 block">Toko ini belum menyediakan data biaya.</span></>}
        </div>
      </div>
      <form className="w-full @md:w-auto" onSubmit={(e) => { e.preventDefault(); setTried(true); if (percent !== null && changed && !save.isPending) save.mutate(percent) }}>
        <div className="flex items-center gap-2">
          <InputGroup className="w-28">
            <InputGroupInput id={id} inputMode="decimal" autoComplete="off" placeholder="Kosong" maxLength={7} value={text} aria-invalid={bad} aria-describedby={bad ? `${id}-error` : undefined}
              onChange={(e) => { setDraft(e.target.value); setTried(false) }} />
            <InputGroupAddon align="inline-end">%</InputGroupAddon>
          </InputGroup>
          <Button type="submit" variant="outline" disabled={!changed || save.isPending}>{save.isPending ? <Spinner /> : null}Simpan</Button>
          {fee.percent !== null ? <Button type="button" variant="ghost" disabled={save.isPending} aria-label={`Hapus persentase ${shopName(fee)}`} onClick={() => save.mutate(null)}>Hapus</Button> : null}
        </div>
        {bad ? <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-destructive">Tulis 0 sampai 100, misalnya 6,5.</p> : null}
      </form>
    </li>
  )
}
