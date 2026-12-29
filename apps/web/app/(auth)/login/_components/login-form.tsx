"use client";

import { AGENCY_REQUIRED } from "@fa/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthenticatorSetup } from "@/components/patterns/authenticator-setup";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { PasswordInput } from "@/components/patterns/password-input";
import { RecoveryCodes } from "@/components/patterns/recovery-codes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/lib/api/errors";
import { useAdoptSession, useMfaEnrolConfirm, useMfaEnrolStart, useMfaVerify } from "@/lib/mfa";
import { isMfaChallenge, useLogin, type SessionUser } from "@/lib/session";

/** Where the sign-in is: the password, a code, setting up the authenticator, or the recovery codes just made (T-866). */
type Step =
  | { kind: "password" }
  | { kind: "code"; challenge: string }
  | { kind: "enrol"; challenge: string; secret: string; otpauthUrl: string }
  | { kind: "codes"; user: SessionUser; recoveryCodes: string[] };

/** Signs in, then opens `next` (already checked by `safeNextPath`). A second step follows the password for accounts with two-step verification. */
export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const login = useLogin();
  const start = useMfaEnrolStart();
  const verify = useMfaVerify();
  const confirm = useMfaEnrolConfirm();
  const adopt = useAdoptSession();
  const [step, setStep] = useState<Step>({ kind: "password" });
  // An email used in more than one agency (T-1502, D-800): once the API asks, the form shows the agency code.
  const needsAgency = login.error instanceof ApiError && login.error.code === AGENCY_REQUIRED;
  const [askAgency, setAskAgency] = useState(false);

  const finish = (user: SessionUser) => {
    adopt(user);
    router.replace(next);
  };

  const onPassword = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    login.mutate(
      {
        email: String(form.get("email") ?? ""),
        password: String(form.get("password") ?? ""),
        ...(String(form.get("agency") ?? "").trim() ? { agency: String(form.get("agency")).trim() } : {}),
      },
      {
        onError: (error) => {
          if (error instanceof ApiError && error.code === AGENCY_REQUIRED) setAskAgency(true);
        },
        onSuccess: (outcome) => {
          if (!isMfaChallenge(outcome)) return router.replace(next);
          if (!outcome.enrolmentRequired) return setStep({ kind: "code", challenge: outcome.challenge });
          start.mutate(outcome.challenge, {
            onSuccess: ({ secret, otpauthUrl }) => setStep({ kind: "enrol", challenge: outcome.challenge, secret, otpauthUrl }),
          });
        },
      },
    );
  };

  if (step.kind === "code") {
    return (
      <Form
        error={verify.error}
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const code = String(new FormData(event.currentTarget).get("code") ?? "");
          verify.mutate({ challenge: step.challenge, code }, { onSuccess: finish });
        }}
      >
        <p className="text-sm text-muted-foreground">Enter the 6-digit code from your authenticator app, or a recovery code.</p>
        <Field id="code" label="Authentication code" required>
          <Input id="code" name="code" inputMode="text" autoComplete="one-time-code" autoFocus required maxLength={32} />
        </Field>
        <FormErrorNote />
        <Button type="submit" className="w-full" disabled={verify.isPending}>
          {verify.isPending ? "Checking…" : "Verify and sign in"}
        </Button>
        <Button type="button" variant="ghost" className="w-full" onClick={() => setStep({ kind: "password" })}>
          Back to sign in
        </Button>
      </Form>
    );
  }

  if (step.kind === "enrol") {
    return (
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">Your role needs two-step verification. Set it up once, then sign in.</p>
        <AuthenticatorSetup
          secret={step.secret}
          otpauthUrl={step.otpauthUrl}
          error={confirm.error}
          pending={confirm.isPending}
          submitLabel="Turn on and sign in"
          onSubmit={(code) =>
            confirm.mutate({ challenge: step.challenge, code }, { onSuccess: ({ user, recoveryCodes }) => setStep({ kind: "codes", user, recoveryCodes }) })
          }
        />
        <Button type="button" variant="ghost" className="w-full" onClick={() => setStep({ kind: "password" })}>
          Back to sign in
        </Button>
      </div>
    );
  }

  if (step.kind === "codes") {
    return <RecoveryCodes codes={step.recoveryCodes} doneLabel="Continue" onDone={() => finish(step.user)} />;
  }

  return (
    <Form
      error={login.error ?? start.error}
      className="grid gap-4"
      onSubmit={onPassword}
      aria-describedby={login.isError ? "login-error" : undefined}
    >
      <div className="grid gap-2">
        <Label htmlFor="email">Work email</Label>
        <Input id="email" name="email" type="email" placeholder="name@company.com" autoComplete="email" required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="password">Password</Label>
        <PasswordInput id="password" name="password" autoComplete="current-password" required />
      </div>
      {askAgency || needsAgency ? (
        <div className="grid gap-2">
          <Label htmlFor="agency">Agency code</Label>
          <Input id="agency" name="agency" placeholder="AGY-0001" autoComplete="organization" autoFocus required maxLength={13} />
        </div>
      ) : null}
      <FormErrorNote id="login-error" />
      <Button type="submit" className="w-full" disabled={login.isPending || start.isPending}>
        {login.isPending || start.isPending ? "Signing in…" : "Sign in"}
      </Button>
    </Form>
  );
}
