import { useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { TruckIcon } from "lucide-react"
import { Link } from "react-router"

import { isUncertain } from "@/components/orders/rules"
import { Choice } from "@/components/shared/controls"
import { LoadError } from "@/components/shared/page"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup } from "@/components/ui/radio-group"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { get, post, shopApi, type ShipBody, type ShippingOption, type ShopRef } from "@/lib/api"
import { useSession, useWrite } from "@/lib/queries"

const FIELD_LABEL: Record<string, string> = {
  sender_real_name: "Nama pengirim",
  tracking_no: "Nomor resi",
  tracking_number: "Nomor resi",
  address_id: "ID alamat penjemputan",
  pickup_time_id: "ID jadwal penjemputan",
  branch_id: "ID gerai",
}

function fieldLabel(name: string): string {
  const last = name.split(".").at(-1) ?? name
  return FIELD_LABEL[last] ?? last
}

/** Shipping choices of one order. Mount it with a key per order and only while the order can be shipped. */
export function ShipForm({ shop, orderId, extra }: { shop: ShopRef; orderId: string; extra: ReactNode }) {
  const sendOn = useSession().data?.sendOn
  const path = `${shopApi(shop)}/orders/${encodeURIComponent(orderId)}`
  const options = useQuery({
    queryKey: ["shipping", path],
    queryFn: () => get<{ options: ShippingOption[] }>(`${path}/shipping`),
    staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false,
  })
  const [picked, setPicked] = useState<{ index: number; label: string } | null>(null)
  const [fields, setFields] = useState<Record<string, string>>({})
  const ship = useWrite((body: ShipBody) => post(`${path}/ship`, body))

  const list = options.data?.options
  if (picked === null && list?.[0]) setPicked({ index: 0, label: list[0].label })
  // When the list was read again and changed, nothing is chosen until the seller picks again.
  const option = picked && list?.[picked.index]?.label === picked.label ? list[picked.index] : undefined
  const unsure = ship.isError && isUncertain(ship.error)
  const complete = option?.requiredInput.every((name) => fields[name]?.trim()) ?? false

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!picked || !option || !complete || unsure || ship.isPending) return
    ship.mutate({
      optionIndex: picked.index, optionLabel: option.label,
      fields: Object.fromEntries(option.requiredInput.map((name) => [name, fields[name]!.trim()])),
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2.5">
      {options.error ? <LoadError title="Pilihan pengiriman belum bisa dimuat" error={options.error} retry={() => void options.refetch()} />
        : !list ? <div role="status" aria-label="Memuat pilihan pengiriman" className="space-y-2"><Skeleton className="h-11" /><Skeleton className="h-11" /></div>
        : list.length === 0 ? <p>Toko tidak memberi pilihan pengiriman untuk pesanan ini. Periksa pesanannya di seller center.</p>
        : (
          <>
            <p id="ship-method" className="text-[13px] font-semibold">Cara kirim</p>
            <RadioGroup aria-labelledby="ship-method" className="max-h-52 overflow-y-auto" value={option ? String(picked!.index) : ""} disabled={ship.isPending}
              onValueChange={(v) => { setPicked({ index: Number(v), label: list[Number(v)]!.label }); setFields({}) }}>
              {list.map((o, i) => <Choice key={`${i}-${o.label}`} value={String(i)}>{o.label}</Choice>)}
            </RadioGroup>
            {option?.requiredInput.map((name) => (
              <Field key={name}>
                <FieldLabel htmlFor={name}>{fieldLabel(name)}</FieldLabel>
                <Input id={name} required maxLength={120} autoComplete="off" value={fields[name] ?? ""} onChange={(e) => setFields({ ...fields, [name]: e.target.value })} />
              </Field>
            ))}
            <p className="text-xs text-muted-foreground">
              {sendOn ? "Pengiriman langsung diatur di toko asli." : "Mode uji: pengiriman hanya dicatat, toko tidak berubah."}
            </p>
          </>
        )}
      {unsure ? (
        <Alert className="border-0 bg-[#ffefd0]">
          <AlertTitle>Hasilnya belum pasti</AlertTitle>
          <AlertDescription className="text-[#5a3000]">{ship.error.message} <Link to="/sinkronisasi">Buka Sinkronisasi</Link></AlertDescription>
        </Alert>
      ) : null}
      <div className="flex gap-2 *:flex-1">
        {extra}
        {list?.length ? (
          <Button type="submit" size="lg" disabled={!complete || unsure || ship.isPending}>
            {ship.isPending ? <Spinner /> : <TruckIcon />} {sendOn ? "Atur kirim" : "Catat pengiriman"}
          </Button>
        ) : null}
      </div>
    </form>
  )
}
