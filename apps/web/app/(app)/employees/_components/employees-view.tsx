"use client";

import { DEFAULT_PAGE_SIZE, ROLE_LABEL, canAccess, canManage, canSeeSalary, findNavItem, isOwner } from "@fa/shared";
import { Lock, UserPlus } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCurrentUser } from "@/lib/session";
import { EmployeeDetailSheet } from "./employee-detail-sheet";
import { EmployeeDirectory } from "./employee-directory";
import { EmployeeFormSheet } from "./employee-form-sheet";
import { MoveRecruiterDialog } from "./move-recruiter-dialog";
import { editableIds } from "./org";
import { OrgTree } from "./org-tree";
import { SalaryDialog } from "./salary-dialog";
import { useOrgTree, type Employee } from "./queries";

const VIEWS = ["directory", "tree"] as const;
type View = (typeof VIEWS)[number];

/**
 * Employees: directory and org tree for everyone; add, edit and move for the Owner and Managers;
 * salary for the Owner and Accounts (T-406); a detail sheet with documents for those who may read them (T-408).
 * The role checks here only hide controls; the API decides (`userEditScope`, D-013).
 */
export function EmployeesView() {
  const me = useCurrentUser();
  const item = findNavItem("employees", me.role);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const view: View = VIEWS.find((v) => v === searchParams.get("view")) ?? "directory";
  const q = searchParams.get("q") ?? "";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  const orgTree = useOrgTree();
  const tree = useMemo(() => orgTree.data ?? [], [orgTree.data]);
  const editable = useMemo(() => editableIds(tree, me), [tree, me]);
  const mayManage = canManage(me.role);
  const salaryRole = canSeeSalary(me.role);

  const [sheet, setSheet] = useState<{ open: boolean; employee?: Employee }>({ open: false });
  const [moving, setMoving] = useState<Employee | null>(null);
  const [salaryFor, setSalaryFor] = useState<Employee | null>(null);
  const [viewing, setViewing] = useState<Employee | null>(null);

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
          mayManage && (
            <Button onClick={() => setSheet({ open: true })} disabled={orgTree.isPending}>
              <UserPlus /> Add employee
            </Button>
          )
        }
      />
      <Tabs className="min-w-0" value={view} onValueChange={(v) => setParams({ view: v === "directory" ? null : v })}>
        <TabsList>
          <TabsTrigger value="directory">Directory</TabsTrigger>
          <TabsTrigger value="tree">Org tree</TabsTrigger>
        </TabsList>
        <TabsContent value="directory" className="mt-2 min-w-0">
          <EmployeeDirectory
            q={q}
            page={page}
            pageSize={DEFAULT_PAGE_SIZE}
            onSearch={(value) => setParams({ q: value, page: null })}
            onPage={(value) => setParams({ page: value > 1 ? String(value) : null })}
            onView={setViewing}
            canEdit={(employee) => editable.has(employee.id)}
            onEdit={(employee) => setSheet({ open: true, employee })}
            onMove={setMoving}
            showSalary={salaryRole}
            // Only the Owner may set their own salary (D-014).
            canSetSalary={(employee) => salaryRole && (employee.id !== me.id || isOwner(me.role))}
            onSetSalary={setSalaryFor}
          />
        </TabsContent>
        <TabsContent value="tree" className="mt-2 min-w-0">
          <OrgTree tree={orgTree.data} isPending={orgTree.isPending} error={orgTree.error} />
        </TabsContent>
      </Tabs>
      {mayManage && (
        <>
          <EmployeeFormSheet
            open={sheet.open}
            onOpenChange={(open) => setSheet((s) => ({ ...s, open }))}
            employee={sheet.employee}
            tree={tree}
            me={me}
          />
          <MoveRecruiterDialog recruiter={moving} onOpenChange={(open) => !open && setMoving(null)} tree={tree} me={me} />
        </>
      )}
      <EmployeeDetailSheet
        employee={viewing}
        // The history is read by whoever may edit the person (`userEditScope`, D-941).
        canSeeHistory={viewing !== null && editable.has(viewing.id)}
        onOpenChange={(open) => !open && setViewing(null)}
      />
      {salaryRole && <SalaryDialog employee={salaryFor} onOpenChange={(open) => !open && setSalaryFor(null)} />}
    </>
  );
}
