import { PlatformMark } from "@/components/shared/controls"
import { InfoTip } from "@/components/shared/info-tip"
import type { ReportScope } from "@/lib/report-scope"

/** Names the shops a block of figures belongs to, when a page shows more than one block. */
export function ScopeHeading({ scope }: { scope: ReportScope }) {
  return (
    <div className="mb-3 flex items-center gap-1.5">
      <h2 className="flex items-center gap-2.5 text-lg font-semibold"><PlatformMark of={scope.mark} />{scope.label}</h2>
      {scope.mark === "shopee" ? <InfoTip about="angka Shopee yang terpisah">Shopee dihitung sendiri, karena ketentuannya tidak mengizinkan datanya digabung dengan platform lain.</InfoTip> : null}
    </div>
  )
}
