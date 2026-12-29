import { useState } from "react"
import { ArrowLeftRightIcon, BoxesIcon, ChartNoAxesCombinedIcon, EllipsisIcon, HandshakeIcon, HouseIcon, LogOutIcon, MessageCircleIcon, PackageIcon, ShoppingBagIcon, StoreIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react"
import { useQueryClient } from "@tanstack/react-query"
import { Link, Outlet, useLocation } from "react-router"
import { toast } from "sonner"

import { ToneBadge } from "@/components/shared/badges"
import { Strip } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider,
} from "@/components/ui/sidebar"
import { useIsMobile } from "@/hooks/use-mobile"
import { post, type Session } from "@/lib/api"
import { number } from "@/lib/format"
import { useChatWaiting, useHome } from "@/lib/queries"
import { cn } from "@/lib/utils"

interface NavItem { to: string; label: string; icon: LucideIcon; count?: number; /** The count is a lower limit. */ more?: boolean; /** Not known, which is not the same as 0. */ unknown?: boolean; tone?: string; /** Heading above the entry; entries without one come first. */ group?: string }

function useNav(): NavItem[] {
  const home = useHome().data
  const chat = useChatWaiting()
  const chats = chat.data?.shops
  const unread = chats ? chats.some((s) => s.count === null) : chat.isError
  return [
    { to: "/", label: "Beranda", icon: HouseIcon },
    { to: "/pesanan", label: "Pesanan", icon: ShoppingBagIcon, count: home?.shops.reduce((sum, s) => sum + s.ready, 0) },
    { to: "/stok", label: "Stok", icon: BoxesIcon, count: home?.lowStock.count, tone: "bg-warn-soft text-warn" },
    { to: "/produk", label: "Produk", icon: PackageIcon, count: home?.unmapped },
    { to: "/chat", label: "Chat", icon: MessageCircleIcon, count: chats?.reduce((sum, s) => sum + (s.count ?? 0), 0), more: unread || chats?.some((s) => s.more), unknown: unread, tone: "bg-info-soft text-info" },
    { to: "/laporan", label: "Laporan", icon: ChartNoAxesCombinedIcon, group: "Usaha" },
    { to: "/afiliasi", label: "Afiliasi", icon: HandshakeIcon, group: "Usaha" },
    { to: "/sinkronisasi", label: "Sinkronisasi", icon: ArrowLeftRightIcon, count: home ? home.queue.failed + home.queue.unknown : 0, tone: "bg-bad-soft text-bad", group: "Usaha" },
    { to: "/toko", label: "Toko", icon: StoreIcon, group: "Usaha" },
  ]
}

const isAt = (pathname: string, to: string) => (to === "/" ? pathname === "/" : pathname.startsWith(to))

/** In place of a number that could not be read. */
const Unknown = () => <span title="Belum bisa dibaca" className="text-[13px] text-muted-foreground"><span aria-hidden>?</span><span className="sr-only">, jumlahnya belum bisa dibaca</span></span>

