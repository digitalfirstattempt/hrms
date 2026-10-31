"use client";

import { EMPLOYEE_TYPE_LABEL, PAYMENT_FREQUENCY_LABEL, isAttendanceLead, isRecruiter } from "@fa/shared";
import { Archive, ArrowRightLeft, IndianRupee, MoreVertical, Pencil, Users } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { AttendanceStatusBadge, PresenceBadge } from "@/components/patterns/status-badge";
import { SearchBox } from "@/components/patterns/search-box";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { useClampPage } from "@/lib/pagination";
import { useCurrentUser } from "@/lib/session";
import { RoleBadge } from "./role-badge";
import { useEmployees, type Employee } from "./queries";

/** Shift as "10:00–18:00" (India time, D-028), or a dash when none is set. */
function formatShift(employee: Employee) {
  return employee.shiftStart && employee.shiftEnd ? `${employee.shiftStart}–${employee.shiftEnd}` : "—";
}

/**
 * Server-paginated directory: search box, table and pager. Page, search and the archived view live in the URL.
 * `archived` lists the archived people the caller may edit, read-only: click a name to open their History (T-451).
 */
export function EmployeeDirectory({
  q,
  archived,
  page,
  pageSize,
  onSearch,
  onArchived,
  onPage,
  onView,
  canEdit,
  onEdit,
  onMove,
  showSalary,
  canSetSalary,
  onSetSalary,
}: {
  q: string;
  archived: boolean;
  page: number;
  pageSize: number;
  onSearch: (q: string) => void;
  /** Shown for people who may edit others; `undefined` hides the switch. */
  onArchived?: (archived: boolean) => void;
  onPage: (page: number) => void;
  /** Opens the employee's detail sheet (profile and, where the role may, documents). */
  onView: (employee: Employee) => void;
  canEdit: (employee: Employee) => boolean;
  onEdit: (employee: Employee) => void;
  onMove: (employee: Employee) => void;
  /** Owner and Accounts: the API sends `salaryPaise` only to them (D-014). */
  showSalary: boolean;
  canSetSalary: (employee: Employee) => boolean;
  onSetSalary: (employee: Employee) => void;
}) {
  const { data, isPending, error, isFetching } = useEmployees({ q: q || undefined, archived: archived || undefined, page, pageSize });
  useClampPage(data, onPage);
  // Presence is for leads (T-798): the API sends it to nobody else, so the column would be all dashes.
  const showPresence = isAttendanceLead(useCurrentUser().role);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={q} onSearch={(value) => onSearch(value)} placeholder="Search name, email, designation" label="Search employees" className="w-full" />
        {onArchived && (
          <Button type="button" variant={archived ? "secondary" : "outline"} aria-pressed={archived} onClick={() => onArchived(!archived)}>
            <Archive /> {archived ? "Show active people" : "Show archived"}
          </Button>
        )}
      </div>

      {error ? (
        <LoadError error={error} />
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Users}
          title={q ? "No one matches your search" : archived ? "No archived people" : "No employees yet"}
          hint={q ? "Try a different name or email." : archived ? "People you archive, and who report to you, show up here." : "Add the first employee to build your team."}
        />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Employee</TableHead>
                <TableHead className="text-overline uppercase">Role</TableHead>
                <TableHead className="text-overline uppercase">Reports to</TableHead>
                <TableHead className="text-overline uppercase">Designation</TableHead>
                <TableHead className="text-overline uppercase">Type</TableHead>
                <TableHead className="text-overline uppercase">Joined</TableHead>
                <TableHead className="text-overline uppercase">Shift</TableHead>
                <TableHead className="text-overline uppercase">Today</TableHead>
                {showPresence && <TableHead className="text-overline uppercase">Now</TableHead>}
                {showSalary && <TableHead className="text-right text-overline uppercase">Salary</TableHead>}
                <TableHead className="w-10">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((employee) => {
                const editable = !archived && canEdit(employee);
                const salaryEditable = !archived && canSetSalary(employee);
                return (
                  <TableRow key={employee.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <Avatar className="size-8">
                          <AvatarFallback className="bg-primary-soft text-primary">{employee.name.charAt(0).toUpperCase()}</AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <button type="button" className="text-left font-medium hover:underline focus-visible:underline" onClick={() => onView(employee)}>
                            {employee.name}
                          </button>
                          <p className="text-xs text-muted-foreground">{employee.email}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <RoleBadge role={employee.role} />
                    </TableCell>
                    <TableCell>{employee.reportsTo?.name ?? "—"}</TableCell>
                    <TableCell>
                      <p>{employee.designation ?? "—"}</p>
                      {employee.department && <p className="text-xs text-muted-foreground">{employee.department}</p>}
                    </TableCell>
                    <TableCell>{EMPLOYEE_TYPE_LABEL[employee.employeeType]}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatBusinessDate(employee.joiningDate)}</TableCell>
                    <TableCell className="tabular whitespace-nowrap">{formatShift(employee)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {employee.attendanceStatus ? <AttendanceStatusBadge status={employee.attendanceStatus} /> : "—"}
                    </TableCell>
                    {showPresence && (
                      <TableCell className="whitespace-nowrap">{employee.presence ? <PresenceBadge status={employee.presence} /> : "—"}</TableCell>
                    )}
                    {showSalary && (
                      <TableCell className="text-right whitespace-nowrap">
                        {employee.salaryPaise == null ? (
                          "—"
                        ) : (
                          <>
                            {formatPaise(employee.salaryPaise)}
                            <span className="text-xs text-muted-foreground"> / {PAYMENT_FREQUENCY_LABEL[employee.paymentFrequency].toLowerCase()}</span>
                          </>
                        )}
                      </TableCell>
                    )}
                    <TableCell>
                      {(editable || salaryEditable) && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${employee.name}`}>
                              <MoreVertical />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-auto min-w-52">
                            {editable && (
                              <DropdownMenuItem onSelect={() => onEdit(employee)}>
                                <Pencil /> Edit
                              </DropdownMenuItem>
                            )}
                            {salaryEditable && (
                              <DropdownMenuItem onSelect={() => onSetSalary(employee)}>
                                <IndianRupee /> Set salary
                              </DropdownMenuItem>
                            )}
                            {editable && isRecruiter(employee.role) && (
                              <DropdownMenuItem onSelect={() => onMove(employee)}>
                                <ArrowRightLeft /> Move to another team lead
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={onPage} />
          </div>
        </div>
      )}
    </div>
  );
}
