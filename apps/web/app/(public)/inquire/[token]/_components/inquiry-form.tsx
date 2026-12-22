"use client";

import { CLIENT_PROSPECT_TEXT_MAX } from "@fa/shared";
import { CheckCircle2 } from "lucide-react";
import { useState } from "react";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { PublicPage } from "@/components/patterns/public-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, errorMessage } from "@/lib/api/errors";
import { contactFieldProblems } from "@/lib/contact-fields";
import { usePublicInquiryForm, useSendInquiry } from "./queries";

/** The whole page: the agency's name around the form, both read from the link once. */
export function InquiryPage({ token }: { token: string }) {
  const form = usePublicInquiryForm(token);
  return (
    <PublicPage agencyName={form.data?.agencyName} purpose="Hiring inquiry">
      <InquiryForm token={token} />
    </PublicPage>
  );
}

/**
 * The form a company sees from the agency's website inquiry link (T-1692, D-2251). The agency is the link's; the
 * form sends only what the visitor types. A link that is off or unknown shows one sentence and nothing else.
 */
export function InquiryForm({ token }: { token: string }) {
  const form = usePublicInquiryForm(token);

  if (form.isPending) return <Skeleton className="h-64 w-full max-w-xl" />;
  if (form.error) {
    const closed = form.error instanceof ApiError && form.error.status === 404;
    return (
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="text-lg">{closed ? "This form is not open" : "Something went wrong"}</CardTitle>
          <CardDescription>{closed ? "The link may have been replaced or the form closed. Contact the agency another way." : errorMessage(form.error)}</CardDescription>
        </CardHeader>
        {!closed && (
          <CardContent>
            <Button type="button" variant="outline" onClick={() => form.refetch()}>
              Try again
            </Button>
          </CardContent>
        )}
      </Card>
    );
  }
  return <Body token={token} agencyName={form.data.agencyName} formStamp={form.data.formStamp} />;
}

/**
 * Spam checks (T-2116, D-2312): the signed `formStamp` from opening the page goes back with the form (the API wants
 * it a few seconds old), and `website` is a field people never see; only a bot fills it.
 */
function Body({ token, agencyName, formStamp }: { token: string; agencyName: string; formStamp: string }) {
  const send = useSendInquiry(token);
  const [sent, setSent] = useState(false);
  const [problems, setProblems] = useState<{ phone?: string; email?: string }>({});

  if (sent) {
    return (
      <Card className="w-full max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <CheckCircle2 className="size-5 text-success" aria-hidden /> Inquiry sent
          </CardTitle>
          <CardDescription>Thank you. Someone from {agencyName} will get in touch soon.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const optional = (name: string) => text(name) || null;
    // The shared email and Indian mobile rules the API checks (T-2441a, D-22441): say so by the field, send nothing.
    const found = contactFieldProblems({ phone: text("phone"), email: text("email") });
    setProblems(found);
    if (found.phone || found.email) return;
    send.mutate(
      {
        name: text("name"),
        company: optional("company"),
        email: optional("email"),
        phone: optional("phone"),
        message: text("message"),
        formStamp,
        website: text("website") || undefined,
      },
      { onSuccess: () => setSent(true) },
    );
  };

  return (
    <Card className="w-full max-w-xl">
      <CardHeader>
        <CardTitle className="text-xl">Hire with {agencyName}</CardTitle>
        <CardDescription>Tell us what you need. Fields marked * are needed, and an email or a mobile number so we can reply.</CardDescription>
      </CardHeader>
      <CardContent>
        <Form error={send.error} onSubmit={onSubmit} aria-label="Send an inquiry" className="grid gap-4">
          <Field id="name" label="Your name" required>
            <Input id="name" name="name" required maxLength={120} autoComplete="name" />
          </Field>
          <Field id="company" label="Company">
            <Input id="company" name="company" maxLength={160} autoComplete="organization" />
          </Field>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field id="email" label="Email" error={problems.email ?? null}>
              <Input id="email" name="email" type="email" maxLength={254} autoComplete="email" />
            </Field>
            <Field id="phone" label="Mobile number" hint="10 digits." error={problems.phone ?? null}>
              <Input id="phone" name="phone" type="tel" maxLength={20} autoComplete="tel" />
            </Field>
          </div>
          <Field id="message" label="What do you need?" required>
            <Textarea id="message" name="message" required rows={5} maxLength={CLIENT_PROSPECT_TEXT_MAX} />
          </Field>
          <div aria-hidden="true" className="absolute -left-[10000px] h-px w-px overflow-hidden">
            <label>
              Leave this empty
              <input type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
            </label>
          </div>
          <FormErrorNote />
          <Button type="submit" disabled={send.isPending}>
            {send.isPending ? "Sending…" : "Send inquiry"}
          </Button>
        </Form>
      </CardContent>
    </Card>
  );
}
