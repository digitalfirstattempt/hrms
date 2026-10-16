"use client";

import { EMPLOYEE_TYPE_LABEL, canReadEmployeeDocuments } from "@fa/shared";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatBusinessDate } from "@/lib/datetime";
import { useCurrentUser } from "@/lib/session";
import { EmployeeDocuments } from "./employee-documents";
import { EmployeeHistory } from "./employee-history";
import { RoleBadge } from "./role-badge";
import type { Employee } from "./queries";

/**
 * One employee in a right-hand sheet: the profile fields the directory already shows, their
 * documents for the roles that may read them (T-408, D-056), and their role, line and archive
 * history for the people who may edit them (`canSeeHistory`, T-450, D-060). The checks only hide
 * the sections; the API answers 403 or 404 to anyone else.
 */
export function EmployeeDetailSheet({
  employee,
  canSeeHistory,
  onOpenChange,
}: {
  employee: Employee | null;
  canSeeHistory: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const me = useCurrentUser();
  const fields: [string, React.ReactNode][] = employee
    ? [
        ["Email", employee.email],
        ["Reports to", employee.reportsTo?.name],
        ["Designation", employee.designation],
        ["Department", employee.department],
        ["Type", EMPLOYEE_TYPE_LABEL[employee.employeeType]],
        ["Joined", employee.joiningDate ? formatBusinessDate(employee.joiningDate) : null],
      ]
    : [];
  return (
    <Sheet open={employee !== null} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader className="pr-12">
          <SheetTitle>{employee?.name ?? "Employee"}</SheetTitle>
          <SheetDescription className="flex items-center gap-2">{employee ? <RoleBadge role={employee.role} /> : "Employee details."}</SheetDescription>
        </SheetHeader>
        {employee && (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6 px-4 pb-6">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              {fields.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="break-words">{value ?? <span className="text-muted-foreground">—</span>}</dd>
                </div>
              ))}
            </dl>
            {canReadEmployeeDocuments(me, employee.id) && <EmployeeDocuments key={employee.id} employeeId={employee.id} employeeName={employee.name} />}
            {canSeeHistory && <EmployeeHistory key={`history-${employee.id}`} employeeId={employee.id} />}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
