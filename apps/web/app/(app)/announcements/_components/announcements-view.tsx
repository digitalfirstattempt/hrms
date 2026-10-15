"use client";

import { ANNOUNCING_ROLES, DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, canPostAnnouncements, findNavItem, isOwner } from "@fa/shared";
import { Lock, Megaphone, Plus, Search, Trash2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTime } from "@/lib/datetime";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { AnnouncementPoll } from "./announcement-poll";
import { ArchiveAnnouncementDialog } from "./archive-announcement-dialog";
import { PostAnnouncementSheet } from "./post-announcement-sheet";
import { useAnnouncements, type Announcement } from "./queries";

/** Who a new post reaches, by the author's role (D-018). Only roles that may post are listed. */
const AUDIENCE: Record<(typeof ANNOUNCING_ROLES)[number], string> = {
  BOSS: "Everyone in the company sees it.",
  MANAGER: "Everyone who reports to you sees it: your team leads, their recruiters and accounts.",
  TL: "Your recruiters see it.",
};

/**
 * Announcements (T-404): everyone reads the posts meant for them; the Owner, Managers and TLs post and remove their own
 * (the Owner any). The role checks here only hide controls; the API decides (`announcementScope`).
 */
export function AnnouncementsView() {
  const me = useCurrentUser();
  const item = findNavItem("announcements", me.role);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const [posting, setPosting] = useState(false);
  const [archiving, setArchiving] = useState<Announcement | null>(null);
  const { data, isPending, error, isFetching } = useAnnouncements({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });

  /** Updates the URL query; an empty value removes the key. */
  const setParams = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));

  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }

  const audience = canPostAnnouncements(me.role) ? AUDIENCE[me.role] : undefined;
  const canRemove = (a: Announcement) => audience !== undefined && (isOwner(me.role) || a.createdBy.id === me.id);

  const onSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setParams({ q: String(new FormData(event.currentTarget).get("q") ?? "").trim(), page: null });
  };

  return (
    <>
      <PageHeader
        title={item.title}
        description={item.purpose}
        actions={
          audience && (
            <Button onClick={() => setPosting(true)}>
              <Plus /> Post announcement
            </Button>
          )
        }
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <form role="search" onSubmit={onSearch} className="relative max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input key={q} name="q" defaultValue={q} placeholder="Search announcements" aria-label="Search announcements" className="pl-8" />
        </form>

        {error ? (
          <LoadError error={error} />
        ) : isPending ? (
          <div className="grid gap-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-28 rounded-xl" />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <EmptyState
            icon={Megaphone}
            title={q ? "No announcements match your search" : "No announcements yet"}
            hint={q ? "Try a different word." : audience ? "Post the first one to share news with your team." : "News from your managers shows up here."}
          />
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3" aria-busy={isFetching}>
            {data.items.map((announcement) => (
              <article key={announcement.id} className="grid gap-2 rounded-xl border bg-card p-4">
                <header className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold break-words">{announcement.title}</h2>
                    <p className="text-xs text-muted-foreground">
                      {announcement.createdBy.name} · {ROLE_LABEL[announcement.createdBy.role]} ·{" "}
                      <time dateTime={announcement.createdAt}>{formatDateTime(announcement.createdAt)}</time>
                    </p>
                  </div>
                  {canRemove(announcement) && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${announcement.title}`}
                      onClick={() => setArchiving(announcement)}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </header>
                <p className="text-sm break-words whitespace-pre-line">{announcement.body}</p>
                {announcement.poll && <AnnouncementPoll announcement={announcement} poll={announcement.poll} />}
              </article>
            ))}
            <Pager
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onPage={(value) => setParams({ page: value > 1 ? String(value) : null })}
            />
          </div>
        )}
      </div>
      {audience && (
        <>
          <PostAnnouncementSheet open={posting} onOpenChange={setPosting} audience={audience} />
          <ArchiveAnnouncementDialog announcement={archiving} onOpenChange={(open) => !open && setArchiving(null)} />
        </>
      )}
    </>
  );
}
