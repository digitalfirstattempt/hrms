"use client";

import { CalendarDays, MapPin, MoreVertical, Pencil, Users, XCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { isOwner, type Role } from "@fa/shared";
import { EmptyState } from "@/components/patterns/empty-state";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDay, formatTime, kolkataDay } from "@/lib/datetime";
import type { SetParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCan } from "@/lib/permissions";
import { ConfirmDialog } from "./confirm-dialog";
import { Pager } from "@/components/patterns/pager";
import { LoadError } from "@/components/patterns/load-error";
import { useCancelMeeting, useMeetings, type Meeting, type MeetingWhen } from "./queries";

const WHEN_LABEL: Record<MeetingWhen, string> = { UPCOMING: "Upcoming", PAST: "Past" };

/** Server-paginated meeting agenda, grouped by day in India time. */
export function MeetingList({
  me,
  when,
  page,
  pageSize,
  onParams,
  onEdit,
}: {
  me: { id: string; role: Role };
  when: MeetingWhen;
  page: number;
  pageSize: number;
  onParams: SetParams;
  onEdit: (meeting: Meeting) => void;
}) {
  const { data, isPending, error, isFetching } = useMeetings({ when, page, pageSize });
  useClampPage(data, (p) => onParams({ mpage: p > 1 ? String(p) : null }));
  const cancel = useCancelMeeting();
  const [cancelling, setCancelling] = useState<Meeting | null>(null);
  const mayEdit = useCan("meetings", "edit");
  const mayCancel = useCan("meetings", "delete");
  const canChange = (meeting: Meeting) => (mayEdit || mayCancel) && (isOwner(me.role) || meeting.organizer.id === me.id);

  const days: { day: string; label: string; meetings: Meeting[] }[] = [];
  for (const meeting of data?.items ?? []) {
    const day = kolkataDay(meeting.startsAt);
    const group = days.at(-1);
    if (group?.day === day) group.meetings.push(meeting);
    else days.push({ day, label: formatDay(meeting.startsAt), meetings: [meeting] });
  }

  const onCancel = () => {
    if (!cancelling) return;
    cancel.mutate(cancelling.id, {
      onSuccess: () => {
        toast.success("Meeting cancelled.");
        setCancelling(null);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Select value={when} onValueChange={(v) => onParams({ when: v === "UPCOMING" ? null : v, mpage: null })}>
        <SelectTrigger className="w-full sm:w-40" aria-label="Which meetings">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(["UPCOMING", "PAST"] as const).map((w) => (
            <SelectItem key={w} value={w}>
              {WHEN_LABEL[w]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={when === "UPCOMING" ? "No upcoming meetings" : "No past meetings"}
          hint={when === "UPCOMING" ? "Meetings you set up or are invited to show here." : "Meetings that have ended show here."}
        />
      ) : (
        <div className="rounded-xl border bg-card" aria-busy={isFetching}>
          {days.map((group) => (
            <section key={group.day} aria-label={group.label} className="border-b last:border-b-0">
              <h3 className="bg-muted/50 px-4 py-2 text-overline text-muted-foreground uppercase">{group.label}</h3>
              <ul>
                {group.meetings.map((meeting) => (
                  <li key={meeting.id} className="flex items-start gap-3 border-t px-4 py-3 first:border-t-0">
                    <p className="tabular w-20 shrink-0 text-sm whitespace-nowrap">
                      {formatTime(meeting.startsAt)}
                      <span className="block text-xs text-muted-foreground">
                        <span className="sr-only">to </span>
                        {formatTime(meeting.endsAt)}
                      </span>
                    </p>
                    <div className="grid min-w-0 flex-1 gap-1">
                      <p className="font-medium">{meeting.title}</p>
                      {meeting.location && (
                        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <MapPin className="size-3.5 shrink-0" />
                          <span className="truncate">{meeting.location}</span>
                        </p>
                      )}
                      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Users className="size-3.5 shrink-0" />
                        <span className="min-w-0">
                          {meeting.organizer.id === me.id ? "You" : meeting.organizer.name} with{" "}
                          {meeting.attendees.map((a) => (a.id === me.id ? "you" : a.name)).join(", ")}
                        </span>
                      </p>
                      {meeting.notes && <p className="line-clamp-2 text-xs text-muted-foreground">{meeting.notes}</p>}
                    </div>
                    {canChange(meeting) && when === "UPCOMING" && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${meeting.title}`}>
                            <MoreVertical />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-auto min-w-44">
                          {mayEdit && (
                            <DropdownMenuItem onSelect={() => onEdit(meeting)}>
                              <Pencil /> Edit
                            </DropdownMenuItem>
                          )}
                          {mayCancel && (
                            <DropdownMenuItem variant="destructive" onSelect={() => setCancelling(meeting)}>
                              <XCircle /> Cancel meeting
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => onParams({ mpage: p > 1 ? String(p) : null })} />
          </div>
        </div>
      )}
      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(open) => !open && setCancelling(null)}
        title="Cancel this meeting?"
        description={cancelling ? `"${cancelling.title}" is removed from everyone's list.` : ""}
        confirmLabel="Cancel meeting"
        pending={cancel.isPending}
        onConfirm={onCancel}
      />
    </div>
  );
}
