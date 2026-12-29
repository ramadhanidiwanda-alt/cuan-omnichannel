import type { ChatMessage, Conversation } from "@/lib/api"

/** The platform does not name the buyer, so the end of the conversation number tells them apart. */
export const buyerName = (conversationId: string) => `Pembeli · …${conversationId.slice(-4)}`

const KIND: Record<ChatMessage["type"], string> = { text: "Pesan", image: "Foto", video: "Video", order: "Kartu pesanan", product: "Kartu produk", other: "Pesan jenis lain" }
export const kindName = (message: ChatMessage) => KIND[message.type]

/** One line for the list. */
export function preview(message: ChatMessage | null): string {
  if (!message) return "Belum ada pesan"
  return `${message.from === "seller" ? "Anda: " : ""}${message.text ?? kindName(message)}`
}

export const isWaiting = (c: Conversation) => c.canReply && c.lastMessage?.from === "buyer"
