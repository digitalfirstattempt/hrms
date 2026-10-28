import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { AssistantView } from "./_components/assistant-view";

export const metadata = moduleMetadata("ai");

export default function Page() {
  return <AssistantView />;
}
