import { useRef, useState } from "react"
import { ImageIcon, MessageCircleIcon, PackageIcon, ShoppingBagIcon, VideoIcon } from "lucide-react"
import { Link } from "react-router"

import { About } from "@/components/chat/about"
import { buyerName, kindName } from "@/components/chat/describe"
import { QuickReplies } from "@/components/chat/quick-replies"
import { ChangeBadge } from "@/components/shared/badges"
import { LoadError, LoadingRows } from "@/components/shared/page"
import { PanelFooter, PanelTitle } from "@/components/shared/workspace"
import { ChangeActions } from "@/components/sync/change-actions"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { post, shopApi, type Shop, type ThreadData } from "@/lib/api"
import { number, orderPath, time } from "@/lib/format"
import { usePages, useWrite } from "@/lib/queries"
import { cn } from "@/lib/utils"

/** The longest reply the server takes. */
const MAX = 2000
type Message = ThreadData["messages"][number]
type Reply = NonNullable<ThreadData["reply"]>

const ICON = { image: ImageIcon, video: VideoIcon, order: ShoppingBagIcon, product: PackageIcon, other: MessageCircleIcon }

function Bubble({ message, shop }: { message: Message; shop: Shop }) {
  if (message.from === "system") return <li className="mx-auto max-w-[85%] rounded-lg bg-muted px-3 py-1.5 text-center text-xs text-muted-foreground">{message.text ?? kindName(message)}<span className="block">{time(message.sentAt)}</span></li>
  const mine = message.from === "seller"
  const Icon = message.type === "text" ? null : ICON[message.type]
  return (
    <li className={cn("flex max-w-[85%] flex-col gap-1", mine ? "items-end self-end" : "items-start self-start")}>
      <div className={cn("rounded-xl px-3.5 py-2.5", mine ? "bg-selected" : "border bg-background")}>
        <span className="sr-only">{mine ? "Anda: " : "Pembeli: "}</span>
        {Icon ? (
          <span className="flex items-start gap-2.5">
            <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              <span className="block font-medium">{kindName(message)}</span>
              {message.orderId ? message.order
                ? <Link className="font-medium break-all text-primary hover:underline" to={orderPath(shop, message.orderId)}>{message.orderId}</Link>
                : <span className="break-all">{message.orderId}</span> : null}
              {message.productId ? <span className="block break-words">{message.product?.name ?? `Nomor produk ${message.productId}`}</span> : null}
              {!message.orderId && !message.productId ? <span className="block text-[13px] text-muted-foreground">Lihat isinya di aplikasi penjual.</span> : null}
            </span>
          </span>
        ) : <p className="break-words whitespace-pre-wrap">{message.text ?? "Pesan kosong"}</p>}
      </div>
      <span className="px-1 text-xs text-muted-foreground">{time(message.sentAt)}</span>
    </li>
  )
}

function meaning(reply: Reply, sendOn: boolean): string {
  switch (reply.status) {
    case "pending": return sendOn ? "Menunggu dikirim ke pembeli." : "Belum dikirim ke pembeli. Ikut terkirim kalau pengiriman dinyalakan dalam 30 menit."
    case "sending": return "Sedang dikirim."
    case "failed": return "Belum sampai ke pembeli."
    default: return "Pembeli mungkin sudah menerimanya. Periksa dulu sebelum mengirim lagi."
  }
}

/** A reply that did not arrive for certain. It looks different from the sent ones on purpose. */
function OpenReply({ reply, sendOn }: { reply: Reply; sendOn: boolean }) {
  return (
    <li className="flex max-w-[85%] flex-col gap-2.5 self-end rounded-xl border border-dashed border-input px-3.5 py-3">
      <div className="flex items-center justify-between gap-3"><span className="text-xs text-muted-foreground">Balasan Anda, {time(reply.createdAt)}</span><ChangeBadge status={reply.status} sendOn={sendOn} /></div>
      <p className="break-words whitespace-pre-wrap">{reply.text}</p>
      <p className="text-[13px] text-soft-foreground">{meaning(reply, sendOn)}{reply.note ? ` ${reply.note}` : ""}</p>
      <ChangeActions key={reply.id} change={reply} sendOn={sendOn} />
    </li>
  )
}

