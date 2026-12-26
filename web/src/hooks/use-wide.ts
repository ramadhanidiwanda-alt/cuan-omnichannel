import { useSyncExternalStore } from "react"

const query = window.matchMedia("(min-width: 1024px)")
const subscribe = (notify: () => void) => {
  query.addEventListener("change", notify)
  return () => query.removeEventListener("change", notify)
}

/** True when the work panel fits next to the list. Keep in step with the `lg:` classes in Workspace. */
export function useWide(): boolean {
  return useSyncExternalStore(subscribe, () => query.matches)
}
