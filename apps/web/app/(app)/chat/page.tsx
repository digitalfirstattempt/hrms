import { Suspense } from "react";
import { moduleMetadata } from "@/components/patterns/module-placeholder";
import { Skeleton } from "@/components/ui/skeleton";
import { ChatView } from "./_components/chat-view";

export const metadata = moduleMetadata("chat");

// The view reads the open conversation from the URL (`useSearchParams`), so it renders below a Suspense boundary.
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <ChatView />
    </Suspense>
  );
}
