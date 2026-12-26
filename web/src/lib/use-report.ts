import type { SyncState } from "@/lib/api"
import { isRunning, useApi } from "@/lib/queries"
import type { Quality } from "@/lib/reports"

export type ReportName = "overview" | "sales" | "finance" | "stock" | "operations"

/** Reads one report. `query` comes from the report page. Polls faster while older orders or money data are still loading, else every 5 minutes: a long period is much work for the server. */
export function useReport<T extends { quality: Quality; sync?: SyncState }>(name: ReportName, query: string) {
  return useApi<T>(`/api/reports/${name}${query ? `?${query}` : ""}`, (d) => d.quality.history.state === "running" || isRunning(d.sync), 300_000)
}
