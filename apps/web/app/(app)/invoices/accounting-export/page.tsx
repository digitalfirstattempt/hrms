import type { Metadata } from "next";
import { AccountingExportView } from "../_components/accounting-export-view";

export const metadata: Metadata = { title: "Accounting export" };

export default function Page() {
  return <AccountingExportView />;
}
