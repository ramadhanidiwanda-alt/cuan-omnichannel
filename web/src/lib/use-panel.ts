import { useEffect, useState } from "react"
import { useBlocker } from "react-router"
import { toast } from "sonner"

import { useWide } from "@/hooks/use-wide"

/**
 * What the work panel shows. `opened` is the row in the address. Without one, a wide screen shows the first row
 * of the list. That row is picked once per list, so rows that move never change what the seller is working on.
 * With `listed`, a row that left the list (just paired, for example) makes way for the first one.
 */
export function useOpenRow(scope: string, opened: string | null, first: string | null, listed: (id: string) => boolean = () => true): string | null {
  const wide = useWide()
  const [pin, setPin] = useState<{ scope: string; id: string | null }>({ scope, id: null })
  if (pin.scope !== scope) setPin({ scope, id: first })
  else if (first !== null && first !== pin.id && (pin.id === null || !listed(pin.id))) setPin({ scope, id: first })
  return (opened !== null && (first === null || listed(opened)) ? opened : null) ?? (wide && pin.scope === scope ? pin.id : null)
}

/** Holds the seller on the page while a job runs, because leaving stops it halfway. */
export function useLeaveGuard(running: boolean) {
  const blocker = useBlocker(running)
  useEffect(() => {
    if (blocker.state !== "blocked") return
    blocker.reset()
    toast.info("Masih ada yang dikerjakan. Tunggu selesai atau tekan Berhenti dulu.")
  }, [blocker])
  useEffect(() => {
    if (!running) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [running])
}
