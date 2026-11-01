"use client";

import { ROLE_LABEL, canArchiveChatMessage, type Role } from "@fa/shared";
import { ArrowLeft, MessageSquareDashed, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { MessageComposer } from "./message-composer";
import { useArchiveMessage, useMarkRead, useThread, type ChatMessage } from "./queries";

/** Within this many pixels of the bottom, a new message keeps the view pinned to the bottom. */
const STICK_PX = 80;

/**
 * One conversation (the parent keys it by conversation, so another one starts fresh): the company channel (`peerId` undefined) or a direct one. Newest messages load first and "Load
 * older messages" adds a page at the top. The newest message seen is sent as the read marker whenever the caller has
 * unread ones here. The Owner may remove a channel message; the API refuses everyone else and every direct one.
 */
export function Thread({
  peerId,
  title,
  subtitle,
  archivedPeer,
  me,
  unread,
  onBack,
}: {
  peerId: string | undefined;
  title: string;
  subtitle: string;
  archivedPeer: boolean;
  me: { id: string; role: Role };
  unread: number;
  onBack: () => void;
}) {
  const [pages, setPages] = useState(1);
  const [removing, setRemoving] = useState<ChatMessage | null>(null);
  const thread = useThread(peerId, pages);
  const markRead = useMarkRead();
  const archive = useArchiveMessage();
  const scroller = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const olderFrom = useRef<number | null>(null);
  const marked = useRef<string | null>(null);
  const newest = thread.messages[thread.messages.length - 1];
  const inChannel = peerId === undefined;
  const mayRemove = inChannel && canArchiveChatMessage(me.role);

  // Pin to the bottom for a new message when the caller was at the bottom; keep the place when older ones load above.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (olderFrom.current !== null) {
      el.scrollTop += el.scrollHeight - olderFrom.current;
      olderFrom.current = null;
    } else if (stuck.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [newest?.id, thread.messages.length]);

  // Tell the API how far the caller has read, once per newest message, only while something here is unread.
  const { mutate: mark } = markRead;
  useEffect(() => {
    if (!newest || unread === 0 || marked.current === newest.id) return;
    marked.current = newest.id;
    mark({ messageId: newest.id, peerId }, { onError: () => (marked.current = null) });
  }, [newest, unread, peerId, mark]);

  const loadOlder = () => {
    olderFrom.current = scroller.current?.scrollHeight ?? null;
    setPages((n) => n + 1);
  };

  const confirmRemove = () => {
    if (!removing) return;
    archive.mutate(removing.id, {
      onSuccess: () => {
        toast.success("Message removed.");
        setRemoving(null);
      },
      onError: (error) => toast.error(errorMessage(error)),
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="Back to conversations" onClick={onBack}>
          <ArrowLeft />
        </Button>
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold">{title}</h2>
          <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
        </div>
      </header>

      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto p-3"
        onScroll={(e) => {
          const el = e.currentTarget;
          stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
        }}
      >
        {thread.error ? (
          <LoadError error={thread.error} compact />
        ) : thread.isPending ? (
          <div className="grid gap-3">
            <Skeleton className="h-12 w-2/3" />
            <Skeleton className="ml-auto h-12 w-1/2" />
            <Skeleton className="h-12 w-3/5" />
          </div>
        ) : thread.messages.length === 0 ? (
          <EmptyState
            compact
            icon={MessageSquareDashed}
            title="No messages yet"
            hint={inChannel ? "Say hello to everyone." : `Start the conversation with ${title}.`}
          />
        ) : (
          <>
            {(thread.hasOlder || thread.loadingOlder) && (
              <div className="mb-3 flex justify-center">
                <Button variant="outline" size="sm" disabled={thread.loadingOlder} onClick={loadOlder}>
                  {thread.loadingOlder ? "Loading…" : "Load older messages"}
                </Button>
              </div>
            )}
            <ul aria-label="Messages" className="grid gap-3">
              {thread.messages.map((message) => {
                const mine = message.sender.id === me.id;
                return (
                  <li key={message.id} className={cn("group flex max-w-[85%] flex-col gap-1", mine ? "ml-auto items-end" : "items-start")}>
                    {inChannel && !mine && (
                      <p className="text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">{message.sender.name}</span> · {ROLE_LABEL[message.sender.role]}
                      </p>
                    )}
                    <div className="flex items-center gap-1">
                      {mine && mayRemove && <RemoveButton message={message} onClick={() => setRemoving(message)} />}
                      <p
                        className={cn(
                          "rounded-2xl px-3 py-2 text-sm break-words whitespace-pre-wrap",
                          mine ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm bg-muted",
                        )}
                      >
                        {message.body}
                      </p>
                      {!mine && mayRemove && <RemoveButton message={message} onClick={() => setRemoving(message)} />}
                    </div>
                    <time dateTime={message.createdAt} className="text-xs text-muted-foreground">
                      {formatDateTime(message.createdAt)}
                    </time>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      {archivedPeer ? (
        <p className="border-t px-3 py-3 text-sm text-muted-foreground">{title} is archived. You can read this conversation but not reply.</p>
      ) : (
        <MessageComposer
          peerId={peerId}
          name={inChannel ? "everyone" : title}
          onSent={() => {
            stuck.current = true;
          }}
        />
      )}

      <ArchiveDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Remove this message?"
        description="It will no longer show for anyone in the company chat. It is archived, not deleted."
        confirmLabel="Remove message"
        pendingLabel="Removing…"
        pending={archive.isPending}
        onConfirm={confirmRemove}
      />
    </div>
  );
}

function RemoveButton({ message, onClick }: { message: ChatMessage; onClick: () => void }) {
  return (
    <Button variant="ghost" size="icon-sm" className="opacity-60 hover:opacity-100 focus-visible:opacity-100" aria-label={`Remove message from ${message.sender.name}`} onClick={onClick}>
      <Trash2 />
    </Button>
  );
}
