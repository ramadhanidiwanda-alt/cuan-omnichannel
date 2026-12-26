import { useState } from "react"
import { MinusIcon, PlusIcon } from "lucide-react"
import { Link } from "react-router"

import { variantTitle } from "@/components/products/sku"
import { StockHistory } from "@/components/stock/stock-history"
import { ChannelState, type ShopLabel } from "@/components/stock/channel-state"
import { UnlinkButton } from "@/components/shared/unlink-button"
import { PANEL_LIST, PanelBody, PanelFooter, PanelSection, PanelTitle } from "@/components/shared/workspace"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { post, type SkuRow } from "@/lib/api"
import { number, PLATFORM } from "@/lib/format"
import { useWrite } from "@/lib/queries"

const WHOLE = /^-?\d{1,7}$/
const COUNT = /^\d{1,7}$/
const formOf = (row: SkuRow) => ({ name: row.name, quantity: String(row.quantity), buffer: String(row.buffer) })
const same = (a: ReturnType<typeof formOf>, b: ReturnType<typeof formOf>) => a.name === b.name && a.quantity === b.quantity && a.buffer === b.buffer

/**
 * One SKU: its stock and the shop products linked to it. Mount it with a key per SKU.
 * Untouched fields follow the stored numbers. Once the seller typed something, a refresh never overwrites it:
 * saving sends an absolute number, so a stock change since then (a new order) must be accepted first. The server checks it too.
 */
