import { useState } from "react"
import { ArrowLeftRightIcon, BoxesIcon, ChartNoAxesCombinedIcon, EllipsisIcon, HouseIcon, LogOutIcon, PackageIcon, ShoppingBagIcon, StoreIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react"
import { useQueryClient } from "@tanstack/react-query"
import { Link, Outlet, useLocation } from "react-router"
import { toast } from "sonner"

import { ToneBadge } from "@/components/shared/badges"
import { Strip } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub,
  SidebarMenuSubButton, SidebarMenuSubItem, SidebarProvider,
} from "@/components/ui/sidebar"
import { useIsMobile } from "@/hooks/use-mobile"
import { post, type Session } from "@/lib/api"
import { number, shopKey, shopName, shortShopName } from "@/lib/format"
import { useHome } from "@/lib/queries"
import { useSelectedShop } from "@/lib/use-shop"
import { cn } from "@/lib/utils"

interface NavItem { to: string; label: string; icon: LucideIcon; count?: number; tone?: string }

function useNav(): NavItem[] {
  const home = useHome().data
  return [
    { to: "/", label: "Beranda", icon: HouseIcon },
    { to: "/laporan", label: "Laporan", icon: ChartNoAxesCombinedIcon },
    { to: "/pesanan", label: "Pesanan", icon: ShoppingBagIcon, count: home?.shops.reduce((sum, s) => sum + s.ready, 0) },
    { to: "/produk", label: "Produk", icon: PackageIcon, count: home?.unmapped },
    { to: "/stok", label: "Stok", icon: BoxesIcon, count: home?.lowStock.count, tone: "bg-[#ffefd0] text-[#6b3a00]" },
    { to: "/sinkronisasi", label: "Sinkronisasi", icon: ArrowLeftRightIcon, count: home ? home.queue.failed + home.queue.unknown : 0, tone: "bg-[#fce9e7] text-[#a8201a]" },
    { to: "/toko", label: "Toko", icon: StoreIcon },
  ]
}

const isAt = (pathname: string, to: string) => (to === "/" ? pathname === "/" : pathname.startsWith(to))

/** Orders stay per shop, so every shop is its own entry under Pesanan. */
function ShopLinks() {
  const { pathname } = useLocation()
  const { shop } = useSelectedShop("orders")
  const shops = useHome().data?.shops.filter((s) => s.caps.includes("orders")) ?? []
  if (!shops.length) return null
  return (
    <SidebarMenuSub className="mr-0 pr-0" aria-label="Pesanan per toko">
      {shops.map((s) => {
        const active = pathname.startsWith("/pesanan") && shop !== null && shopKey(shop) === shopKey(s)
        const known = s.ready > 0 || s.orders.lastOkAt !== null
        return (
          <SidebarMenuSubItem key={shopKey(s)}>
            <SidebarMenuSubButton asChild isActive={active} className="h-8.5 text-[13px]">
              <Link to={`/pesanan?toko=${encodeURIComponent(shopKey(s))}`} aria-current={active ? "page" : undefined}>
                <span className="min-w-0 flex-1 truncate" title={shopName(s)}>{shortShopName(s, shops)}</span>
                {s.due.late ? <span className="shrink-0 text-xs text-[#ffb4ab]">{number(s.due.late)} telat</span> : null}
                <span className="min-w-4.5 shrink-0 text-right text-xs tabular-nums">{known ? number(s.ready) : "–"}</span>
              </Link>
            </SidebarMenuSubButton>
          </SidebarMenuSubItem>
        )
      })}
    </SidebarMenuSub>
  )
}

