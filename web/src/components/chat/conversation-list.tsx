import { Link } from "react-router"

import { buyerName, isWaiting, preview } from "@/components/chat/describe"
import { ToneBadge } from "@/components/shared/badges"
import type { Conversation } from "@/lib/api"
import { ago, number } from "@/lib/format"
import { cn } from "@/lib/utils"

export function ConversationList({ rows, active, linkTo, replace }: { rows: Conversation[]; active: string | null; linkTo: (id: string) => string; replace: boolean }) {
  return (
    <ul aria-label="Percakapan" className="divide-y border-y">
      {rows.map((c) => (
        <li key={c.conversationId}>
          <Link
            to={linkTo(c.conversationId)} replace={replace} aria-current={c.conversationId === active ? "true" : undefined}
            className={cn("block px-4 py-3 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", c.conversationId === active && "bg-selected hover:bg-selected")}
          >
            <span className="flex items-baseline gap-2">
              <span className={cn("min-w-0 flex-1 truncate text-sm", c.unread ? "font-semibold" : "font-medium")}>{buyerName(c.conversationId)}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{c.lastMessage?.sentAt ? ago(c.lastMessage.sentAt) : ""}</span>
            </span>
            <span className="mt-1 flex items-center gap-2">
              <span className={cn("min-w-0 flex-1 truncate text-[13px]", c.unread ? "text-foreground" : "text-muted-foreground")}>{preview(c.lastMessage)}</span>
              {c.unread ? <ToneBadge tone="info">{number(c.unread)} baru</ToneBadge> : isWaiting(c) ? <ToneBadge tone="warn">Perlu dibalas</ToneBadge> : !c.canReply ? <ToneBadge tone="neutral">Ditutup</ToneBadge> : null}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
