"use client";

import {
  DEFAULT_PAGE_SIZE,
  PERMISSION_ACTION_LABEL,
  PERMISSION_EFFECT_LABEL,
  PERMISSION_MODULE_KEYS,
  PERMISSION_TARGET_ROLES,
  ROLE_LABEL,
  defaultPermission,
  isGrantablePermission,
  permissionActionsOf,
  permissionModuleLabel,
  type PermissionAction,
  type PermissionEffect,
  type PermissionModule,
  type Role,
} from "@fa/shared";
import { History, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { LoadError } from "@/components/patterns/load-error";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Pager } from "@/components/patterns/pager";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { usePermissionChanges, usePermissionOverrides, usePermissionPeople, useSetPermission, type PermissionSubject, type TargetRole } from "./permissions-queries";

type Chosen = "role" | "person";
type PickedPerson = PickerOption & { role: Role };
type Choice = PermissionEffect | "DEFAULT";

const effectWord = (effect: PermissionEffect | null) => (effect ? PERMISSION_EFFECT_LABEL[effect] : "Default");

/**
 * Owner-only "Permissions" (T-864, F-131, D-600): per role or per person, which of view, create, edit, delete, approve
 * and export each module allows. Only actions a route enforces are listed. The API checks every request against these;
 * this only edits them. Data scope is separate: an allowed action never shows more rows than the person's scope.
 */
export function PermissionsSection() {
  const [mode, setMode] = useState<Chosen>("role");
  const [role, setRole] = useState<TargetRole>(PERMISSION_TARGET_ROLES[0]);
  const [person, setPerson] = useState<PickedPerson | null>(null);
  const search = useSettledSearch();
  const people = usePermissionPeople(search.q);

  const subject: PermissionSubject | null = mode === "role" ? { role } : person ? { userId: person.id } : null;
  const defaultsFor: Role | null = mode === "role" ? role : (person?.role ?? null);

  return (
    <section aria-labelledby="permissions-heading" className="grid gap-4">
      <div>
        <h2 id="permissions-heading" className="text-xl font-semibold tracking-tight">
          Permissions
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Choose what a role, or one person, may do in each module. A choice for a person beats the one for their role; leaving it on Default keeps what the role has today. The Owner always has every permission. Allowing an action never shows more records than the person&apos;s own scope; only you can change this, and each change
          is logged.
        </p>
      </div>
      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2">
        <Field id="permission-mode" label="Set permissions for">
          <Select
            value={mode}
            onValueChange={(next) => {
              setMode(next as Chosen);
            }}
          >
            <SelectTrigger id="permission-mode" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="role">A whole role</SelectItem>
              <SelectItem value="person">One person</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {mode === "role" ? (
          <Field id="permission-role" label="Role">
            <Select value={role} onValueChange={(next) => setRole(next as TargetRole)}>
              <SelectTrigger id="permission-role" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PERMISSION_TARGET_ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        ) : (
          <OptionPicker
            id="permission-person"
            label="Person"
            placeholder="Search name or email"
            selected={person}
            onSelect={(option) => {
              const found = people.data?.items.find((p) => p.id === option.id);
              if (found) setPerson({ ...option, role: found.role });
            }}
            typed={search.typed}
            onType={search.setTyped}
            loadError={people.error}
            isPending={people.isPending}
            options={people.data?.items.filter((p) => p.role !== "BOSS").map((p) => ({ id: p.id, title: p.name, detail: `${p.email} · ${ROLE_LABEL[p.role]}` }))}
            emptyHint="No one matches."
          />
        )}
      </div>
      {subject && defaultsFor ? <Matrix subject={subject} defaultsFor={defaultsFor} /> : <EmptyState icon={ShieldCheck} title="Choose a person" hint="Their permissions show here." compact />}
      <ChangesCard />
    </section>
  );
}

function Matrix({ subject, defaultsFor }: { subject: PermissionSubject; defaultsFor: Role }) {
  const { data, error, isPending, refetch } = usePermissionOverrides(subject);
  const set = useSetPermission();
  if (error) return <LoadError error={error} onRetry={() => void refetch()} />;
  if (isPending) return <Skeleton className="h-40 rounded-xl" aria-busy="true" />;

  const current = (module: PermissionModule, action: PermissionAction): Choice => data.items.find((o) => o.module === module && o.action === action)?.effect ?? "DEFAULT";
  const change = (module: PermissionModule, action: PermissionAction, effect: Choice) =>
    set.mutate({ ...subject, module, action, effect }, { onSuccess: () => toast.success(`${permissionModuleLabel(module)}: ${PERMISSION_ACTION_LABEL[action]} set to ${effect === "DEFAULT" ? "Default" : PERMISSION_EFFECT_LABEL[effect]}.`) });

  return (
    <div className="grid gap-3">
      {set.error && (
        <ErrorNote variant="plain" size="xs">
          {errorMessage(set.error)}
        </ErrorNote>
      )}
      {PERMISSION_MODULE_KEYS.map((module) => (
        <fieldset key={module} className="rounded-xl border bg-card p-4">
          <legend className="px-1 text-base font-semibold">{permissionModuleLabel(module)}</legend>
          <ul className="grid gap-3 sm:grid-cols-2">
            {permissionActionsOf(module).map((action) => {
              const id = `permission-${module}-${action}`;
              const holds = defaultPermission(defaultsFor, module, action);
              return (
                <li key={action}>
                  <Field id={id} label={PERMISSION_ACTION_LABEL[action]}>
                    <Select value={current(module, action)} onValueChange={(next) => change(module, action, next as Choice)} disabled={set.isPending}>
                      <SelectTrigger id={id} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="DEFAULT">Default ({holds ? "allowed" : "blocked"} for {ROLE_LABEL[defaultsFor]})</SelectItem>
                        <SelectItem value="GRANT" disabled={!isGrantablePermission(defaultsFor, module, action)}>
                          {PERMISSION_EFFECT_LABEL.GRANT}
                          {isGrantablePermission(defaultsFor, module, action) ? "" : " (not available for this role)"}
                        </SelectItem>
                        <SelectItem value="DENY">{PERMISSION_EFFECT_LABEL.DENY}</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                </li>
              );
            })}
          </ul>
        </fieldset>
      ))}
    </div>
  );
}

function ChangesCard() {
  const [page, setPage] = useState(1);
  const { data, error, isPending, refetch } = usePermissionChanges(page, DEFAULT_PAGE_SIZE);
  return (
    <div className="grid gap-3">
      <h3 className="text-base font-semibold">Change history</h3>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="h-20 rounded-xl" aria-busy="true" />
      ) : data.items.length === 0 ? (
        <EmptyState icon={History} title="No changes yet" hint="Each permission change is listed here, with the value before." compact />
      ) : (
        <div className="rounded-xl border bg-card">
          <ul className="divide-y">
            {data.items.map((c) => (
              <li key={c.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="min-w-0 font-medium">
                  {permissionModuleLabel(c.module)}, {PERMISSION_ACTION_LABEL[c.action]} for {c.userName ?? (c.role ? ROLE_LABEL[c.role] : "someone no longer listed")}: {effectWord(c.fromEffect)} to {effectWord(c.toEffect)}
                </p>
                <p className="tabular shrink-0 text-sm text-muted-foreground">
                  {c.changedByName} · {formatDateTimeWithYear(c.createdAt)}
                </p>
              </li>
            ))}
          </ul>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />
          </div>
        </div>
      )}
    </div>
  );
}
