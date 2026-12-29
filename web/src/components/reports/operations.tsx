import type { ReactNode } from "react"
import { Undo2Icon } from "lucide-react"

import { BarList, ChartCard, ColumnChart, Donut, foldParts, LineChart, Radial, StatTile } from "@/components/charts"
import { isKnownDay, QualityNote, ReportState, TileGrid } from "@/components/reports/parts"
import { EmptyState } from "@/components/shared/page"
import { Fact, Facts, Strip } from "@/components/shared/workspace"
import type { OrderStatus } from "@/lib/api"
import { dayLabel, number, ORDER_STATUS, percent, rupiah, time } from "@/lib/format"
import type { OperationsReport } from "@/lib/reports"
import { useReport } from "@/lib/use-report"

const STATUSES = Object.keys(ORDER_STATUS) as OrderStatus[]
const NONE = "Belum diketahui"

export function OperationsTab({ query }: { query: string }) {
  const report = useReport<OperationsReport>("operations", query)
  return <ReportState query={report}>{(data) => <Operations data={data} />}</ReportState>
}

const oneDecimal = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 })
const duration = (hours: number) => (hours < 1 ? "kurang dari 1 jam" : hours < 48 ? `${oneDecimal.format(hours)} jam` : `${oneDecimal.format(hours / 24)} hari`)
/** The WIB day of a moment, YYYY-MM-DD. */
const wibDay = (iso: string) => new Date(Date.parse(iso) + 7 * 3_600_000).toISOString().slice(0, 10)

