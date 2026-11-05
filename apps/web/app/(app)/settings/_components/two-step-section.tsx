"use client";

import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AuthenticatorSetup } from "@/components/patterns/authenticator-setup";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { RecoveryCodes } from "@/components/patterns/recovery-codes";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useMfaDisable, useMfaEnable, useMfaRenewCodes, useMfaSetup, useMfaStatus, type MfaSetup } from "@/lib/mfa";

/** What the card is doing besides showing its state. */
type Mode = { kind: "idle" } | { kind: "setup"; setup: MfaSetup } | { kind: "codes"; codes: string[] } | { kind: "renew" } | { kind: "disable" };

/**
 * "Two-step verification" (T-866, F-133, D-315 to D-317): turn the authenticator app on and off, make new recovery codes.
 * The roles that must have it (the API's `required`) cannot turn it off; the API refuses a disable anyway. Secrets and codes
 * are never kept: the setup key and recovery codes live in this component's state until the person moves on.
 */
export function TwoStepSection() {
  const { data, error, isPending, refetch } = useMfaStatus();
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  const setup = useMfaSetup();
  const enable = useMfaEnable();
  const renew = useMfaRenewCodes();
  const disable = useMfaDisable();
  const idle = () => setMode({ kind: "idle" });

  return (
    <section aria-labelledby="two-step-heading" className="grid gap-4">
      <div>
        <h2 id="two-step-heading" className="text-xl font-semibold tracking-tight">
          Two-step verification
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Sign in with a code from an authenticator app as well as your password. Recovery codes are the way back in if you lose your phone.
        </p>
      </div>
      <div className="grid max-w-md gap-4 rounded-xl border bg-card p-4">
        {error ? (
          <LoadError error={error} onRetry={() => refetch()} />
        ) : isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : mode.kind === "setup" ? (
          <AuthenticatorSetup
            secret={mode.setup.secret}
            otpauthUrl={mode.setup.otpauthUrl}
            error={enable.error}
            pending={enable.isPending}
            submitLabel="Turn on"
            onSubmit={(code) => enable.mutate(code, { onSuccess: ({ recoveryCodes }) => setMode({ kind: "codes", codes: recoveryCodes }) })}
          />
        ) : mode.kind === "codes" ? (
          <RecoveryCodes codes={mode.codes} doneLabel="Done" onDone={idle} />
        ) : mode.kind === "renew" ? (
          <CodeForm
            error={renew.error}
            pending={renew.isPending}
            submitLabel="Make new codes"
            onCancel={idle}
            onSubmit={({ code }) => renew.mutate(code, { onSuccess: ({ recoveryCodes }) => setMode({ kind: "codes", codes: recoveryCodes }) })}
          />
        ) : mode.kind === "disable" ? (
          <CodeForm
            withPassword
            error={disable.error}
            pending={disable.isPending}
            submitLabel="Turn off"
            onCancel={idle}
            onSubmit={({ code, password }) =>
              disable.mutate(
                { code, password: password ?? "" },
                {
                  onSuccess: () => {
                    toast.success("Two-step verification is off.");
                    idle();
                  },
                },
              )
            }
          />
        ) : (
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck aria-hidden className="size-5 text-muted-foreground" />
              <StatusBadge tone={data.enabled ? "success" : "warning"}>{data.enabled ? "On" : "Off"}</StatusBadge>
              {data.required && <span className="text-xs text-muted-foreground">Required for your role</span>}
            </div>
            {data.enabled ? (
              <>
                <p className="text-sm text-muted-foreground">
                  {data.recoveryCodesLeft} recovery {data.recoveryCodesLeft === 1 ? "code" : "codes"} left.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" onClick={() => setMode({ kind: "renew" })}>
                    New recovery codes
                  </Button>
                  {!data.required && (
                    <Button type="button" variant="outline" onClick={() => setMode({ kind: "disable" })}>
                      Turn off
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <div>
                <Button type="button" disabled={setup.isPending} onClick={() => setup.mutate(undefined, { onSuccess: (made) => setMode({ kind: "setup", setup: made }) })}>
                  {setup.isPending ? "Starting…" : "Set up"}
                </Button>
                {setup.isError && <ErrorNote className="mt-2">{errorMessage(setup.error)}</ErrorNote>}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** A code (and for turning off, the password) before a change. */
function CodeForm({
  withPassword,
  error,
  pending,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  withPassword?: boolean;
  error: unknown;
  pending: boolean;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (values: { code: string; password?: string }) => void;
}) {
  return (
    <Form
      error={error}
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        onSubmit({ code: String(form.get("code") ?? ""), password: withPassword ? String(form.get("password") ?? "") : undefined });
      }}
    >
      {withPassword && (
        <Field id="password" label="Password" required>
          <Input id="password" name="password" type="password" autoComplete="current-password" required maxLength={256} />
        </Field>
      )}
      <Field id="code" label="Authentication or recovery code" required>
        <Input id="code" name="code" autoComplete="one-time-code" required maxLength={32} />
      </Field>
      <FormErrorNote />
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Checking…" : submitLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}