function SideNav() {
  const { pathname } = useLocation()
  const items = useNav()
  return [undefined, "Usaha"].map((group) => (
    <div key={group ?? ""} className="mb-4">
      {group ? <p className="px-2.5 pt-1 pb-2 text-[13px] text-muted-foreground">{group}</p> : null}
      <SidebarMenu className="gap-0.5">
        {items.filter((i) => i.group === group).map(({ to, label, icon: Icon, count, more, unknown, tone }) => (
          <SidebarMenuItem key={to}>
            <SidebarMenuButton asChild isActive={isAt(pathname, to)} className="h-10 gap-3 rounded-lg px-2.5 text-[15px] font-medium [&_svg]:size-4.5">
              <Link to={to} aria-current={isAt(pathname, to) ? "page" : undefined}>
                <Icon /><span className="flex-1">{label}</span>
                {count ? <span className={cn("text-[13px] tabular-nums", tone ? "rounded-md px-1.5 leading-5 font-semibold" : "font-normal text-muted-foreground", tone)}>{number(count)}{more ? "+" : ""}</span> : unknown ? <Unknown /> : null}
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </div>
  ))
}

/** The phone has room for five entries: these four, and "Lainnya" for the rest. */
const BOTTOM = ["/", "/pesanan", "/stok", "/laporan"]
const BOTTOM_ITEM = "relative flex h-14.5 min-w-0 flex-col items-center justify-center gap-1 text-xs font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"

function BottomCount({ count, more, tone }: Pick<NavItem, "count" | "more" | "tone">) {
  return tone && count ? <span className={cn("absolute top-1.5 left-1/2 ml-1.5 rounded-sm px-1 text-[11px] leading-4 font-semibold tabular-nums", tone)}>{number(count)}{more ? "+" : ""}</span> : null
}

function MoreNav({ items }: { items: NavItem[] }) {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const phone = useIsMobile()
  const here = items.some((i) => isAt(pathname, i.to))
  // Only entries with a tone are warnings; the others are plain amounts.
  // The last one is the most serious.
  const warning = items.findLast((i) => i.tone && i.count)
  return (
    <Sheet open={open && phone} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label={warning ? `Lainnya, ${warning.label} ${number(warning.count!)} perlu dilihat` : "Lainnya"}
        className={cn(BOTTOM_ITEM, "cursor-pointer", here && "text-primary")}
      >
        <EllipsisIcon className="size-5" />Lainnya
        <BottomCount count={warning?.count} more={warning?.more} tone={warning?.tone} />
      </SheetTrigger>
      <SheetContent side="bottom" className="gap-0 rounded-t-xl pb-[env(safe-area-inset-bottom)]">
        <SheetHeader><SheetTitle>Lainnya</SheetTitle><SheetDescription className="sr-only">Halaman lain di dashboard ini</SheetDescription></SheetHeader>
        <nav aria-label="Menu lainnya" className="flex flex-col px-2 pb-3">
          {items.map(({ to, label, icon: Icon, count, more, unknown, tone }) => (
            <SheetClose asChild key={to}>
              <Link
                to={to} aria-current={isAt(pathname, to) ? "page" : undefined}
                className="flex h-12 items-center gap-3 rounded-md px-3 font-medium outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=page]:text-primary"
              >
                <Icon className="size-5" /><span className="flex-1">{label}</span>
                {count ? <span className={cn("text-xs tabular-nums", tone ? "rounded-sm px-1.5 leading-4.5 font-semibold" : "text-muted-foreground", tone)}>{number(count)}{more ? "+" : ""}</span> : unknown ? <Unknown /> : null}
              </Link>
            </SheetClose>
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  )
}

function BottomNav() {
  const { pathname } = useLocation()
  const items = useNav()
  return (
    <nav aria-label="Menu utama" className="grid shrink-0 grid-cols-5 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
      {BOTTOM.flatMap((to) => items.filter((i) => i.to === to)).map(({ to, label, icon: Icon, count, tone }) => (
        <Link
          key={to} to={to} aria-current={isAt(pathname, to) ? "page" : undefined}
          aria-label={tone && count ? `${label}, ${number(count)} perlu dilihat` : label}
          className={cn(BOTTOM_ITEM, "aria-[current=page]:text-primary")}
        >
          <Icon className="size-5" />{label}
          <BottomCount count={count} tone={tone} />
        </Link>
      ))}
      <MoreNav items={items.filter((i) => !BOTTOM.includes(i.to))} />
    </nav>
  )
}

export function AppShell({ session }: { session: Session }) {
  const client = useQueryClient()
  const signOut = async () => {
    try {
      await post("/api/logout")
      client.clear()
      window.location.assign("/")
    } catch (error) {
      toast.error((error as Error).message)
    }
  }
  return (
    <SidebarProvider className="h-svh min-h-0 overflow-hidden [--sidebar-width:14.25rem]!">
      <Sidebar collapsible="none" className="hidden shrink-0 border-r md:flex">
        <SidebarHeader className="px-5.5 pt-6 pb-4"><span className="text-[17px] leading-6 font-semibold text-foreground">Omnichannel</span></SidebarHeader>
        <SidebarContent><SidebarGroup className="px-3 py-0"><nav aria-label="Menu utama"><SideNav /></nav></SidebarGroup></SidebarContent>
        <SidebarFooter className="gap-1 px-3 pb-4">
          <Link to="/sinkronisasi" className="block rounded-lg border-t border-sidebar-border px-2.5 pt-3 pb-1 outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring">
            <span className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
              <span aria-hidden className={cn("size-2 shrink-0 rounded-full", session.sendOn ? "bg-ok" : "bg-chart-2")} />{session.sendOn ? "Kirim ke toko aktif" : "Mode uji menyala"}
            </span>
            <span className="mt-0.5 block text-[13px] text-muted-foreground">{session.sendOn ? (session.demo ? "Perubahan masuk ke toko contoh." : "Perubahan masuk ke toko asli.") : "Perubahan hanya dicatat, belum dikirim ke toko."}</span>
          </Link>
          {session.demo ? <p className="px-2.5 text-[13px] text-muted-foreground">Data contoh, bukan toko asli.</p> : null}
          {session.authEnabled ? <Button variant="link" size="sm" className="w-fit px-2.5" onClick={signOut}>Keluar</Button> : null}
        </SidebarFooter>
      </Sidebar>
      <div className="flex min-w-0 flex-1 flex-col bg-background">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b bg-sidebar px-4 md:hidden">
          <span className="mr-auto text-sm font-semibold">Omnichannel</span>
          {session.demo ? <span className="text-xs text-muted-foreground">Data contoh</span> : null}
          <Link to="/sinkronisasi"><ToneBadge tone={session.sendOn ? "ok" : "warn"}>{session.sendOn ? "Kirim aktif" : "Mode uji"}</ToneBadge></Link>
          {session.authEnabled ? <Button size="icon-sm" variant="ghost" aria-label="Keluar" className="-mr-2" onClick={signOut}><LogOutIcon /></Button> : null}
        </div>
        {session.keyMissing ? (
          <Strip tone="bad" icon={TriangleAlertIcon}>
            <strong className="font-semibold">Kunci API belum diatur.</strong> Isi CUAN_API_KEY di server, lalu mulai ulang aplikasinya. Sampai itu, data toko belum bisa dimuat.
          </Strip>
        ) : null}
        <main className="flex min-h-0 flex-1 flex-col"><Outlet /></main>
        <BottomNav />
      </div>
    </SidebarProvider>
  )
}
