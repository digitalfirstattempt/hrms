"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/api/errors";
import { useVendorLogin, useVendorSession } from "@/lib/vendor-session";

/** Signs a vendor in and opens the portal. Someone already signed in as a vendor goes straight there. */
export function VendorLoginForm() {
  const router = useRouter();
  const login = useVendorLogin();
  const session = useVendorSession();

  useEffect(() => {
    if (session.data) router.replace("/vendor");
  }, [session.data, router]);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    login.mutate(
      { email: String(form.get("email") ?? ""), password: String(form.get("password") ?? "") },
      { onSuccess: () => router.replace("/vendor") },
    );
  };

  return (
    <form className="grid gap-4" onSubmit={onSubmit} aria-describedby={login.isError ? "login-error" : undefined}>
      <div className="grid gap-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" placeholder="name@agency.in" autoComplete="email" required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </div>
      {login.isError && (
        <p id="login-error" role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {errorMessage(login.error)}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={login.isPending}>
        {login.isPending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