function Operations({ data }: { data: OperationsReport }) {
  const { onTime, processHours, cancelRate, returns } = data
  const measured = onTime.onTime + onTime.late
  const start = data.measuredFrom ? wibDay(data.measuredFrom) : null
  // Shipping moments are only recorded from measuredFrom on. Days before it are not known, which is not the same as 0 shipped.
  const shipped = data.days.map((d) => (start !== null && d.date >= start ? d.shipped : null))
  const read = data.days.map((d) => isKnownDay(d.date, data.quality))
  // A day before the measuring has a figure only when one of its orders was still measured. Zero there would mean "nothing late".
  const timed = data.days.map((d, i) => d.onTime + d.late > 0 || (read[i] === true && start !== null && d.date >= start))
  const cell = (value: number | null) => (value === null ? NONE : number(value))
  const shippedKnown = shipped.some((v) => v !== null)
  const statuses = STATUSES.filter((s) => data.status[s]).map((s) => ({ key: s, name: ORDER_STATUS[s], value: data.status[s]! }))
  const carriers = foldParts(data.carriers.map((c, i) => ({ key: c.carrier ?? `none-${i}`, name: c.carrier ?? NONE, value: c.orders })))
  const reasons = foldParts(returns.reasons.map((r, i) => ({ key: r.reason ?? `none-${i}`, name: r.reason ?? "Tanpa alasan dari platform", value: r.count })))

  return (
    <div className="space-y-5">
      <div className="overflow-hidden rounded-lg border *:border-b-0">
        <Strip tone="neutral">
          {data.measuredFrom
            ? <>Waktu kirim diukur sejak {time(data.measuredFrom)}. Pesanan yang dikirim sebelum itu tidak diketahui waktu kirimnya.</>
            : <>Waktu kirim belum diukur. Pengukuran dimulai saat ada pesanan yang berubah status.</>}
        </Strip>
      </div>
      <QualityNote quality={data.quality} from={data.period.from} />

      <TileGrid>
        <StatTile label="Dikirim tepat waktu" value={measured ? percent(onTime.onTime / measured) : NONE}
          note={<>{measured ? `${number(onTime.onTime)} dari ${number(measured)} pesanan yang terukur` : "Belum ada pesanan yang terukur"}{onTime.unknown ? `. ${number(onTime.unknown)} lainnya belum diketahui` : ""}</>} />
        <StatTile label="Terlambat dikirim" value={measured ? `${number(onTime.late)} pesanan` : NONE} note={measured ? "lewat tenggat platform" : undefined} />
        <StatTile label="Lama proses" value={processHours.value === null ? NONE : duration(processHours.value)}
          note={processHours.value === null ? "dari dibayar sampai dikirim"
            : `nilai tengah ${number(processHours.measured)} pesanan${processHours.before === null ? "" : `, sebelumnya ${duration(processHours.before)}`}`} />
        <StatTile label="Pesanan dibatalkan" value={cancelRate.value === null ? NONE : percent(cancelRate.value)}
          note={cancelRate.before === null ? "periode sebelumnya belum diketahui" : `sebelumnya ${percent(cancelRate.before)}`} />
      </TileGrid>

      <ChartCard title="Pesanan per hari" description={shippedKnown ? "Pesanan masuk, dibatalkan dan dikirim. Garis Dikirim mulai dari hari pengukuran." : "Pesanan masuk dan dibatalkan. Jumlah yang dikirim belum diketahui."}
        empty={data.days.some((d) => d.orders || d.cancelled || d.shipped) ? null : "Belum ada pesanan di periode ini."}
        table={{ head: ["Hari", "Masuk", "Dibatalkan", "Dikirim"], numeric: [1, 2, 3],
          rows: data.days.map((d, i) => [dayLabel(d.date), cell(read[i] ? d.orders : null), cell(read[i] ? d.cancelled : null), cell(shipped[i] ?? null)]) }}>
        <LineChart label="Pesanan per hari" x={data.days.map((d) => d.date)} xLabel={dayLabel} format={number}
          series={[
            { key: "orders", label: "Masuk", slot: 1, values: data.days.map((d, i) => (read[i] ? d.orders : null)) },
            { key: "cancelled", label: "Dibatalkan", slot: 2, values: data.days.map((d, i) => (read[i] ? d.cancelled : null)) },
            ...(shippedKnown ? [{ key: "shipped", label: "Dikirim", slot: 3 as const, values: shipped }] : []),
          ]} />
      </ChartCard>

      <div className="grid gap-5 lg:grid-cols-3 *:min-w-0">
        <ChartCard title="Kirim tepat waktu" empty={measured ? null : "Belum ada pesanan yang waktu kirimnya terukur di periode ini."}>
          <Radial label="Kirim tepat waktu" value={measured ? onTime.onTime / measured : null} note="tepat waktu" />
        </ChartCard>
        <ChartCard className="lg:col-span-2" title="Tepat waktu dan terlambat" description="Menurut hari pesanan dibuat, hanya pesanan yang waktu kirimnya terukur."
          empty={measured ? null : "Belum ada pesanan yang waktu kirimnya terukur di periode ini."}
          table={{ head: ["Hari", "Tepat waktu", "Terlambat"], numeric: [1, 2], rows: data.days.map((d, i) => [dayLabel(d.date), cell(timed[i] ? d.onTime : null), cell(timed[i] ? d.late : null)]) }}>
          <ColumnChart label="Pesanan tepat waktu dan terlambat" x={data.days.map((d) => d.date)} xLabel={dayLabel} format={number}
            series={[{ key: "onTime", label: "Tepat waktu", slot: 1, values: data.days.map((d, i) => (timed[i] ? d.onTime : null)) }, { key: "late", label: "Terlambat", slot: "bad", values: data.days.map((d, i) => (timed[i] ? d.late : null)) }]} />
        </ChartCard>
      </div>

      <div className="grid gap-5 lg:grid-cols-2 *:min-w-0">
        <ChartCard title="Status sekarang" description="Status terakhir dari pesanan di periode ini." empty={statuses.length ? null : "Belum ada pesanan di periode ini."}
          table={{ head: ["Status", "Pesanan"], numeric: [1], rows: statuses.map((s) => [s.name, number(s.value)]) }}>
          <BarList label="Pesanan menurut status" format={number} rows={statuses} />
        </ChartCard>
        <ChartCard title="Kurir" description="Jumlah pesanan per kurir." empty={carriers.length ? null : "Belum ada pesanan dengan kurir di periode ini."}
          table={{ head: ["Kurir", "Pesanan"], numeric: [1], rows: carriers.map((c) => [c.name, number(c.value)]) }}>
          <Donut label="Pesanan menurut kurir" format={number} parts={carriers} center={{ value: number(carriers.reduce((sum, c) => sum + c.value, 0)), note: "pesanan" }} />
        </ChartCard>
      </div>

      {!returns.available ? (
        <Plain><EmptyState icon={Undo2Icon} title="Data retur belum tersedia">Toko yang dipilih belum menyediakan data retur.</EmptyState></Plain>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2 *:min-w-0">
          <Plain>
            <div className="space-y-4 p-4">
              <h2 className="font-semibold">Retur</h2>
              <Facts>
                <Fact name="Jumlah retur">{number(returns.count)}</Fact>
                <Fact name="Belum selesai">{number(returns.open)}</Fact>
                <Fact name="Dana dikembalikan">{rupiah(returns.refund)}</Fact>
                <Fact name="Dibanding jumlah pesanan">{returns.rate === null ? NONE : percent(returns.rate)}</Fact>
              </Facts>
            </div>
          </Plain>
          <ChartCard title="Alasan retur" empty={reasons.length ? null : "Tidak ada retur di periode ini."}
            table={{ head: ["Alasan", "Retur"], numeric: [1], rows: reasons.map((r) => [r.name, number(r.value)]) }}>
            <Donut label="Retur menurut alasan" format={number} parts={reasons} center={{ value: number(reasons.reduce((sum, r) => sum + r.value, 0)), note: "retur" }} />
          </ChartCard>
        </div>
      )}
    </div>
  )
}

function Plain({ children }: { children: ReactNode }) {
  return <section className="min-w-0 rounded-xl border bg-background">{children}</section>
}
