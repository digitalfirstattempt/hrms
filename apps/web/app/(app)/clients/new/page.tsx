import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { ClientNewPage } from "../_components/client-new-page";

export const metadata = moduleMetadata("clients");

// Add client as a full-page wizard (T-2447, D-22447); edit stays in the client sheet.
export default function Page() {
  return <ClientNewPage />;
}
