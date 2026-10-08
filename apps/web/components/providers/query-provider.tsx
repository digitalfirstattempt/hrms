"use client";

import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { ApiError } from "@/lib/api/errors";
import { SESSION_KEY } from "@/lib/session";

// A 4xx will not change on retry; only network and server errors are retried.
function shouldRetry(failureCount: number, error: unknown) {
  if (error instanceof ApiError && error.status < 500) return false;
  return failureCount < 2;
}

export function QueryProvider({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => {
    const queryClient: QueryClient = new QueryClient({
      defaultOptions: { queries: { staleTime: 30_000, retry: shouldRetry } },
      queryCache: new QueryCache({
        // A 401 on any other query means the session ended: re-check it, and SessionGate sends the user to /login.
        onError: (error, query) => {
          if (error instanceof ApiError && error.status === 401 && query.queryKey[0] !== SESSION_KEY[0]) {
            void queryClient.invalidateQueries({ queryKey: SESSION_KEY });
          }
        },
      }),
    });
    return queryClient;
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
