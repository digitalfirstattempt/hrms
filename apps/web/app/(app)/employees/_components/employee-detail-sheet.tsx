"use client";

import { EMPLOYEE_TYPE_LABEL, LOGIN_WINDOW_ROLES, canManageAssets, canReadDeployments, canSeeSettlement, canWriteDeployments, canReadEmployeeDocuments, canReadEmployeeIdentity, isOwner } from "@fa/shared";
import { DetailList, type DetailItem } from "@/components/patterns/detail-list";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { formatBusinessDate } from "@/lib/datetime";
import { useCan } from "@/lib/permissions";
import { useCurrentUser } from "@/lib/session";
import { EmployeeArchive } from "./employee-archive";
import { EmployeeAssets } from "./employee-assets";
import { EmployeeDeployments } from "./employee-deployments";
import { EmployeeDocuments } from "./employee-documents";
import { EmployeeIdentity } from "./employee-identity";
import { EmployeeHistory } from "./employee-history";
import { EmployeeLoginWindows } from "./employee-login-windows";
import { EmployeeMfaReset } from "./employee-mfa-reset";
import { EmployeeRecordAccess } from "./employee-record-access";
import { RoleBadge } from "./role-badge";
import type { Employee } from "./queries";

/**
 * One employee in a centered dialog: the profile fields the directory already shows, their
 * identity and bank details (T-407, D-096) and documents (T-408, D-056) for the roles that may read them, and their role, line and archive
 * history for the people who may edit them (`canSeeHistory`, T-450, D-060). Where the caller may
 * read the person's company assets (T-774, D-105: their own, or the Owner and a Manager for the people
 * they may edit) the dialog has an Assets tab, and the Owner, Managers and Accounts get a Deployment tab (T-897, D-270); assign and take back follow `canSeeHistory` too, and
 * an archived person only gets Take back. The checks only hide the sections; the API answers 403 or
 * 404 to anyone else.
 */
export function EmployeeDetailSheet({
  employee,
  canSeeHistory,
  onChanged,
  onOpenChange,
}: {
  employee: Employee | null;
  canSeeHistory: boolean;
  /** Called with the person as saved from inside the sheet, so the caller shows that one (PE-13). */
  onChanged: (employee: Employee) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const me = useCurrentUser();
  const canArchive = useCan("employees", "delete");
  const fields: DetailItem[] = employee
    ? [
        { label: "Email", value: employee.email },
        { label: "Reports to", value: employee.reportsTo?.name },
        { label: "Designation", value: employee.designation },
        { label: "Department", value: employee.department },
        { label: "Branch", value: employee.branch },
        { label: "Type", value: EMPLOYEE_TYPE_LABEL[employee.employeeType] },
        { label: "Joined", value: employee.joiningDate ? formatBusinessDate(employee.joiningDate) : null },
      ]
    : [];
  const mayManageAssets = canManageAssets(me.role) && canSeeHistory;
  const assetsShown = employee !== null && (employee.id === me.id || mayManageAssets);
  const deploymentsShown = employee !== null && canReadDeployments(me.role);
  // Sign-in windows (T-1696): the Owner, or a Manager for the people they may edit; never their own.
  const windowsShown = employee !== null && employee.id !== me.id && canSeeHistory && LOGIN_WINDOW_ROLES.some((r) => r === me.role);
  const profile = employee && (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <div className="rounded-lg border p-4">
        <DetailList items={fields} />
      </div>
      {canReadEmployeeIdentity(me, employee.id) && <EmployeeIdentity key={`identity-${employee.id}`} employeeId={employee.id} employeeName={employee.name} />}
      {canReadEmployeeDocuments(me, employee.id) && <EmployeeDocuments key={employee.id} employeeId={employee.id} employeeName={employee.name} />}
      {isOwner(me.role) && employee.archivedAt === null && <EmployeeRecordAccess key={`access-${employee.id}-${employee.recordScope ?? ""}-${employee.branch ?? ""}`} employee={employee} onSaved={onChanged} />}
      {isOwner(me.role) && employee.id !== me.id && employee.archivedAt === null && (
        <EmployeeMfaReset key={`mfa-${employee.id}`} employeeId={employee.id} employeeName={employee.name} />
      )}
      {windowsShown && <EmployeeLoginWindows key={`windows-${employee.id}`} employeeId={employee.id} employeeName={employee.name} mayApprove={employee.archivedAt === null} />}
      {/* `canSeeHistory` is who may edit the person (T-2507). */}
      {canArchive && canSeeHistory && employee.id !== me.id && employee.archivedAt === null && (
        <EmployeeArchive key={`archive-${employee.id}`} employeeId={employee.id} employeeName={employee.name} onArchived={() => onOpenChange(false)} />
      )}
      {canSeeHistory && <EmployeeHistory key={`history-${employee.id}`} employeeId={employee.id} />}
    </div>
  );
  return (
    <Sheet open={employee !== null} onOpenChange={onOpenChange}>
      {/* With tabs, a fixed height: the panel keeps its size when a shorter tab opens, so the tab row does not move. */}
      <SheetContent size="lg" className={cn((assetsShown || deploymentsShown) && "h-[min(56rem,calc(100dvh-2rem))]")}>
        <SheetHeader>
          <SheetTitle>{employee?.name ?? "Employee"}</SheetTitle>
          <SheetDescription className="flex items-center gap-2">{employee ? <RoleBadge role={employee.role} /> : "Employee details."}</SheetDescription>
        </SheetHeader>
        {employee && (
          <SheetBody>
            {assetsShown || deploymentsShown ? (
              <Tabs key={employee.id} defaultValue="profile">
                <TabsList>
                  <TabsTrigger value="profile">Profile</TabsTrigger>
                  {assetsShown && <TabsTrigger value="assets">Assets</TabsTrigger>}
                  {deploymentsShown && <TabsTrigger value="deployments">Deployment</TabsTrigger>}
                </TabsList>
                <TabsContent value="profile" className="pt-2">
                  {profile}
                </TabsContent>
                {assetsShown && (
                  <TabsContent value="assets" className="pt-2">
                    <EmployeeAssets employeeId={employee.id} employeeName={employee.name} mayManage={mayManageAssets} mayAssign={mayManageAssets && employee.archivedAt === null} />
                  </TabsContent>
                )}
                {deploymentsShown && (
                  <TabsContent value="deployments" className="pt-2">
                    <EmployeeDeployments key={employee.id} employeeId={employee.id} employeeName={employee.name} mayWrite={canWriteDeployments(me.role) && employee.archivedAt === null} maySeeSettlement={canSeeSettlement(me.role)} />
                  </TabsContent>
                )}
              </Tabs>
            ) : (
              profile
            )}
          </SheetBody>
        )}
      </SheetContent>
    </Sheet>
  );
}