export function SkuPanel({ row, sendOn, shopLabel }: { row: SkuRow; sendOn: boolean; shopLabel: ShopLabel }) {
  const [base, setBase] = useState(row)
  const [form, setForm] = useState(() => formOf(row))
  // Set after a save, until the stored row is read again.
  const [saved, setSaved] = useState<SkuRow | null>(null)
  const dirty = !same(form, formOf(base))
  if (saved ? row !== saved : row !== base && !dirty) {
    setBase(row)
    setForm(formOf(row))
    setSaved(null)
  }
  const { name, quantity, buffer } = form
  const moved = saved === null && dirty && row.quantity !== base.quantity

  const save = useWrite(() => post(`/api/skus/${row.id}`, {
    name: name.trim(), quantity: Number(quantity), buffer: Number(buffer), expectedQuantity: base.quantity,
  }), () => setSaved(row))
  const busy = save.isPending || saved !== null

  const reload = () => {
    // Keeps the adjustment the seller made and applies it to the new number.
    const diff = WHOLE.test(quantity) ? Number(quantity) - base.quantity : 0
    setForm({ ...form, quantity: String(row.quantity + diff) })
    setBase(row)
  }
  const valid = name.trim() !== "" && WHOLE.test(quantity) && COUNT.test(buffer)
  const sellable = valid ? Math.max(0, Number(quantity) - Number(buffer)) : null
  const shops = row.channels.filter((c) => c.writable).length
  const stepQuantity = (by: number) => setForm({ ...form, quantity: String((WHOLE.test(quantity) ? Number(quantity) : base.quantity) + by) })
  const stepBuffer = (by: number) => setForm({ ...form, buffer: String(Math.max(0, (COUNT.test(buffer) ? Number(buffer) : base.buffer) + by)) })

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); if (valid && dirty && !moved && !busy) save.mutate() }}>
      <PanelBody>
        <div>
          <PanelTitle mono>{row.sku}</PanelTitle>
          <p className="text-muted-foreground">{row.name}</p>
        </div>
        <div className="space-y-3 rounded-lg border bg-background p-4">
          <Counter id="stock-qty" label="Stok" value={quantity} disabled={busy} onChange={(v) => setForm({ ...form, quantity: v })} onStep={stepQuantity} />
          <Counter id="stock-buffer" label="Cadangan" value={buffer} disabled={busy} onChange={(v) => setForm({ ...form, buffer: v })} onStep={stepBuffer} />
          <div className="flex items-center justify-between gap-2 border-t pt-3">
            <span className="font-semibold">Dijual</span>
            <span aria-live="polite" className="flex items-baseline gap-2">
              {sellable !== null && sellable !== row.sellable ? <span className="text-xs text-muted-foreground">sekarang {number(row.sellable)}, menjadi</span> : null}
              <span className="text-2xl font-semibold tabular-nums">{sellable === null ? "-" : number(sellable)}</span>
            </span>
          </div>
        </div>
        {moved ? (
          <Alert className="border-0 bg-[#ffefd0]">
            <AlertDescription className="text-[#5a3000]">
              Stok berubah menjadi {number(row.quantity)} sejak Anda mulai mengubah, misalnya karena ada pesanan.
              <Button type="button" size="sm" variant="outline" className="mt-2 block text-foreground" onClick={reload}>Pakai angka terbaru</Button>
            </AlertDescription>
          </Alert>
        ) : null}
        <Field>
          <FieldLabel htmlFor="stock-name">Nama</FieldLabel>
          <Input id="stock-name" maxLength={120} value={name} disabled={busy} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <PanelSection title="Di toko">
          {row.channels.length ? (
            <ul className={PANEL_LIST}>
              {row.channels.map((c) => {
                const title = c.productName ? variantTitle({ productName: c.productName, variantName: c.variantName }) : "Produk tidak ditemukan di toko"
                return (
                  <li key={`${c.platform}:${c.shopId}:${c.productId}:${c.variantId}`} className="space-y-2 px-3.5 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium break-words">{shopLabel(c)} {shopLabel(c) === PLATFORM[c.platform] ? null : <span className="font-normal text-muted-foreground">({PLATFORM[c.platform]})</span>}</p>
                        <p className="text-xs break-words text-muted-foreground">{title}</p>
                      </div>
                      <span className="text-right font-semibold tabular-nums" title="Stok di toko">{c.stock === null ? "-" : number(c.stock)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex flex-wrap items-center gap-1.5 text-xs">
                        <ChannelState channel={c} sellable={row.sellable} sendOn={sendOn} />
                        {c.status === "failed" || c.status === "unknown" ? <Link to="/sinkronisasi?tab=perlu-dicek" className="font-medium text-primary hover:underline">Lihat</Link> : null}
                      </span>
                      <UnlinkButton target={c} name={`${title} di ${shopLabel(c)}`} />
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="text-muted-foreground">Belum ada produk toko yang dipasangkan. <Link to="/produk?belum=1" className="font-medium text-primary hover:underline">Pasangkan dari halaman Produk</Link></p>
          )}
        </PanelSection>
        <StockHistory skuId={row.id} shopLabel={shopLabel} />
      </PanelBody>
      <PanelFooter>
        <p className="text-xs text-muted-foreground">
          {shops === 0 ? "Belum ada toko yang menerima angka ini."
            : sendOn ? `Angka Dijual langsung dikirim ke ${number(shops)} produk toko.`
            : "Mode uji: perubahan hanya dicatat, belum dikirim ke toko."}
        </p>
        <div className="flex gap-2 *:flex-1">
          <Button type="button" size="lg" variant="outline" disabled={!dirty || busy} onClick={() => { setBase(row); setForm(formOf(row)) }}>Batalkan</Button>
          <Button type="submit" size="lg" disabled={!valid || !dirty || moved || busy}>{busy ? <Spinner /> : null}Simpan</Button>
        </div>
      </PanelFooter>
    </form>
  )
}

function Counter({ id, label, value, disabled, onChange, onStep }: { id: string; label: string; value: string; disabled: boolean; onChange: (value: string) => void; onStep: (by: number) => void }) {
  const what = label.toLowerCase()
  return (
    <div className="flex items-center justify-between gap-2">
      <label htmlFor={id} className="font-medium">{label}</label>
      <div className="flex gap-1.5">
        <Button type="button" size="icon" variant="outline" aria-label={`Kurangi ${what} 1`} disabled={disabled} onClick={() => onStep(-1)}><MinusIcon /></Button>
        <Input id={id} className="w-21 text-right tabular-nums" inputMode="numeric" autoComplete="off" value={value} disabled={disabled}
          onFocus={(e) => e.target.select()} onChange={(e) => onChange(e.target.value.trim())} />
        <Button type="button" size="icon" variant="outline" aria-label={`Tambah ${what} 1`} disabled={disabled} onClick={() => onStep(1)}><PlusIcon /></Button>
      </div>
    </div>
  )
}
