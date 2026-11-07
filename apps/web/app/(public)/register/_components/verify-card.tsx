"use client";

import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiError, errorMessage } from "@/lib/api/errors";
import { useVerifyAgencyEmail } from "./queries";

/**
 * Confirms the email behind a link (T-821, D-670). The click is a POST, never a GET on load, so a mail scanner that
 * opens the link does not confirm anything. A bad or expired link is one sentence, with the way to a new one.
 */
export function VerifyCard({ token }: { token: string }) {
  const verify = useVerifyAgencyEmail();

  if (verify.data) {
    return (
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <CheckCircle2 className="size-5 text-success" aria-hidden /> Email confirmed
          </CardTitle>
          <CardDescription>
            Thank you. We are reviewing the request for <span className="font-medium text-foreground">{verify.data.agencyName}</span>. We email you the
            decision, and then you can sign in.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const invalid = verify.error instanceof ApiError && (verify.error.status === 404 || verify.error.status === 400);
  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle className="text-lg">Confirm your email</CardTitle>
        <CardDescription>
          {invalid
            ? "This link is not valid or has expired. Ask for a new one from the registration page."
            : "Confirm that this is your email address to finish registering your agency."}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {verify.error && !invalid && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(verify.error)}
          </p>
        )}
        {invalid ? (
          <Button asChild variant="outline">
            <Link href="/register">Back to registration</Link>
          </Button>
        ) : (
          <Button type="button" disabled={verify.isPending} onClick={() => verify.mutate(token)}>
            {verify.isPending ? "Confirming…" : "Confirm my email"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
