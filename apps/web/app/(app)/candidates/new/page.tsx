import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { CandidateNewPage } from "../_components/candidate-new-page";

export const metadata = moduleMetadata("candidates");

// Add candidate as a full-page wizard (T-2378, D-22378).
export default function Page() {
  return <CandidateNewPage />;
}
