import { useEffect, useRef, type ReactNode } from "react"
import { ChevronLeftIcon, type LucideIcon } from "lucide-react"

import { InfoTip } from "@/components/shared/info-tip"
import { Button } from "@/components/ui/button"
import { number } from "@/lib/format"
import { cn } from "@/lib/utils"

export function PageHeader({ title, description, info, actions }: { title: string; description?: ReactNode; /** A definition behind an (i). */ info?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 bg-background px-4 pt-4 pb-3 md:px-8 md:pt-6">
      <div className="min-w-0 flex-1 basis-44 sm:basis-56">
        <div className="flex items-center gap-1.5"><h1 className="truncate text-xl font-semibold tracking-tight md:text-2xl" title={title}>{title}</h1>{info ? <InfoTip about={title}>{info}</InfoTip> : null}</div>
        {description ? <div className="mt-0.5 text-sm text-muted-foreground">{description}</div> : null}
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}

/** A page without a work panel: header and one scrolling column. */
export function PlainPage({ children, ...header }: React.ComponentProps<typeof PageHeader> & { children: ReactNode }) {
  return (
    <>
      <PageHeader {...header} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pt-1 pb-8 md:px-8">{children}</div>
    </>
  )
}

interface WorkspaceProps extends React.ComponentProps<typeof PageHeader> {
  /** Full-width notices and filters between the header and the list. */
  top?: ReactNode
  toolbar?: ReactNode
  listLabel: string
  children: ReactNode
  footer?: ReactNode
  /** null: this view has no panel and the list takes the full width. */
  panel: ReactNode | null
  panelLabel: string
  /** Another width for the panel on a wide screen. */
  panelClass?: string
  /** On a narrow screen the panel covers the page while this is true. */
  open: boolean
  onBack: () => void
}

/** The frame of every work page: a list on the left and what is being worked on in a panel on the right. */
export function Workspace({ top, toolbar, listLabel, children, footer, panel, panelLabel, panelClass, open, onBack, ...header }: WorkspaceProps) {
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    // Hidden on a wide screen, where focus stays in the list.
    if (open && back.current?.offsetParent) back.current.focus()
  }, [open])
  const covered = open ? "max-lg:invisible" : undefined
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className={cn("shrink-0", covered)}><PageHeader {...header} />{top}</div>
      <div className="flex min-h-0 flex-1">
        <section aria-label={listLabel} className={cn("@container flex min-w-0 flex-1 flex-col bg-background", covered)}>
          {toolbar ? <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-4 pb-3 md:px-8">{toolbar}</div> : null}
          {/* The table header sticks to this scroller, so the table's own scroll box is switched off. */}
          <div className="min-h-0 flex-1 overflow-y-auto md:px-4 [&_[data-slot=table-container]]:overflow-visible">{children}</div>
          {footer}
        </section>
        {panel === null ? null : (
          <aside
            aria-label={panelLabel}
            className={cn("flex min-h-0 flex-col bg-background lg:mt-4 lg:mr-8 lg:mb-6 lg:w-[360px] lg:shrink-0 lg:overflow-hidden lg:rounded-xl lg:border xl:w-[400px]", panelClass, open ? "max-lg:absolute max-lg:inset-0 max-lg:z-20" : "max-lg:hidden")}
          >
            <div className="shrink-0 border-b bg-background px-2 py-1 lg:hidden">
              <Button ref={back} variant="ghost" onClick={onBack}><ChevronLeftIcon /> {listLabel}</Button>
            </div>
            {panel}
          </aside>
        )}
      </div>
    </div>
  )
}

export function PanelBody({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("flex min-h-0 flex-1 flex-col gap-4.5 overflow-y-auto p-4 text-sm md:p-5", className)} {...props} />
}
export function PanelFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("flex shrink-0 flex-col gap-2.5 border-t bg-background p-4 text-sm md:px-5", className)} {...props} />
}
export function PanelTitle({ mono, className, ...props }: React.ComponentProps<"h2"> & { mono?: boolean }) {
  return <h2 className={cn("text-lg leading-6 font-semibold break-words", mono && "font-mono tracking-tight break-all", className)} {...props} />
}
export function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="flex flex-col gap-2"><h3 className="text-[13px] font-semibold text-soft-foreground">{title}</h3>{children}</section>
}
export function PanelHint({ children }: { children: ReactNode }) {
  return <p className="m-auto max-w-60 p-6 text-center text-sm text-muted-foreground">{children}</p>
}
/** Bordered white rows inside a panel. */
export const PANEL_LIST = "divide-y rounded-lg border bg-background"

export function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-2 gap-x-4 gap-y-3">{children}</dl>
}
export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="text-xs text-muted-foreground">{name}</dt><dd className="mt-0.5 font-medium break-words">{children}</dd></div>
}

/** A full-width notice under the page header. */
const STRIP = { info: "bg-info-soft text-info", bad: "bg-bad-soft text-bad", warn: "bg-warn-soft text-warn", ok: "bg-ok-soft text-ok", neutral: "bg-muted text-soft-foreground" }
export function Strip({ tone, icon: Icon, action, children }: { tone: keyof typeof STRIP; icon?: LucideIcon; action?: ReactNode; children: ReactNode }) {
  return (
    <div role={tone === "bad" ? "alert" : undefined} className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5 text-sm md:px-8", STRIP[tone])}>
      {Icon ? <Icon className="size-4 shrink-0" /> : null}
      <div className="min-w-0 flex-1 basis-56">{children}</div>
      {action ? <div className="text-foreground">{action}</div> : null}
    </div>
  )
}

export interface FilterTab<T extends string> { value: T; label: string; count?: number | null }
export function FilterTabs<T extends string>({ label, value, onChange, tabs }: { label: string; value: T; onChange: (value: T) => void; tabs: Array<FilterTab<T>> }) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 gap-1 overflow-x-auto border-b bg-background px-2 [scrollbar-width:none] md:px-5.5">
      {tabs.map((t) => {
        const on = t.value === value
        return (
          <button
            key={t.value} type="button" aria-pressed={on} onClick={() => onChange(t.value)}
            className={cn(
              "flex h-11 shrink-0 cursor-pointer items-center gap-1.5 border-b-2 border-transparent px-2.5 text-sm font-medium whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              on && "border-primary font-semibold text-foreground",
            )}
          >
            {t.label}{t.count === null || t.count === undefined ? null : <span className="text-xs font-normal text-muted-foreground tabular-nums">{number(t.count)}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** Shared looks of the list tables. The row's link or button (ROW_HIT) stretches over the whole row. */
export const HEAD = "sticky top-0 z-[2] h-9 bg-background px-2.5 text-[13px] text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]"
export const CELL = "px-2.5 py-3 align-top whitespace-normal"
export const ROW_HIT = "text-left font-semibold outline-none after:absolute after:inset-0 after:cursor-pointer focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
export const rowClass = (active: boolean) =>
  cn("relative", active && "bg-selected hover:bg-selected")
