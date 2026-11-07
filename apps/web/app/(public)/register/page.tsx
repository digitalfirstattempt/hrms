import type { Metadata } from "next";
import { Logo } from "@/components/shell/logo";
import { RegisterForm } from "./_components/register-form";

export const metadata: Metadata = { title: "Register your agency" };

/** The public agency signup (T-821, F-088, D-670): no sign-in, no shell, one form. */
export default function Page() {
  return (
    <main className="flex min-h-svh flex-col items-center gap-6 bg-muted px-4 py-10">
      <Logo />
      <RegisterForm />
      <p className="text-xs text-muted-foreground">First Attempt HRMS</p>
    </main>
  );
}
