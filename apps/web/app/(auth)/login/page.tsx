import type { Metadata } from "next";
import { Logo } from "@/components/shell/logo";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { safeNextPath } from "@/lib/safe-next-path";
import { LoginForm } from "./_components/login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next } = await searchParams;
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted px-4 py-10">
      <Logo />
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-lg">Sign in</CardTitle>
          <CardDescription>Use your work email to continue.</CardDescription>
        </CardHeader>
        <CardContent>
          <LoginForm next={safeNextPath(typeof next === "string" ? next : undefined)} />
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">First Attempt HRMS</p>
    </main>
  );
}
