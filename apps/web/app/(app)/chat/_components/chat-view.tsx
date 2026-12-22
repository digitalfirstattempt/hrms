"use client";

import { ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Lock } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { useAgencyShell } from "@/lib/agency-shell";
import { useChatUnread } from "@/lib/chat-unread";
import { useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { ConversationList } from "./conversation-list";
import { COMPANY } from "./format";
import { NewMessageDialog } from "./new-message-dialog";
import { CHAT_POLL_MS, useChatPeer, useConversations } from "./queries";
import { Thread } from "./thread";

/**
 * Chat (T-812): the company channel and one-to-one direct messages. The open conversation is `?with=` (`company` or the
 * other person's id); on a phone no `with` shows the list, on a wider screen it opens the channel. Everything shown
 * is what the API sends: who may read what, the unread counts and which messages exist are all decided there.
 */
export function ChatView() {
  const me = useCurrentUser();
  const item = findNavItem("chat", me.role);
  const { searchParams, setParams } = useListParams();
  const [conversationPage, setConversationPage] = useState(1);
  const [picking, setPicking] = useState(false);
  const conversations = useConversations(conversationPage);
  useClampPage(conversations.data, setConversationPage);
  // Keeps the nav badge on the page's own, faster, interval while the page is open.
  useChatUnread(CHAT_POLL_MS);

  const { agencyName } = useAgencyShell();
  const withParam = searchParams.get("with");
  const selected = withParam ?? COMPANY;
  const peerId = selected === COMPANY ? undefined : selected;
  const listed = conversations.data?.items.find((c) => c.peer.id === peerId);
  // A person with no message yet (just picked) is not in the list: read them by id.
  const lookup = useChatPeer(peerId !== undefined && !conversations.isPending && !listed ? peerId : undefined);

  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }

  const peer = listed?.peer ?? lookup.data;
  const title = peerId === undefined ? "Company chat" : (peer?.name ?? "Loading…");
  const subtitle = peerId === undefined ? `Everyone at ${agencyName ?? "your agency"} can read this.` : peer ? `${ROLE_LABEL[peer.role]} · only the two of you can read this.` : "";
  const unread = peerId === undefined ? (conversations.data?.company.unread ?? 0) : (listed?.unread ?? 0);

  return (
    <>
      <PageHeader title={item.title} description={item.purpose} />
      <div className="flex h-[calc(100dvh-13rem)] min-h-[28rem] overflow-hidden rounded-xl border bg-card">
        <aside className={`${withParam ? "hidden md:flex" : "flex"} w-full shrink-0 flex-col overflow-y-auto border-r md:w-80`} aria-label="Conversation list">
          <ConversationList
            query={conversations}
            meId={me.id}
            selected={selected}
            opened={withParam !== null}
            onSelect={(id) => setParams({ with: id })}
            onNew={() => setPicking(true)}
            onPage={setConversationPage}
          />
        </aside>
        <section className={`${withParam ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col`} aria-label={title}>
          <Thread
            key={selected}
            peerId={peerId}
            title={title}
            subtitle={subtitle}
            archivedPeer={listed?.peerArchived ?? false}
            me={me}
            unread={unread}
            onBack={() => setParams({ with: null })}
          />
        </section>
      </div>
      <NewMessageDialog open={picking} onOpenChange={setPicking} meId={me.id} onPick={(id) => setParams({ with: id })} />
    </>
  );
}
