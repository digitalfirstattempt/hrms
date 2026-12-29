import type { Metadata } from "next";
import Link from "next/link";
import { AuthPage } from "@/components/patterns/auth-page";
import { safeNextPath } from "@/lib/safe-next-path";
import { LoginForm } from "./_components/login-form";

export const metadata: Metadata = { title: "Sign in" };

const POINTS = [
  "Follow every candidate from first call to joining",
  "Run attendance, leave and payroll for your team",
  "Raise invoices and track vendor payouts and incentives",
] as const;

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next } = await searchParams;
  return (
    <AuthPage
      title="Sign in"
      description="Use your work email to continue."
      headline="Hiring, people and payouts in one place."
      intro="The workspace for staffing agencies: recruitment, staff and finance together."
      points={POINTS}
      footer={
        <>
          New staffing agency?{" "}
          <Link className="font-medium text-primary underline-offset-4 hover:underline" href="/register">
            Register your agency
          </Link>
        </>
      }
    >
      <LoginForm next={safeNextPath(typeof next === "string" ? next : undefined)} />
    </AuthPage>
  );
}
