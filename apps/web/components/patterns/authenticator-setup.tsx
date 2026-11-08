"use client";

import { Form, FormErrorNote } from "@/components/patterns/form";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { QrCode } from "@/components/patterns/qr-code";

/**
 * Steps to add the account to an authenticator app and the field for its first code (T-866). The app scans the QR code (drawn in the browser, D-920),
 * takes the key typed in (every authenticator app has "enter a setup key"), or opens the `otpauth://` link on a phone that has the app installed.
 */
export function AuthenticatorSetup({
  secret,
  otpauthUrl,
  error,
  pending,
  submitLabel,
  onSubmit,
}: {
  secret: string;
  otpauthUrl: string;
  error: unknown;
  pending: boolean;
  submitLabel: string;
  onSubmit: (code: string) => void;
}) {
  return (
    <Form
      error={error}
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(String(new FormData(event.currentTarget).get("code") ?? ""));
      }}
    >
      <ol className="grid list-decimal gap-2 pl-5 text-sm text-muted-foreground">
        <li>Open an authenticator app (Google Authenticator, Microsoft Authenticator, Authy or 1Password).</li>
        <li>Add an account and scan the QR code, or choose to enter a setup key.</li>
        <li>Then enter the 6-digit code the app shows.</li>
      </ol>
      <QrCode value={otpauthUrl} label="QR code for your authenticator app" className="size-44 max-w-full justify-self-center rounded-md border" />
      <div className="grid gap-1">
        <span className="text-sm font-medium">Or type this setup key</span>
        <code data-testid="mfa-secret" className="rounded-md border bg-muted px-3 py-2 font-mono text-sm break-all select-all">
          {secret}
        </code>
        <a href={otpauthUrl} className="text-xs text-primary underline-offset-4 hover:underline">
          Open in an authenticator app on this device
        </a>
      </div>
      <Field id="code" label="6-digit code" required>
        <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
      </Field>
      <FormErrorNote />
      <Button type="submit" disabled={pending}>
        {pending ? "Checking…" : submitLabel}
      </Button>
    </Form>
  );
}
