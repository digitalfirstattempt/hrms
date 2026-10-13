"use client";

import { KeyRound, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import { generatePassword } from "./format";
import { useCreateVendorLogin, useResetVendorLogin, type Vendor } from "./queries";

/**
 * The vendor's portal login (T-701, D-039), in the vendor's detail sheet. Staff give the login
 * (an email and a first password) and reset the password; there is no self-service reset yet.
 * The password is shown only here, while it is typed or generated: it is stored as a hash, and
 * staff pass it on to the vendor themselves. Owner and Managers only (`canWrite`).
 */
export function VendorLogin({ vendor, canWrite }: { vendor: Vendor; canWrite: boolean }) {
  const [editing, setEditing] = useState(false);
  return (
    <section aria-labelledby="vendor-login-heading" className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="vendor-login-heading" className="text-sm font-semibold">
          Portal login
        </h3>
        {canWrite && !editing && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            <KeyRound /> {vendor.login ? "Reset password" : "Give portal login"}
          </Button>
        )}
      </div>
      {vendor.login ? (
        <p className="text-sm">
          Signs in at <span className="font-mono">/vendor/login</span> as <span className="font-medium">{vendor.login.email}</span>
          <span className="block text-xs text-muted-foreground">Login made {formatDateTime(vendor.login.createdAt)}.</span>
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">No login yet. {canWrite ? "Give one so this agency can submit candidates in the vendor portal." : ""}</p>
      )}
      {canWrite && editing && <LoginForm vendor={vendor} onDone={() => setEditing(false)} />}
    </section>
  );
}

/** Inline form: email and password for a new login, or just the password for a reset. */
function LoginForm({ vendor, onDone }: { vendor: Vendor; onDone: () => void }) {
  const create = useCreateVendorLogin(vendor.id);
  const reset = useResetVendorLogin(vendor.id);
  const isReset = vendor.login !== null;
  const save = isReset ? reset : create;
  const [password, setPassword] = useState(() => generatePassword());

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    const onSuccess = () => {
      toast.success(isReset ? "Password reset. Share the new password with the vendor." : "Login created. Share the email and password with the vendor.");
      onDone();
    };
    if (isReset) reset.mutate(password, { onSuccess });
    else create.mutate({ email, password }, { onSuccess });
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-3 rounded-lg border bg-muted/40 p-3">
      {!isReset && (
        <Field id="login-email" label="Login email" required>
          <Input id="login-email" name="email" type="email" required maxLength={254} defaultValue={vendor.contactEmail ?? ""} autoComplete="off" placeholder="name@agency.in" />
        </Field>
      )}
      <Field id="login-password" label={isReset ? "New password" : "First password"} required>
        <div className="flex gap-2">
          <Input
            id="login-password"
            name="password"
            required
            minLength={8}
            maxLength={256}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
          <Button type="button" variant="outline" size="icon" aria-label="Generate a password" onClick={() => setPassword(generatePassword())}>
            <RefreshCw />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">At least 8 characters. Copy it before you save: it cannot be shown again.</p>
      </Field>
      {isReset && <p className="text-xs text-muted-foreground">The vendor is signed out of any open session.</p>}
      {save.isError && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {errorMessage(save.error)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? "Saving…" : isReset ? "Reset password" : "Create login"}
        </Button>
      </div>
    </form>
  );
}
