import type { Metadata } from "next";
import { Logo } from "@/components/shell/logo";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { VendorLoginForm } from "./_components/vendor-login-form";

export const metadata: Metadata = { title: "Vendor sign in" };

export default function VendorLoginPage() {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted px-4 py-10">
      <Logo />
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-lg">Vendor sign in</CardTitle>
          <CardDescription>Use the email and password your First Attempt contact gave you.</CardDescription>
        </CardHeader>
        <CardContent>
          <VendorLoginForm />
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">First Attempt · Vendor portal</p>
    </main>
  );
}
