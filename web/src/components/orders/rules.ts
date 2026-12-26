import { ApiError, type Capability, type ChangeStatus, type OrderStatus } from "@/lib/api"

/** A shipment in one of these states must not be arranged again from the list. */
const SHIP_OPEN: ChangeStatus[] = ["pending", "sending", "sent", "unknown"]

export const isShipOpen = (status: ChangeStatus | null | undefined) => !!status && SHIP_OPEN.includes(status)

export function canShip(caps: Capability[], status: OrderStatus, shipping: ChangeStatus | null): boolean {
  return caps.includes("ship") && status === "ready_to_ship" && !isShipOpen(shipping)
}

export function canLabel(caps: Capability[], status: OrderStatus): boolean {
  return caps.includes("label") && status !== "unpaid" && status !== "cancelled"
}

/** True when a write may or may not have been carried out: no usable answer came back. */
export function isUncertain(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status === 0 || (error.status >= 500 && error.code === null)
}

export function deadlineTone(shipBy: string | null): "late" | "soon" | null {
  const left = shipBy ? Date.parse(shipBy) - Date.now() : Number.NaN
  if (Number.isNaN(left)) return null
  return left < 0 ? "late" : left < 24 * 3600_000 ? "soon" : null
}
