"use client";

import { useState } from "react";
import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { Plus, Users } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { SearchBox } from "@/components/patterns/search-box";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { pageParam, useListParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { useCreateSeat, useResetSeatPassword, useSeats, useSetSeatCap, useSetSeatDisabled, type VendorSeat } from "./queries";

/**
 * "Recruiter seats" (T-886, F-153, D-369): the main login makes restricted logins for its own recruiters. A seat sees only the
 * candidates it added and the jobs shared with the agency; it cannot see payouts, tickets or other seats. Main login only.
 */
export function MySeats() {
  const { searchParams, setParams } = useListParams();
  const page = pageParam(searchParams.get("spage"));
  const q = searchParams.get("sq") ?? "";
  const { data, isPending, error, isFetching } = useSeats({ q: q || undefined, page, pageSize: DEFAULT_PAGE_SIZE });
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<VendorSeat | null>(null);
  const [capping, setCapping] = useState<VendorSeat | null>(null);
  const setDisabled = useSetSeatDisabled();
  useClampPage(data, (p) => setParams({ spage: p > 1 ? String(p) : null }));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Recruiter seats</CardTitle>
        <CardDescription>Give your recruiters their own sign-in. A seat sees only the candidates that recruiter submitted. You share the password yourself.</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" onClick={() => setAdding(true)}>
            <Plus /> Add recruiter
          </Button>
          <SearchBox value={q} onSearch={(value) => setParams({ sq: value || null, spage: null })} placeholder="Search recruiters" label="Search recruiters" />
        </div>
        {error ? (
          <LoadError error={error} compact />
        ) : isPending ? (
          <Skeleton className="h-20" />
        ) : data.items.length === 0 ? (
          <EmptyState compact icon={Users} title={q ? "No recruiter matches this search" : "No recruiter seats yet"} hint={q ? "Try another name or email." : "Add a recruiter to give them a sign-in."} />
        ) : (
          <div className="grid gap-3" aria-busy={isFetching}>
            <ul className="grid gap-2">
              {data.items.map((seat) => (
                <li key={seat.id}>
                  <article className="grid gap-1 rounded-xl border bg-card px-4 py-3 text-sm" aria-label={`Seat ${seat.name}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{seat.name}</span>
                      <Badge variant={seat.disabled ? "secondary" : "outline"}>{seat.disabled ? "Off" : "Active"}</Badge>
                    </div>
                    <p className="text-xs break-all text-muted-foreground">
                      {seat.email} · {seat.submissionsCount} {seat.submissionsCount === 1 ? "candidate" : "candidates"} · {seat.openSubmissions} open{seat.maxOpenSubmissions !== null ? ` of ${seat.maxOpenSubmissions}` : " (no limit)"} · added {formatDateTimeWithYear(seat.createdAt)}
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button type="button" variant="outline" size="sm" onClick={() => setResetting(seat)} aria-label={`Reset password for ${seat.name}`}>
                        Reset password
                      </Button>
                      <Button type="button" variant="outline" size="sm" onClick={() => setCapping(seat)} aria-label={`Set submission limit for ${seat.name}`}>
                        Submission limit
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={setDisabled.isPending}
                        onClick={() =>
                          setDisabled.mutate(
                            { id: seat.id, disabled: !seat.disabled },
                            { onSuccess: () => toast.success(seat.disabled ? "Seat switched on." : "Seat switched off.") },
                          )
                        }
                        aria-label={`${seat.disabled ? "Switch on" : "Switch off"} ${seat.name}`}
                      >
                        {seat.disabled ? "Switch on" : "Switch off"}
                      </Button>
                    </div>
                  </article>
                </li>
              ))}
            </ul>
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ spage: p > 1 ? String(p) : null })} />
          </div>
        )}
      </CardContent>
      <Sheet open={adding} onOpenChange={setAdding}>
        <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md">
          <SheetHeader>
            <SheetTitle>Add recruiter</SheetTitle>
            <SheetDescription>They sign in at the same page with this email and password.</SheetDescription>
          </SheetHeader>
          {adding && <AddSeatForm onDone={() => setAdding(false)} />}
        </SheetContent>
      </Sheet>
      <Dialog open={resetting !== null} onOpenChange={(next) => !next && setResetting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset password</DialogTitle>
            <DialogDescription>{resetting?.name} is signed out everywhere and uses the new password next time.</DialogDescription>
          </DialogHeader>
          {resetting && <ResetForm seat={resetting} onDone={() => setResetting(null)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={capping !== null} onOpenChange={(next) => !next && setCapping(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Submission limit</DialogTitle>
            <DialogDescription>The most open submissions {capping?.name} may hold at once. Leave it empty for no limit. Saving signs {capping?.name} out of every open session.</DialogDescription>
          </DialogHeader>
          {capping && <CapForm seat={capping} onDone={() => setCapping(null)} />}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function CapForm({ seat, onDone }: { seat: VendorSeat; onDone: () => void }) {
  const setCap = useSetSeatCap();
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const raw = String(new FormData(event.currentTarget).get("cap") ?? "").trim();
    setCap.mutate(
      { id: seat.id, maxOpenSubmissions: raw === "" ? null : Number(raw) },
      {
        onSuccess: () => {
          toast.success(raw === "" ? "Limit removed." : "Limit saved.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={setCap.error} onSubmit={onSubmit} aria-label="Submission limit" className="grid gap-4">
      <Field id="seat-cap" name="maxOpenSubmissions" label="Open submissions" hint={`Open now: ${seat.openSubmissions}. A whole number from 1 to 100000.`}>
        <Input id="seat-cap" name="cap" type="number" inputMode="numeric" min={1} max={100000} step={1} defaultValue={seat.maxOpenSubmissions ?? ""} />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={setCap.isPending}>
          {setCap.isPending ? "Saving…" : "Save limit"}
        </Button>
      </div>
    </Form>
  );
}

function AddSeatForm({ onDone }: { onDone: () => void }) {
  const create = useCreateSeat();
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const cap = String(data.get("cap") ?? "").trim();
    create.mutate(
      {
        name: String(data.get("name") ?? ""),
        email: String(data.get("email") ?? ""),
        password: String(data.get("password") ?? ""),
        ...(cap !== "" && { maxOpenSubmissions: Number(cap) }),
      },
      {
        onSuccess: () => {
          toast.success("Recruiter added.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={create.error} onSubmit={onSubmit} aria-label="Add recruiter" className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4 pb-6">
      <Field id="seat-name" name="name" label="Name" required>
        <Input id="seat-name" name="name" required maxLength={120} autoComplete="off" placeholder="Deepa" />
      </Field>
      <Field id="seat-email" name="email" label="Email" required>
        <Input id="seat-email" name="email" type="email" required maxLength={254} autoComplete="off" placeholder="deepa@agency.example" />
      </Field>
      <Field id="seat-password" name="password" label="Password" required hint="At least 8 characters. Share it with the recruiter yourself.">
        <Input id="seat-password" name="password" type="password" required minLength={8} maxLength={256} autoComplete="new-password" />
      </Field>
      <Field id="seat-add-cap" name="maxOpenSubmissions" label="Open submission limit" hint="Optional. Leave empty for no limit.">
        <Input id="seat-add-cap" name="cap" type="number" inputMode="numeric" min={1} max={100000} step={1} />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Adding…" : "Add recruiter"}
        </Button>
      </div>
    </Form>
  );
}

function ResetForm({ seat, onDone }: { seat: VendorSeat; onDone: () => void }) {
  const reset = useResetSeatPassword();
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    reset.mutate(
      { id: seat.id, password: String(data.get("password") ?? "") },
      {
        onSuccess: () => {
          toast.success("Password changed.");
          onDone();
        },
      },
    );
  };
  return (
    <Form error={reset.error} onSubmit={onSubmit} aria-label="Reset password" className="grid gap-4">
      <Field id="seat-new-password" name="password" label="New password" required hint="At least 8 characters.">
        <Input id="seat-new-password" name="password" type="password" required minLength={8} maxLength={256} autoComplete="new-password" />
      </Field>
      <FormErrorNote />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={reset.isPending}>
          {reset.isPending ? "Saving…" : "Change password"}
        </Button>
      </div>
    </Form>
  );
}
