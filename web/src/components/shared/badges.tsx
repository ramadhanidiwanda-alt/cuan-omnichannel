import { Badge } from "@/components/ui/badge"
import type { ChangeStatus, OrderStatus, Platform } from "@/lib/api"
import { CHANGE_STATUS, ORDER_STATUS, PLATFORM } from "@/lib/format"
import { cn } from "@/lib/utils"

export type Tone = "neutral" | "info" | "ok" | "warn" | "bad"
const TONE: Record<Tone, string> = {
  neutral: "bg-secondary text-[#3e475a]",
  info: "bg-[#e8edfd] text-[#1b41c0]",
  ok: "bg-[#e1f3e8] text-[#145c34]",
  warn: "bg-[#ffefd0] text-[#6b3a00]",
  bad: "bg-[#fce9e7] text-[#a8201a]",
}

export function ToneBadge({ tone, className, ...props }: { tone: Tone } & React.ComponentProps<"span">) {
  return <Badge variant="secondary" className={cn(TONE[tone], className)} {...props} />
}

const ORDER_TONE: Record<OrderStatus, Tone> = {
  unpaid: "neutral", ready_to_ship: "warn", processing: "info", shipped: "info", completed: "ok", cancelled: "bad", other: "neutral",
}
export function OrderBadge({ status }: { status: OrderStatus }) {
  return <ToneBadge tone={ORDER_TONE[status] ?? "neutral"}>{ORDER_STATUS[status] ?? status}</ToneBadge>
}

const CHANGE_TONE: Record<ChangeStatus, Tone> = {
  pending: "neutral", sending: "info", sent: "ok", failed: "bad", unknown: "warn", superseded: "neutral",
}
/** With sending off, a waiting change is only recorded: it says so instead of looking like it is on its way. */
export function ChangeBadge({ status, sendOn }: { status: ChangeStatus; sendOn: boolean }) {
  return <ToneBadge tone={CHANGE_TONE[status]}>{status === "pending" && !sendOn ? "Dicatat saja" : CHANGE_STATUS[status]}</ToneBadge>
}

const PLATFORM_TONE: Record<Platform, string> = {
  shopee: "bg-orange-100 text-orange-800", tiktok_shop: "bg-zinc-900 text-white", scalev: "bg-indigo-100 text-indigo-800",
}
export function PlatformBadge({ platform }: { platform: Platform }) {
  return <Badge variant="secondary" className={PLATFORM_TONE[platform]}>{PLATFORM[platform]}</Badge>
}
