import type { ReactNode } from "react"
import { InfoIcon } from "lucide-react"

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

/** How a figure is counted, or why a rule exists, behind an (i). Opens on a tap too, unlike a tooltip. Warnings never go in here. */
export function InfoTip({ about, children }: { /** Names the button for a screen reader. */ about: string; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger
        type="button" aria-label={`Penjelasan ${about}`}
        className="relative z-[1] -my-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full align-middle text-muted-foreground outline-none before:absolute before:-inset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <InfoIcon aria-hidden className="size-4" />
      </PopoverTrigger>
      <PopoverContent className="text-[13px] font-normal">{children}</PopoverContent>
    </Popover>
  )
}
