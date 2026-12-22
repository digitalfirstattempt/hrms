import type { Metadata } from "next";
import { AgencyPageHeader } from "../_components/agency-page-header";
import { MainLoginOnly } from "../_components/main-login-only";
import { MyDocuments } from "../_components/my-documents";

export const metadata: Metadata = { title: "My documents · Vendor portal" };

/** My documents (T-2461, D-22461): main login only, like Profile (T-886, D-369). */
export default function Page() {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <AgencyPageHeader title="My documents" description="Every paper you have on file with {agency}, and where you upload a new one." />
      <MainLoginOnly>
        <MyDocuments />
      </MainLoginOnly>
    </div>
  );
}
