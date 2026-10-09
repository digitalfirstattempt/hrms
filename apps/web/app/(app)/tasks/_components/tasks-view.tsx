"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, TASK_STATUSES, canAccess, findNavItem } from "@fa/shared";
import { CalendarPlus, Lock, Plus } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCurrentUser } from "@/lib/session";
import { MeetingFormSheet } from "./meeting-form-sheet";
import { MeetingList } from "./meeting-list";
import type { Meeting, MeetingWhen, Task, TaskView } from "./queries";
import { TaskFormSheet } from "./task-form-sheet";
import { TaskList } from "./task-list";

const TABS = ["tasks", "meetings"] as const;
type Tab = (typeof TABS)[number];
const TASK_VIEWS: readonly TaskView[] = ["MINE", "CREATED", "ALL"];

/**
 * Tasks & meetings (T-403): personal to-dos, tasks given to the team, and the meeting agenda.
 * The role checks here only hide controls; the API decides (`taskScope`, `meetingScope`, D-014).
 */
export function TasksView() {
  const me = useCurrentUser();
  const item = findNavItem("tasks", me.role);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tab: Tab = TABS.find((t) => t === searchParams.get("view")) ?? "tasks";
  const show = TASK_VIEWS.find((v) => v === searchParams.get("show")) ?? "MINE";
  const status = TASK_STATUSES.find((s) => s === searchParams.get("status"));
  const when: MeetingWhen = searchParams.get("when") === "PAST" ? "PAST" : "UPCOMING";
  const q = searchParams.get("q") ?? "";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const meetingPage = Math.max(1, Number(searchParams.get("mpage")) || 1);
  const canSchedule = me.role === "BOSS" || me.role === "MANAGER" || me.role === "TL";

  const [taskSheet, setTaskSheet] = useState<{ open: boolean; task?: Task }>({ open: false });
  const [meetingSheet, setMeetingSheet] = useState<{ open: boolean; meeting?: Meeting }>({ open: false });

  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }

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

  return (
    <>
      <PageHeader
        title={item.title}
        description={item.purpose}
        actions={
          tab === "tasks" ? (
            <Button onClick={() => setTaskSheet({ open: true })}>
              <Plus /> Add task
            </Button>
          ) : (
            canSchedule && (
              <Button onClick={() => setMeetingSheet({ open: true })}>
                <CalendarPlus /> Schedule meeting
              </Button>
            )
          )
        }
      />
      <Tabs className="min-w-0" value={tab} onValueChange={(v) => setParams({ view: v === "tasks" ? null : v })}>
        <TabsList>
          <TabsTrigger value="tasks">Tasks</TabsTrigger>
          <TabsTrigger value="meetings">Meetings</TabsTrigger>
        </TabsList>
        <TabsContent value="tasks" className="mt-2 min-w-0">
          <TaskList
            me={me}
            view={show}
            status={status}
            q={q}
            page={page}
            pageSize={DEFAULT_PAGE_SIZE}
            onParams={setParams}
            onEdit={(task) => setTaskSheet({ open: true, task })}
          />
        </TabsContent>
        <TabsContent value="meetings" className="mt-2 min-w-0">
          <MeetingList
            me={me}
            when={when}
            page={meetingPage}
            pageSize={DEFAULT_PAGE_SIZE}
            onParams={setParams}
            onEdit={(meeting) => setMeetingSheet({ open: true, meeting })}
          />
        </TabsContent>
      </Tabs>
      <TaskFormSheet open={taskSheet.open} onOpenChange={(open) => setTaskSheet((s) => ({ ...s, open }))} task={taskSheet.task} meId={me.id} />
      {canSchedule && (
        <MeetingFormSheet
          open={meetingSheet.open}
          onOpenChange={(open) => setMeetingSheet((s) => ({ ...s, open }))}
          meeting={meetingSheet.meeting}
          meId={me.id}
        />
      )}
    </>
  );
}
