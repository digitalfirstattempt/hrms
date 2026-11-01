"use client";

import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { MessagesSquare, Plus, UsersRound } from "lucide-react";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { COMPANY, previewLine } from "./format";
import type { useConversations } from "./queries";

function Unread({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span
      aria-label={`${count} unread`}
      className="tabular flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground"
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

function Row({
  selected,
  onPhone,
  onClick,
  icon,
  title,
  preview,
  time,
  unread,
}: {
  selected: boolean;
  /** False while no conversation is open on a phone (the channel is only the wide screens' default): the highlight starts at `md`. */
  onPhone: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  preview: string;
  time?: string;
  unread: number;
}) {
  return (
    <li>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={onClick}
        className={cn(
          "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
          selected && (onPhone ? "bg-primary-soft hover:bg-primary-soft" : "md:bg-primary-soft md:hover:bg-primary-soft"),
        )}
      >
        {icon}
        <span className="grid min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={cn("truncate text-sm", unread > 0 ? "font-semibold" : "font-medium")}>{title}</span>
            {time && <span className="shrink-0 text-xs text-muted-foreground">{time}</span>}
          </span>
          <span className={cn("truncate text-xs", unread > 0 ? "text-foreground" : "text-muted-foreground")}>{preview}</span>
        </span>
        <Unread count={unread} />
      </button>
    </li>
  );
}

/**
 * The company channel (always first) and the caller's direct conversations, newest message first, a page at a time
 * (the API's `GET /chat/conversations`). `selected` is `COMPANY` or the other person's id.
 */
export function ConversationList({
  query,
  meId,
  selected,
  opened,
  onSelect,
  onNew,
  onPage,
}: {
  query: ReturnType<typeof useConversations>;
  meId: string;
  selected: string;
  /** Whether the URL names the conversation (`?with=`); without it the channel is only the default on wide screens. */
  opened: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onPage: (page: number) => void;
}) {
  const { data, error, isPending } = query;
  return (
    <div className="flex min-h-0 flex-col gap-2 p-2">
      <div className="flex items-center justify-between gap-2 px-1 pt-1">
        <h2 className="text-sm font-semibold">Conversations</h2>
        <Button size="sm" variant="outline" onClick={onNew}>
          <Plus /> New message
        </Button>
      </div>
      {error ? (
        <LoadError error={error} compact onRetry={() => void query.refetch()} />
      ) : isPending ? (
        <div className="grid gap-2 p-1">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : (
        <>
          <ul aria-label="Conversations" className="grid min-h-0 gap-0.5 overflow-y-auto">
            <Row
              selected={selected === COMPANY}
              onPhone={opened}
              onClick={() => onSelect(COMPANY)}
              icon={
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
                  <UsersRound className="size-4" aria-hidden />
                </span>
              }
              title="Company chat"
              preview={previewLine(data.company.lastMessage, meId, true)}
              time={data.company.lastMessage ? formatDateTime(data.company.lastMessage.createdAt) : undefined}
              unread={data.company.unread}
            />
            {data.items.map((conversation) => (
              <Row
                key={conversation.peer.id}
                selected={selected === conversation.peer.id}
                onPhone={opened}
                onClick={() => onSelect(conversation.peer.id)}
                icon={
                  <Avatar className="size-9">
                    <AvatarFallback className="bg-muted text-sm">{conversation.peer.name.charAt(0).toUpperCase()}</AvatarFallback>
                  </Avatar>
                }
                title={conversation.peerArchived ? `${conversation.peer.name} (archived)` : conversation.peer.name}
                preview={previewLine(conversation.lastMessage, meId, false)}
                time={formatDateTime(conversation.lastMessage.createdAt)}
                unread={conversation.unread}
              />
            ))}
          </ul>
          {data.items.length === 0 && (
            <p className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
              <MessagesSquare className="size-4 shrink-0" aria-hidden /> No direct messages yet. Use New message to start one.
            </p>
          )}
          {data.total > DEFAULT_PAGE_SIZE && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />}
        </>
      )}
    </div>
  );
}
