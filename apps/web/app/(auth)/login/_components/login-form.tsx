"use client";

import { useRouter } from "next/navigation";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLogin } from "@/lib/session";

/** Signs in, then opens `next` (already checked by `safeNextPath`). */
export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const login = useLogin();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    login.mutate(
      { email: String(form.get("email") ?? ""), password: String(form.get("password") ?? "") },
      { onSuccess: () => router.replace(next) },
    );
  };

  return (
    <Form error={login.error} className="grid gap-4" onSubmit={onSubmit} aria-describedby={login.isError ? "login-error" : undefined}>
      <div className="grid gap-2">
        <Label htmlFor="email">Work email</Label>
        <Input id="email" name="email" type="email" placeholder="name@company.com" autoComplete="email" required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </div>
      <FormErrorNote id="login-error" />
      <Button type="submit" className="w-full" disabled={login.isPending}>
        {login.isPending ? "Signing in…" : "Sign in"}
      </Button>
    </Form>
  );
}
