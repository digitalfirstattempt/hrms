"use client";

import { ROLE_LABEL, canAccess, findNavItem, isAttendanceLead } from "@fa/shared";
import { CalendarPlus, Lock, Upload } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useListParams } from "@/lib/list-params";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { AttendanceImportSheet } from "./attendance-import-sheet";
import { LeaveFormSheet } from "./leave-form-sheet";
import { LeaveList } from "./leave-list";
import { MyAttendance } from "./my-attendance";
import { PresenceBoard } from "./presence-board";
import { ShortfallBoard } from "./shortfall-board";
import { TeamBoard } from "./team-board";

const TABS = ["mine", "team", "live", "shortfalls", "leave"] as const;
type Tab = (typeof TABS)[number];

/**
 * Attendance (T-402, D-033, T-818, D-156): signing in checks the person in (the button is the fallback) and check-out is a button, the day's late
 * mark from the shift (D-028), the team board and live presence (T-798) for leads, and leave with approval one level up. Every role opens it;
 * the role checks here only pick the tabs, the API decides who sees and does what.
 */
export function AttendanceView() {
  const me = useCurrentUser();
  const item = findNavItem("attendance", me.role);
  const { get, setParams } = useListParams();
  const [asking, setAsking] = useState(false);
  const [importing, setImporting] = useState(false);
  const canImport = useCan("attendance", "create");
  if (!item) return null;
  if (!canAccess(me.role, item)) {
    return <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[me.role]} can't open ${item.title}. Ask your manager if you need it.`} />;
  }

  const lead = isAttendanceLead(me.role);
  const requested = TABS.find((t) => t === get("tab")) ?? "mine";
  const tab: Tab = (requested === "team" || requested === "live" || requested === "shortfalls") && !lead ? "mine" : requested;

  return (
    <>
      <PageHeader
        title={item.title}
        description="Check in when you start work and check out when you finish. Ask for leave here too."
        actions={
          <>
            {canImport && (
              <Button variant="outline" onClick={() => setImporting(true)}>
                <Upload /> Import attendance
              </Button>
            )}
            <Button onClick={() => setAsking(true)}>
              <CalendarPlus /> Ask for leave
            </Button>
          </>
        }
      />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v === "mine" ? null : v, page: null, q: null, view: null, month: null })} className="mb-4">
        <TabsList>
          <TabsTrigger value="mine">My attendance</TabsTrigger>
          {lead && <TabsTrigger value="team">Team</TabsTrigger>}
          {lead && <TabsTrigger value="live">Live</TabsTrigger>}
          {lead && <TabsTrigger value="shortfalls">Shortfalls</TabsTrigger>}
          <TabsTrigger value="leave">Leave</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === "mine" && <MyAttendance />}
      {tab === "team" && <TeamBoard />}
      {tab === "live" && <PresenceBoard />}
      {tab === "shortfalls" && <ShortfallBoard />}
      {tab === "leave" && <LeaveList lead={lead} />}
      {canImport && <AttendanceImportSheet open={importing} onOpenChange={setImporting} />}
      <LeaveFormSheet
        open={asking}
        onOpenChange={setAsking}
        onDone={() => setParams({ tab: "leave", view: null, month: null, page: null, q: null })}
      />
    </>
  );
}
