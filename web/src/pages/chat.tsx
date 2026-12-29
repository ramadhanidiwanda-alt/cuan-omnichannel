import { useState } from "react"
import { MessageCircleIcon, RefreshCwIcon, StoreIcon } from "lucide-react"
import { Link, useNavigate, useSearchParams } from "react-router"

import { ConversationList } from "@/components/chat/conversation-list"
import { isWaiting } from "@/components/chat/describe"
import { Thread } from "@/components/chat/thread"
import { Segments, ShopPicker } from "@/components/shared/controls"
import { EmptyState, LoadError, LoadingRows } from "@/components/shared/page"
import { PanelHint, PlainPage, Strip, Workspace } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { useWide } from "@/hooks/use-wide"
import { shopApi, type ChatData, type Shop } from "@/lib/api"
import { ago, chatPath, number, shopKey, shortShopName } from "@/lib/format"
import { useChatWaiting, usePages, useSession } from "@/lib/queries"
import { useOpenRow } from "@/lib/use-panel"
import { useSelectedShop } from "@/lib/use-shop"

export function ChatPage() {
  const { query, shops, shop, select } = useSelectedShop("chat")
  if (!shop) {
    return (
      <PlainPage title="Chat">
        {!query.data ? (query.error ? <LoadError error={query.error} retry={() => void query.refetch()} /> : <LoadingRows />) : query.data.loading ? <LoadingRows /> : (
          <EmptyState icon={StoreIcon} title="Belum ada toko yang chatnya bisa dibaca" action={<Button asChild><Link to="/toko">Buka halaman Toko</Link></Button>}>
            Chat tersedia untuk TikTok Shop. Kalau tokonya sudah tersambung, sambungkan ulang di app.cuaninsight.com, lalu muat ulang daftar toko.
          </EmptyState>
        )}
      </PlainPage>
    )
  }
  return <ShopChat key={shopKey(shop)} shop={shop} shops={shops} all={query.data?.shops ?? []} onShop={select} />
}

function ShopChat({ shop, shops, all, onShop }: { shop: Shop; shops: Shop[]; all: Shop[]; onShop: (key: string) => void }) {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const wide = useWide()
  const sendOn = useSession().data?.sendOn ?? false
  const [show, setShow] = useState<"all" | "waiting">("all")
  const opened = params.get("percakapan")

  const list = usePages<ChatData>(`${shopApi(shop)}/chat`, 120_000)
  const pages = list.data?.pages
  // A new message moves its conversation to the top, so one can stand on two pages.
  const conversations = [...new Map((pages ?? []).flatMap((p) => p.conversations).map((c) => [c.conversationId, c])).values()]
  const waiting = conversations.filter(isWaiting)
  const rows = show === "waiting" ? waiting : conversations
  // One list for both filters: switching them must not close the conversation, and the reply being written, on the right.
  const current = useOpenRow("chat", opened, rows[0]?.conversationId ?? null)
  const open = conversations.find((c) => c.conversationId === current)
  const base = `/chat?toko=${encodeURIComponent(shopKey(shop))}`
  // Buyers of these shops write too, so the seller must know that their chats are not here.
  const elsewhere = all.filter((s) => !s.caps.includes("chat"))
  const counts = new Map(useChatWaiting().data?.shops.flatMap((s) => (s.count === null ? [[shopKey(s), "?"]] : s.count ? [[shopKey(s), `${number(s.count)}${s.more ? "+" : ""}`]] : [])))

  return (
    <Workspace
      title="Chat"
      description={shops.length === 1 ? shortShopName(shop, shops) : undefined}
      actions={<>
        <ShopPicker shops={shops} value={shop} onChange={onShop} counts={counts} />
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="whitespace-nowrap">{list.isFetching ? "Sedang memuat…" : pages?.[0] ? `Dimuat ${ago(pages[0].readAt)}` : "Belum dimuat"}</span>
          <Button variant="outline" aria-label="Muat ulang" disabled={list.isFetching} onClick={() => void list.refetch()}>{list.isFetching ? <Spinner /> : <RefreshCwIcon />} <span className="hidden sm:inline">Muat ulang</span></Button>
        </div>
      </>}
      top={<>
        {list.error ? <LoadError title={pages ? "Chat terbaru belum bisa dimuat" : "Chat belum bisa dimuat"} error={list.error} retry={() => void list.refetch()} /> : null}
        {elsewhere.length ? <Strip tone="neutral">Chat {elsewhere.map((s) => shortShopName(s, all)).join(" dan ")} dibalas di aplikasi penjualnya.</Strip> : null}
      </>}
      toolbar={conversations.length ? (
        <Segments label="Saring percakapan" value={show} onChange={setShow}
          options={[{ value: "all", label: "Semua" }, { value: "waiting", label: "Perlu dibalas", count: waiting.length }]} />
      ) : undefined}
      listLabel="Daftar chat"
      panelLabel="Isi chat"
      panelClass="lg:w-[56%] xl:w-[60%]"
      panel={current ? <Thread key={current} shop={shop} conversationId={current} canReply={open ? open.canReply : null} sendOn={sendOn} /> : <PanelHint>Pilih percakapan untuk membaca isinya.</PanelHint>}
      open={opened !== null}
      onBack={() => void navigate(base)}
    >
      {!pages ? (list.error ? null : <LoadingRows />) : rows.length ? (
        <ConversationList rows={rows} active={current} linkTo={(id) => chatPath(shop, id)} replace={wide} />
      ) : show === "waiting" ? (
        <EmptyState icon={MessageCircleIcon} title="Tidak ada yang perlu dibalas">{list.hasNextPage ? "Dihitung dari percakapan yang sudah dimuat." : null}</EmptyState>
      ) : list.hasNextPage ? <EmptyState icon={MessageCircleIcon} title="Tidak ada percakapan di bagian ini">Muat percakapan sebelumnya untuk melihat yang lain.</EmptyState>
        : <EmptyState icon={MessageCircleIcon} title="Belum ada percakapan">Chat dari pembeli muncul di sini.</EmptyState>}
      {list.hasNextPage ? <Button variant="outline" className="mx-auto my-4 flex" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? <Spinner /> : null}Muat percakapan sebelumnya</Button> : null}
    </Workspace>
  )
}
