import { PlatformMark } from "@/components/shared/controls"
import type { ReportScope } from "@/lib/report-scope"

/** Names the shops a block of figures belongs to, when a page shows more than one block. */
export function ScopeHeading({ scope }: { scope: ReportScope }) {
  return <h2 className="mb-3 flex items-center gap-2.5 text-lg font-semibold"><PlatformMark of={scope.mark} />{scope.label}</h2>
}
export const SEPARATE_NOTE = "Shopee dihitung sendiri, karena ketentuannya tidak mengizinkan datanya digabung dengan platform lain."