function Composer({ path, blocked, closed, sendOn }: { path: string; /** Why writing has to wait. */ blocked: string | null; closed: string | null; sendOn: boolean }) {
  const [text, setText] = useState("")
  const box = useRef<HTMLTextAreaElement>(null)
  // The server answered, so the text is now in the chat or in the open reply above. Without an answer it stays in the box.
  const write = useWrite((body: { text: string }) => post(`${path}/reply`, body), () => setText(""))
  if (closed) return <PanelFooter><p className="text-muted-foreground">{closed}</p></PanelFooter>
  const length = text.trim().length
  const off = blocked !== null || write.isPending
  return (
    <PanelFooter>
      {/* Outside the form: the editor of the ready replies has its own, and saving it must never send this reply. */}
      <QuickReplies disabled={off} onPick={(ready) => { setText((now) => (now.trim() ? `${now.trimEnd()}\n${ready}` : ready)); box.current?.focus() }} />
      <form className="flex flex-col gap-2.5" onSubmit={(e) => { e.preventDefault(); if (length && length <= MAX && !off) write.mutate({ text }) }}>
        <Textarea ref={box} aria-label="Tulis balasan" placeholder="Tulis balasan" className="max-h-40" value={text} disabled={off} aria-invalid={length > MAX || undefined} onChange={(e) => setText(e.target.value)} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className={cn("min-w-0 flex-1 basis-40 text-[13px] text-muted-foreground", length > MAX && "text-bad")}>
            {blocked ?? (length > MAX ? `Paling panjang ${number(MAX)} huruf, sekarang ${number(length)}.` : null)}
          </p>
          <Button type="submit" size="lg" disabled={off || !length || length > MAX}>{write.isPending ? <Spinner /> : null}{sendOn ? "Kirim balasan" : "Catat balasan"}</Button>
        </div>
      </form>
    </PanelFooter>
  )
}

/** One conversation. Mount it with a key per conversation. */
export function Thread({ shop, conversationId, canReply, sendOn }: {
  shop: Shop; conversationId: string
  /** null: the conversation is not in the loaded list, so its state is not known. */
  canReply: boolean | null; sendOn: boolean
}) {
  const path = `${shopApi(shop)}/chat/${encodeURIComponent(conversationId)}`
  const thread = usePages<ThreadData>(path, 60_000)
  const pages = thread.data?.pages
  const reply = pages?.[0]?.reply ?? null
  // New messages move the pages, so one message can come twice.
  const messages = pages ? [...new Map(pages.flatMap((p) => p.messages).map((m) => [m.messageId, m])).values()].reverse() : null
  const blocked = !pages ? "Percakapan belum termuat."
    : reply?.status === "unknown" ? "Balasan sebelumnya belum pasti terkirim. Periksa dulu di atas."
    : reply?.status === "sending" || (reply?.status === "pending" && sendOn) ? "Tunggu balasan sebelumnya selesai dikirim." : null
  const closed = !shop.caps.includes("chat_reply") ? "Chat toko ini hanya bisa dibaca dari sini. Balas lewat aplikasi penjual."
    : canReply === false ? "Percakapan ini sudah ditutup oleh platform, jadi tidak bisa dibalas." : null
  return (
    <>
      <div className="shrink-0 border-b px-4 py-3 md:px-5"><PanelTitle className="text-base">{buyerName(conversationId)}</PanelTitle>{messages ? <About messages={messages} shop={shop} /> : null}</div>
      {thread.error ? <LoadError title={messages ? "Pesan terbaru belum bisa dimuat" : "Percakapan belum bisa dimuat"} error={thread.error} retry={() => void thread.refetch()} /> : null}
      {/* Reversed, so the view starts at the newest message and stays put when older ones are added above. */}
      <div role="region" aria-label="Isi percakapan" tabIndex={0} className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
        {messages ? (
          <div className="mb-auto w-full p-4 text-sm md:p-5">
            {thread.hasNextPage ? <Button variant="outline" size="sm" className="mx-auto mb-4 flex" disabled={thread.isFetchingNextPage} onClick={() => void thread.fetchNextPage()}>{thread.isFetchingNextPage ? <Spinner /> : null}Muat pesan sebelumnya</Button> : null}
            {messages.length || reply ? (
              <ul className="flex flex-col gap-3.5">
                {messages.map((m) => <Bubble key={m.messageId} message={m} shop={shop} />)}
                {reply ? <OpenReply reply={reply} sendOn={sendOn} /> : null}
              </ul>
            ) : <p className="py-10 text-center text-muted-foreground">{thread.hasNextPage ? "Tidak ada pesan yang bisa ditampilkan di bagian ini. Muat pesan sebelumnya." : "Belum ada pesan di percakapan ini."}</p>}
          </div>
        ) : thread.error ? null : <div className="mb-auto w-full"><LoadingRows rows={4} /></div>}
      </div>
      <Composer path={path} blocked={blocked} closed={closed} sendOn={sendOn} />
    </>
  )
}
