"use client";

import { DEFAULT_PAGE_SIZE, INCENTIVE_ROLE_SCOPE_LABEL, INCENTIVE_RULE_KIND_LABEL, ROLE_LABEL } from "@fa/shared";
import { Archive, Pause, Pencil, Play, Scale } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { LoadError } from "@/components/patterns/load-error";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/api/errors";
import { formatMonth } from "@/lib/datetime";
import { useListParams, type SetParams } from "@/lib/list-params";
import { useClampPage } from "@/lib/pagination";
import { STICKY_ACTION } from "@/lib/sticky-action";
import { cn } from "@/lib/utils";
import { useCan } from "@/lib/permissions";
import { describeRule } from "./format";
import { useArchiveRule, useIncentiveRules, useUpdateRule, type IncentiveRule } from "./queries";
import { RuleSheet } from "./rule-sheet";

/**
 * "Rules" (T-783, D-119): the incentive rules the Owner and Managers define. The Owner's cover everyone they name; a
 * Manager's cover only their own chain. A Manager reads the Owner's rules but cannot change them (`editable`).
 * `adding` opens the sheet from the page header's button.
 */
export function RulesTab({ adding, onAddingChange, setParams }: { adding: boolean; onAddingChange: (open: boolean) => void; setParams: SetParams }) {
  const { page } = useListParams();
  const { data, isPending, error, isFetching } = useIncentiveRules({ page, pageSize: DEFAULT_PAGE_SIZE });
  useClampPage(data, (p) => setParams({ page: p > 1 ? String(p) : null }));
  const update = useUpdateRule();
  const canEdit = useCan("incentive_rules", "edit");
  const canArchive = useCan("incentive_rules", "delete");
  const [editing, setEditing] = useState<IncentiveRule | null>(null);
  const [archiving, setArchiving] = useState<IncentiveRule | null>(null);

  const onToggle = (rule: IncentiveRule) =>
    update.mutate(
      { id: rule.id, body: { active: !rule.active } },
      {
        onSuccess: () => toast.success(rule.active ? `Paused ${rule.name}. It raises nothing until you resume it.` : `Resumed ${rule.name}.`),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );

  if (error) return <LoadError error={error} />;
  if (isPending) {
    return (
      <div className="grid gap-2 rounded-xl border bg-card p-4">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    );
  }
  return (
    <>
      {data.items.length === 0 ? (
        <EmptyState icon={Scale} title="No incentive rules yet" hint="Add a rule to start raising incentives for joinings." />
      ) : (
        <div className="rounded-xl border bg-card">
          <Table aria-busy={isFetching}>
            <TableHeader>
              <TableRow>
                <TableHead className="text-overline uppercase">Rule</TableHead>
                <TableHead className="text-overline uppercase">Pays</TableHead>
                <TableHead className="text-overline uppercase">What it pays</TableHead>
                <TableHead className="text-overline uppercase">Applies to</TableHead>
                <TableHead className="text-overline uppercase">From</TableHead>
                <TableHead className="text-overline uppercase">Status</TableHead>
                <TableHead className={cn("w-0", STICKY_ACTION)}>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((rule) => (
                <TableRow key={rule.id} className="group">
                  <TableCell className="min-w-44 max-w-64">
                    <span className="block font-medium whitespace-normal">{rule.name}</span>
                    <span className="block text-xs text-muted-foreground">{INCENTIVE_RULE_KIND_LABEL[rule.kind]}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{INCENTIVE_ROLE_SCOPE_LABEL[rule.roleScope]}</TableCell>
                  <TableCell className="min-w-48 max-w-80 whitespace-normal">{describeRule(rule)}</TableCell>
                  <TableCell className="min-w-44 max-w-64 whitespace-normal">
                    <span className="block">{rule.client ? rule.client.name : "Every client"}</span>
                    <span className="block text-xs text-muted-foreground">
                      {rule.createdBy.role === "BOSS" ? "Everyone" : `${rule.createdBy.name}'s team`} · by {ROLE_LABEL[rule.createdBy.role]}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatMonth(rule.activeFrom.slice(0, 7))}</TableCell>
                  <TableCell>
                    <StatusBadge tone={rule.active ? "success" : "neutral"}>{rule.active ? "Active" : "Paused"}</StatusBadge>
                  </TableCell>
                  <TableCell className={cn("text-right", STICKY_ACTION)}>
                    {rule.editable ? (
                      <div className="flex justify-end gap-1">
                        {canEdit && (
                          <>
                            <Button variant="outline" size="sm" onClick={() => setEditing(rule)} aria-label={`Edit ${rule.name}`}>
                              <Pencil /> Edit
                            </Button>
                            <Button variant="ghost" size="sm" disabled={update.isPending} onClick={() => onToggle(rule)} aria-label={`${rule.active ? "Pause" : "Resume"} ${rule.name}`}>
                              {rule.active ? <Pause /> : <Play />} {rule.active ? "Pause" : "Resume"}
                            </Button>
                          </>
                        )}
                        {canArchive && (
                          <Button variant="ghost" size="sm" onClick={() => setArchiving(rule)} aria-label={`Archive ${rule.name}`}>
                            <Archive /> Archive
                          </Button>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">Set by the Owner</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="border-t px-4 py-3">
            <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => setParams({ page: p > 1 ? String(p) : null })} />
          </div>
        </div>
      )}
      <RuleSheet rule={editing} open={adding || editing !== null} onOpenChange={(open) => !open && (setEditing(null), onAddingChange(false))} />
      <ArchiveRuleDialog rule={archiving} onOpenChange={(open) => !open && setArchiving(null)} />
    </>
  );
}

function ArchiveRuleDialog({ rule, onOpenChange }: { rule: IncentiveRule | null; onOpenChange: (open: boolean) => void }) {
  const archive = useArchiveRule();
  return (
    <Dialog open={rule !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Archive {rule?.name}?</DialogTitle>
          <DialogDescription>It raises no more incentives. The incentives it already raised stay as they are.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Keep rule
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={archive.isPending}
            onClick={() =>
              rule &&
              archive.mutate(rule.id, {
                onSuccess: () => {
                  toast.success(`Archived ${rule.name}.`);
                  onOpenChange(false);
                },
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            {archive.isPending ? "Archiving…" : "Archive rule"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
