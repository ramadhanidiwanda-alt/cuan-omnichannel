import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

import { get, getSession, type ChatWaiting, type HomeData, type Outcome, type ShopsData, type SyncState, type WriteAnswer } from "@/lib/api"

export function useSession() {
  return useQuery({ queryKey: ["session"], queryFn: getSession, staleTime: 30_000 })
}

export const isRunning = (sync: SyncState | undefined) => sync?.state === "running"

/** Reads one dashboard endpoint. Polls every 2 seconds while `busy` says a load is still running, else every 30 (`idle`). */
export function useApi<T>(path: string | null, busy?: (data: T) => boolean, idle = 30_000) {
  return useQuery({
    queryKey: ["api", path],
    queryFn: () => get<T>(path!),
    enabled: path !== null,
    refetchInterval: (query) => (query.state.data !== undefined && busy?.(query.state.data as T) ? 2_000 : idle),
    // Paging, tabs and search keep the old rows on screen. A different shop never shows the previous shop's rows.
    placeholderData: (previous, query) =>
      query && String(query.queryKey[1]).split("?")[0] === path?.split("?")[0] ? previous : undefined,
  })
}

/** Reads a list that goes on with a cursor. Every page in view is read again after `idle`, and after a write. */
export function usePages<T extends { nextCursor: string | null }>(path: string | null, idle: number) {
  return useInfiniteQuery({
    queryKey: ["pages", path],
    queryFn: ({ pageParam }) => get<T>(`${path}${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: path !== null,
    refetchInterval: idle,
  })
}

export function useHome() {
  return useApi<HomeData>("/api/home", (d) => isRunning(d.shopsSync) || d.shops.some((s) => isRunning(s.orders) || isRunning(s.products)))
}

/** Conversations that wait for an answer, per shop. Each question can cost a call to the shop, so it is asked less often. */
export function useChatWaiting() {
  return useApi<ChatWaiting>("/api/chat/waiting", undefined, 120_000)
}

export function useShops() {
  return useApi<ShopsData>("/api/shops", (d) => d.loading || d.shops.some((s) => isRunning(s.orders) || isRunning(s.products)))
}

/** Shows a write's result with the right weight: only a real success is green. */
export function notify(answer: { message: string; outcome?: Outcome }) {
  switch (answer.outcome) {
    case undefined: case "sent": toast.success(answer.message); break
    case "failed": toast.error(answer.message); break
    case "unknown": toast.warning(answer.message, { duration: 10_000 }); break
    default: toast.info(answer.message)
  }
}

/** A write by the seller. Everything on screen is read again afterwards; errors become a message. Never retried. */
export function useWrite<V = void>(write: (input: V) => Promise<WriteAnswer>, onDone?: (answer: WriteAnswer) => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: write,
    retry: false,
    onSuccess: (answer) => { notify(answer); onDone?.(answer) },
    onError: (error) => { toast.error(error.message) },
    onSettled: () => client.invalidateQueries(),
  })
}
