"use client";

import { EMPLOYEE_TYPE_LABEL, PAYMENT_FREQUENCY_LABEL } from "@fa/shared";
import { ArrowRightLeft, ChevronLeft, ChevronRight, IndianRupee, MoreVertical, Pencil, Search, Users } from "lucide-react";
import { EmptyState } from "@/components/patterns/empty-state";
import { AttendanceStatusBadge } from "@/components/patterns/status-badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { formatBusinessDate } from "@/lib/datetime";
import { formatPaise } from "@/lib/money";
import { RoleBadge } from "./role-badge";
import { useEmployees, type Employee } from "./queries";

/** Shift as "10:00–18:00" (India time, D-028), or a dash when none is set. */
function formatShift(employee: Employee) {
  return employee.shiftStart && employee.shiftEnd ? `${employee.shiftStart}–${employee.shiftEnd}` : "—";
}

/** Server-paginated directory: search box, table and pager. Page and search live in the URL. */
export function EmployeeDirectory({
  q,
  page,
  pageSize,
  onSearch,
  onPage,
  canEdit,
  onEdit,
  onMove,
  showSalary,
  canSetSalary,
  onSetSalary,
}: {
  q: string;
  page: number;
  pageSize: number;
  onSearch: (q: string) => void;
  onPage: (page: number) => void;
  canEdit: (employee: Employee) => boolean;
  onEdit: (employee: Employee) => void;
  onMove: (employee: Employee) => void;
  /** Owner and Accounts: the API sends `salaryPaise` only to them (D-014). */
  showSalary: boolean;
  canSetSalary: (employee: Employee) => boolean;
  onSetSalary: (employee: Employee) => void;
}) {
  const { data, isPending, error, isFetching } = useEmployees({ q: q || undefined, page, pageSize });

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSearch(String(new FormData(event.currentTarget).get("q") ?? "").trim());
  };

  const first = data && data.total > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const last = data ? Math.min(data.page * data.pageSize, data.total) : 0;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <form role="search" onSubmit={onSubmit} className="relative max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input key={q} name="q" defaultValue={q} placeholder="Search name, email, designation" aria-label="Search employees" className="pl-8" />
      </form>

      {error ? (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {errorMessage(error)}
        </p>
      ) : isPending ? (
        <div className="grid gap-2 rounded-xl border bg-card p-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Users}
          title={q ? "No one matches your search" : "No employees yet"}
          hint={q ? "Try a different name or email." : "Add the first employee to build your team."}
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
                {showSalary && <TableHead className="text-right text-overline uppercase">Salary</TableHead>}
                <TableHead className="w-10">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((employee) => {
                const editable = canEdit(employee);
                const salaryEditable = canSetSalary(employee);
                return (
                  <TableRow key={employee.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <Avatar className="size-8">
                          <AvatarFallback className="bg-primary-soft text-primary">{employee.name.charAt(0).toUpperCase()}</AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <p className="font-medium">{employee.name}</p>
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
                            {editable && employee.role === "RECRUITER" && (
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
          <div className="flex items-center justify-between gap-2 border-t px-4 py-3">
            <p className="tabular text-xs text-muted-foreground">
              Showing {first}–{last} of {data.total}
            </p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>
                <ChevronLeft /> Previous
              </Button>
              <Button variant="outline" size="sm" disabled={last >= data.total} onClick={() => onPage(data.page + 1)}>
                Next <ChevronRight />
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
