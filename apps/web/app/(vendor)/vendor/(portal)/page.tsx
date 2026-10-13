import type { Metadata } from "next";
import { VendorHome } from "./_components/vendor-home";

export const metadata: Metadata = { title: "Vendor portal" };

export default function Page() {
  return <VendorHome />;
}
