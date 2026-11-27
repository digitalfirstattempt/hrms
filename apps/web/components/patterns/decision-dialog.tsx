"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

export type DecisionAction = "approve" | "reject" | "request-changes";

/** What the dialog sends on confirm: the reason (reject and request changes only) and the remarks, both trimmed. */
export type DecisionInput = { reason: string; remarks: string };

/** Longest reason or remark the dialog takes, the API's usual note limit. */
const MAX_TEXT = 500;

const COPY: Record<DecisionAction, { title: (name: string) => string; button: string; pending: string; reasonError: string }> = {
  approve: { title: (name) => `Approve ${name}?`, button: "Approve", pending: "Approving…", reasonError: "" },
  reject: { title: (name) => `Reject ${name}?`, button: "Reject", pending: "Rejecting…", reasonError: "Give a reason for rejecting." },
  "request-changes": {
    title: (name) => `Request changes to ${name}?`,
    button: "Request changes",
    pending: "Sending…",
    reasonError: "Say what needs to change.",
  },
};

/** A reject or request-changes decision needs a reason; approve never asks for one. */
export function needsReason(action: DecisionAction) {
  return action !== "approve";
}

/**
 * Whether the confirm button may be pressed (PT-10): not while the request runs, not while a caller's required
 * field is empty (`ready` false), and not while a blocking rule is shown unless the caller lets the user go on anyway.
 */
export function canConfirmDecision({
  pending,
  ready,
  blocker,
  allowWhenBlocked,
}: {
  pending: boolean;
  ready: boolean;
  blocker: string | null | undefined;
  allowWhenBlocked: boolean;
}) {
  if (pending || !ready) return false;
  return !blocker || allowWhenBlocked;
}

/**
 * The approve / reject / request-changes dialog (PT-10, T-2387, D-22387). Title "Approve <name>?", an optional amber
 * `blocker` naming the rule that stops the decision (the confirm button stays disabled unless `allowWhenBlocked`),
 * one line on what the decision does, the caller's required fields as `children` (a picker; pass `ready={false}` while
 * one is empty), optional internal remarks, and a required reason for reject and request changes. Green Approve,
 * destructive Reject. Pass the mutation's `pending` and `error`: a validation error shows next to `reason` or
 * `remarks`, the rest above the buttons. The caller closes the dialog on success.
 */
export function DecisionDialog({
  open,
  onOpenChange,
  ...props
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
} & DecisionFormProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <DecisionForm {...props} onCancel={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

type DecisionFormProps = {
  action: DecisionAction;
  /** The record decided on, as the title names it ("Career Hollic"). */
  name: string;
  /** One line on what the decision does. */
  description: string;
  /** The rule that blocks the decision right now, shown as an amber banner; `null` or absent when nothing blocks. */
  blocker?: string | null;
  /** Lets the user confirm while `blocker` shows (the API decides). */
  allowWhenBlocked?: boolean;
  /** Show the optional "Remarks (internal, optional)" box. */
  remarks?: boolean;
  /** `false` while a required field in `children` is empty. */
  ready?: boolean;
  pending: boolean;
  error: unknown;
  onSubmit: (input: DecisionInput) => void;
  children?: React.ReactNode;
};

function DecisionForm({
  action,
  name,
  description,
  blocker,
  allowWhenBlocked = false,
  remarks = false,
  ready = true,
  pending,
  error,
  onSubmit,
  onCancel,
  children,
}: DecisionFormProps & { onCancel: () => void }) {
  const [reasonError, setReasonError] = useState<string | null>(null);
  const copy = COPY[action];
  const askReason = needsReason(action);
  const enabled = canConfirmDecision({ pending, ready, blocker, allowWhenBlocked });

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const reason = askReason ? String(data.get("reason") ?? "").trim() : "";
    const remark = remarks ? String(data.get("remarks") ?? "").trim() : "";
    if (askReason && !reason) {
      setReasonError(copy.reasonError);
      return;
    }
    setReasonError(null);
    onSubmit({ reason, remarks: remark });
  };

  return (
    <Form error={error} onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{copy.title(name)}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      {blocker && <ErrorNote tone="warning">{blocker}</ErrorNote>}
      {children}
      {askReason && (
        <Field id="decision-reason" name="reason" label="Reason" required error={reasonError}>
          <Textarea id="decision-reason" name="reason" maxLength={MAX_TEXT} rows={3} required aria-required />
        </Field>
      )}
      {remarks && (
        <Field id="decision-remarks" name="remarks" label="Remarks (internal, optional)">
          <Textarea id="decision-remarks" name="remarks" maxLength={MAX_TEXT} rows={2} />
        </Field>
      )}
      <FormErrorNote />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant={action === "reject" ? "destructive" : "default"}
          className={action === "approve" ? "bg-success text-background hover:bg-success/85" : undefined}
          disabled={!enabled}
        >
          {action === "approve" && !pending && <Check />}
          {pending ? copy.pending : copy.button}
        </Button>
      </DialogFooter>
    </Form>
  );
}
