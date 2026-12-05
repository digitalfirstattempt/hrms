"use client";

import { AGENCY_NAME_MAX, AGENCY_OWNER_NAME_MAX, AGENCY_PASSWORD_MAX, AGENCY_PASSWORD_MIN } from "@fa/shared";
import { MailCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/api/errors";
import { contactFieldProblems } from "@/lib/contact-fields";
import { useRegisterAgency, useResendVerification } from "./queries";

/**
 * The public signup of an agency (T-821, F-088, D-670): agency name, the Owner's name, email, phone and a first
 * password. The answer is the same for any address, so the page never says whether an email is known; it only says
 * a link was sent if the details are valid. No session and no other part of the app.
 */
export function RegisterForm() {
  const register = useRegisterAgency();
  const resend = useResendVerification();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [problems, setProblems] = useState<{ phone?: string; email?: string }>({});

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const email = text("email");
    // The shared email and Indian mobile rules the API checks (T-2441a, D-22441): say so by the field, send nothing.
    const found = contactFieldProblems({ phone: text("phone"), email });
    setProblems(found);
    if (found.phone || found.email) return;
    register.mutate(
      {
        agencyName: text("agencyName"),
        ownerName: text("ownerName"),
        email,
        phone: text("phone") || null,
        password: String(form.get("password") ?? ""),
      },
      { onSuccess: () => setSentTo(email) },
    );
  };

  if (sentTo) {
    return (
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <MailCheck className="size-5 text-success" aria-hidden /> Check your email
          </CardTitle>
          <CardDescription>
            If the details are valid, we sent a confirmation link to <span className="font-medium text-foreground">{sentTo}</span>. Open it to confirm your
            email. After that we review your request and email you the decision.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={resend.isPending}
            onClick={() =>
              resend.mutate(sentTo, {
                onSuccess: () => toast.success("If a link is still needed, we sent a new one."),
                onError: (error) => toast.error(errorMessage(error)),
              })
            }
          >
            {resend.isPending ? "Sending…" : "Send the link again"}
          </Button>
          <p className="text-xs text-muted-foreground">A new link can be sent once a minute. The old one stops working.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle className="text-lg">Register your agency</CardTitle>
        <CardDescription>Tell us about your agency and the Owner who will sign in first. Fields marked * are needed.</CardDescription>
      </CardHeader>
      <CardContent>
        <Form error={register.error} onSubmit={onSubmit} aria-label="Register your agency" className="grid gap-4">
          <Field id="agencyName" label="Agency name" required>
            <Input id="agencyName" name="agencyName" required maxLength={AGENCY_NAME_MAX} autoComplete="organization" />
          </Field>
          <Field id="ownerName" label="Your name" required>
            <Input id="ownerName" name="ownerName" required maxLength={AGENCY_OWNER_NAME_MAX} autoComplete="name" />
          </Field>
          <Field id="email" label="Work email" required error={problems.email ?? null} hint="You sign in with it, and we send the confirmation link here.">
            <Input id="email" name="email" type="email" required maxLength={254} autoComplete="email" />
          </Field>
          <Field id="phone" label="Mobile number" error={problems.phone ?? null} hint="10 digits, with or without +91.">
            <Input id="phone" name="phone" type="tel" maxLength={20} autoComplete="tel" />
          </Field>
          <Field id="password" label="Password" required hint={`At least ${AGENCY_PASSWORD_MIN} characters.`}>
            <Input id="password" name="password" type="password" required minLength={AGENCY_PASSWORD_MIN} maxLength={AGENCY_PASSWORD_MAX} autoComplete="new-password" />
          </Field>
          <FormErrorNote />
          <Button type="submit" disabled={register.isPending}>
            {register.isPending ? "Sending…" : "Register"}
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            Already registered?{" "}
            <Link className="font-medium text-primary underline-offset-4 hover:underline" href="/login">
              Sign in
            </Link>
          </p>
        </Form>
      </CardContent>
    </Card>
  );
}
