import { useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"

import { ToneBadge, type Tone } from "@/components/shared/badges"
import { Spinner } from "@/components/ui/spinner"
import { ApiError } from "@/lib/api"

export type StepState = "working" | "done" | "skipped" | "failed" | "unknown"
export interface StepResult { state: StepState; message: string }

/** A write whose answer never arrived, or broke on the server, may or may not have happened. */
export const isUncertain = (error: unknown) => error instanceof ApiError && (error.status === 0 || error.status >= 500)

export function failure(error: unknown): StepResult {
  const message = error instanceof Error ? error.message : "Gagal."
  return { state: isUncertain(error) ? "unknown" : "failed", message }
}

/** Runs writes one after another. Stops on request, on leaving the page, and after an unknown result. */
export function useBatch<T>(keyOf: (item: T) => string, step: (item: T) => Promise<StepResult>) {
  const client = useQueryClient()
  const [results, setResults] = useState<Record<string, StepResult>>({})
  const [running, setRunning] = useState(false)
  const busy = useRef(false)
  const stopped = useRef(false)
  useEffect(() => {
    stopped.current = false
    return () => { stopped.current = true }
  }, [])

  const start = async (items: T[]) => {
    if (busy.current) return
    busy.current = true
    stopped.current = false
    setRunning(true)
    for (const item of items) {
      if (stopped.current) break
      const set = (result: StepResult) => setResults((all) => ({ ...all, [keyOf(item)]: result }))
      set({ state: "working", message: "Sedang diproses…" })
      const result = await step(item).catch(failure)
      set(result)
      if (result.state === "unknown") break
    }
    busy.current = false
    setRunning(false)
    await client.invalidateQueries()
  }
  return { results, running, start, stop: () => { stopped.current = true } }
}

const LABEL: Record<Exclude<StepState, "working">, [string, Tone]> = {
  done: ["Berhasil", "ok"], skipped: ["Dilewati", "neutral"], failed: ["Gagal", "bad"], unknown: ["Belum pasti", "warn"],
}

export function StepStatus({ result }: { result: StepResult }) {
  if (result.state === "working") {
    return <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Spinner /> {result.message}</p>
  }
  const [label, tone] = LABEL[result.state]
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <ToneBadge tone={tone}>{label}</ToneBadge> {result.message}
    </p>
  )
}
