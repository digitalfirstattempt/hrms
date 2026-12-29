"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, TASK_STATUSES, canAccess, findNavItem } from "@fa/shared";
import { CalendarPlus, Lock, Plus } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { pageParam, useListParams } from "@/lib/list-params";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { MeetingFormSheet } from "./meeting-form-sheet";
import { MeetingList } from "./meeting-list";
import type { Meeting, MeetingWhen, Task, TaskView } from "./queries";
import { TaskFormSheet } from "./task-form-sheet";
import { TaskList } from "./task-list";

const TABS = [
  { value: "tasks", label: "Tasks" },
  { value: "meetings", label: "Meetings" },
] as const;
const TASK_VIEWS: readonly TaskView[] = ["MINE", "CREATED", "ALL"];

/**
 * Tasks & meetings (T-403): personal to-dos, tasks given to the team, and the meeting agenda.
 * The role checks here only hide controls; the API decides (`taskScope`, `meetingScope`, D-019).
 */
export function TasksView() {
  const me = useCurrentUser();
  const item = findNavItem("tasks", me.role);
  const { searchParams, page, setParams } = useListParams();
  const seesTasks = useCan("tasks", "view");
  const seesMeetings = useCan("meetings", "view");
  const tabs = TABS.filter((t) => (t.value === "tasks" ? seesTasks : seesMeetings));
  // A tab the person may not open falls back to the one they may; undefined when neither is left.
  const tab = (tabs.find((t) => t.value === searchParams.get("view")) ?? tabs[0])?.value;
  const show = TASK_VIEWS.find((v) => v === searchParams.get("show")) ?? "MINE";
  const status = TASK_STATUSES.find((s) => s === searchParams.get("status"));
  const due = searchParams.get("due") === "DUE";
  const when: MeetingWhen = searchParams.get("when") === "PAST" ? "PAST" : "UPCOMING";
  const q = searchParams.get("q") ?? "";
  const meetingPage = pageParam(searchParams.get("mpage"));
  const maySchedule = useCan("meetings", "create");
  const mayEditMeeting = useCan("meetings", "edit");
  const mayAdd = useCan("tasks", "create");

  const [taskSheet, setTaskSheet] = useState<{ open: boolean; task?: Task }>({ open: false });
  const [meetingSheet, setMeetingSheet] = useState<{ open: boolean; meeting?: Meeting }>({ open: false });

  if (!item) return null;
  if (!canAccess(me.role, item) || !tab) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }

  return (
    <>
      <PageHeader
        title={item.title}
        description={item.purpose}
        actions={
          tab === "tasks" ? (
            mayAdd && (
              <Button onClick={() => setTaskSheet({ open: true })}>
                <Plus /> Add task
              </Button>
            )
          ) : (
            maySchedule && (
              <Button onClick={() => setMeetingSheet({ open: true })}>
                <CalendarPlus /> Schedule meeting
              </Button>
            )
          )
        }
      />
      <Tabs className="min-w-0" value={tab} onValueChange={(v) => setParams({ view: v === "tasks" ? null : v })}>
        <TabsList>
          {tabs.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="tasks" className="mt-2 min-w-0">
          <TaskList
            me={me}
            view={show}
            status={status}
            due={due}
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
      {(maySchedule || mayEditMeeting) && (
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
