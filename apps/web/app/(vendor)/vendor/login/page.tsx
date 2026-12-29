import type { Metadata } from "next";
import { AuthPage } from "@/components/patterns/auth-page";
import { VendorLoginForm } from "./_components/vendor-login-form";

export const metadata: Metadata = { title: "Vendor sign in" };

const POINTS = [
  "See the jobs shared with you",
  "Submit candidates and follow the status of each one",
  "Track your payouts as they fall due",
] as const;

export default function VendorLoginPage() {
  return (
    <AuthPage
      title="Vendor sign in"
      description="Use the email and password your agency contact gave you."
      headline="Your candidates and payouts in one place."
      intro="The vendor portal of First Attempt HRMS."
      points={POINTS}
      footer="Vendor portal"
    >
      <VendorLoginForm />
    </AuthPage>
  );
}