function SideNav() {
  const { pathname } = useLocation()
  return (
    <SidebarMenu>
      {useNav().map(({ to, label, icon: Icon, count, tone }) => (
        <SidebarMenuItem key={to}>
          <SidebarMenuButton asChild isActive={isAt(pathname, to)} className="h-9.5 gap-2.5 px-2.5">
            <Link to={to} aria-current={isAt(pathname, to) ? "page" : undefined}>
              <Icon /><span className="flex-1">{label}</span>
              {count ? <span className={cn("text-xs tabular-nums", tone && "rounded-sm px-1.5 leading-4.5 font-semibold", tone)}>{number(count)}</span> : null}
            </Link>
          </SidebarMenuButton>
          {to === "/pesanan" ? <ShopLinks /> : null}
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  )
}

/** The phone has room for five entries: these four, and "Lainnya" for the rest. */
const BOTTOM = ["/", "/pesanan", "/stok", "/laporan"]
const BOTTOM_ITEM = "relative flex h-14.5 min-w-0 flex-col items-center justify-center gap-1 text-xs font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"

function BottomCount({ count, tone }: Pick<NavItem, "count" | "tone">) {
  return tone && count ? <span className={cn("absolute top-1.5 left-1/2 ml-1.5 rounded-sm px-1 text-[11px] leading-4 font-semibold tabular-nums", tone)}>{number(count)}</span> : null
}

function MoreNav({ items }: { items: NavItem[] }) {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const phone = useIsMobile()
  const here = items.some((i) => isAt(pathname, i.to))
  // Only entries with a tone are warnings; the others are plain amounts.
  const warning = items.find((i) => i.tone && i.count)
  return (
    <Sheet open={open && phone} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label={warning ? `Lainnya, ${warning.label} ${number(warning.count!)} perlu dilihat` : "Lainnya"}
        className={cn(BOTTOM_ITEM, "cursor-pointer", here && "text-primary")}
      >
        <EllipsisIcon className="size-5" />Lainnya
        <BottomCount count={warning?.count} tone={warning?.tone} />
      </SheetTrigger>
      <SheetContent side="bottom" className="gap-0 rounded-t-xl pb-[env(safe-area-inset-bottom)]">
        <SheetHeader><SheetTitle>Lainnya</SheetTitle><SheetDescription className="sr-only">Halaman lain di dashboard ini</SheetDescription></SheetHeader>
        <nav aria-label="Menu lainnya" className="flex flex-col px-2 pb-3">
          {items.map(({ to, label, icon: Icon, count, tone }) => (
            <SheetClose asChild key={to}>
              <Link
                to={to} aria-current={isAt(pathname, to) ? "page" : undefined}
                className="flex h-12 items-center gap-3 rounded-md px-3 font-medium outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=page]:text-primary"
              >
                <Icon className="size-5" /><span className="flex-1">{label}</span>
                {count ? <span className={cn("text-xs tabular-nums", tone ? "rounded-sm px-1.5 leading-4.5 font-semibold" : "text-muted-foreground", tone)}>{number(count)}</span> : null}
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
    <SidebarProvider className="h-svh min-h-0 overflow-hidden [--sidebar-width:14.75rem]!">
      <Sidebar collapsible="none" className="hidden shrink-0 md:flex">
        <SidebarHeader className="px-5 pt-4 pb-2">
          <span className="text-[15px] leading-5 font-semibold text-white">Omnichannel</span>
          <span className="text-xs text-[#a3aec2]">lewat Cuan Insight</span>
        </SidebarHeader>
        <SidebarContent><SidebarGroup className="px-3"><nav aria-label="Menu utama"><SideNav /></nav></SidebarGroup></SidebarContent>
        <SidebarFooter className="p-3">
          {session.demo ? <p className="px-2.5 text-xs text-[#a3aec2]">Data contoh, bukan toko asli</p> : null}
          <Link to="/sinkronisasi" className="flex items-start gap-2.5 rounded-lg border border-sidebar-border bg-[#151e31] px-3 py-2.5 text-white outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring">
            <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", session.sendOn ? "bg-[#4fc983]" : "bg-[#f2b035]")} />
            <span>
              <span className="block text-[13px] leading-4.5 font-semibold">{session.sendOn ? "Kirim ke toko aktif" : "Mode uji"}</span>
              <span className="block text-xs text-[#b9c2d4]">{session.sendOn ? (session.demo ? "Masuk ke toko contoh" : "Perubahan masuk ke toko asli") : "Perubahan hanya dicatat"}</span>
            </span>
          </Link>
          {session.authEnabled ? <SidebarMenu><SidebarMenuItem><SidebarMenuButton className="h-9.5 px-2.5" onClick={signOut}><LogOutIcon /><span>Keluar</span></SidebarMenuButton></SidebarMenuItem></SidebarMenu> : null}
        </SidebarFooter>
      </Sidebar>
      <div className="flex min-w-0 flex-1 flex-col bg-muted">
        <div className="flex h-11 shrink-0 items-center gap-2 bg-sidebar px-4 text-white md:hidden">
          <span className="mr-auto text-sm font-semibold">Omnichannel</span>
          {session.demo ? <span className="text-xs text-[#b9c2d4]">Data contoh</span> : null}
          <Link to="/sinkronisasi"><ToneBadge tone={session.sendOn ? "ok" : "warn"}>{session.sendOn ? "Kirim aktif" : "Mode uji"}</ToneBadge></Link>
          {session.authEnabled ? <Button size="icon-sm" variant="ghost" aria-label="Keluar" className="-mr-2 hover:bg-sidebar-accent hover:text-white" onClick={signOut}><LogOutIcon /></Button> : null}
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
