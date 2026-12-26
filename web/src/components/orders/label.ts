import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { isUncertain } from "@/components/orders/rules"
import { ApiError, downloadLabel, post, shopApi, type ChangeStatus, type Outcome, type ShopRef, type WriteAnswer } from "@/lib/api"

/** What happened to one order in a shipping or label action. */
export interface Result {
  state: "ok" | "recorded" | "waiting" | "failed" | "unknown" | "notready"
  message: string
  /** The label file can be asked for (again) without creating anything. */
  download?: boolean
}

export function fromOutcome(outcome: Outcome | undefined, message: string): Result {
  switch (outcome) {
    case "sent": return { state: "ok", message }
    case "recorded": return { state: "recorded", message }
    case "failed": return { state: "failed", message }
    case "unknown": return { state: "unknown", message }
    case undefined: return { state: "unknown", message }
    default: return { state: "waiting", message }
  }
}

export function fromWriteError(error: unknown): Result {
  return { state: isUncertain(error) ? "unknown" : "failed", message: (error as Error).message }
}

export async function download(shop: ShopRef, orderId: string): Promise<Result> {
  try {
    await downloadLabel(shop, orderId)
    return { state: "ok", message: "Label diunduh.", download: true }
  } catch (error) {
    const notReady = error instanceof ApiError && error.code === "LABEL_PROCESSING"
    return { state: notReady ? "notready" : "failed", message: (error as Error).message, download: true }
  }
}

/**
 * TikTok Shop labels are downloaded directly. The other shops first need the label created,
 * unless this dashboard already created it.
 */
export async function fetchLabel(shop: ShopRef, orderId: string, latest: ChangeStatus | null): Promise<Result> {
  if (shop.platform === "tiktok_shop" || latest === "sent") return download(shop, orderId)
  let answer: WriteAnswer
  try {
    answer = await post(`${shopApi(shop)}/orders/${encodeURIComponent(orderId)}/label`)
  } catch (error) {
    return fromWriteError(error)
  }
  // Only a label that really exists in the shop can be downloaded.
  return answer.outcome === "sent" ? download(shop, orderId) : fromOutcome(answer.outcome, answer.message)
}

/** The Label button of a single order. */
export function useLabel(shop: ShopRef) {
  const client = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)

  const show = (orderId: string, result: Result) => {
    if (result.state === "ok") toast.success(result.message)
    else if (result.state === "failed") toast.error(result.message)
    else if (result.state === "unknown") toast.warning(result.message, { duration: 10_000 })
    else if (result.state === "notready") {
      toast.info(result.message, { duration: 10_000, action: { label: "Unduh lagi", onClick: () => void run(orderId, "sent") } })
    } else toast.info(result.message)
  }

  const run = async (orderId: string, latest: ChangeStatus | null) => {
    setBusy(orderId)
    try {
      show(orderId, await fetchLabel(shop, orderId, latest))
    } finally {
      setBusy(null)
      void client.invalidateQueries()
    }
  }

  return { busy, run }
}
