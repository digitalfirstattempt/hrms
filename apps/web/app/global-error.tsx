"use client";

import { TriangleAlert } from "lucide-react";
import { ThemeProvider } from "next-themes";
import { useEffect } from "react";
import { EmptyState } from "@/components/patterns/empty-state";
import { Button } from "@/components/ui/button";
import "./globals.css";

/** Last-resort fallback when the root layout itself fails. It replaces the root layout, so it renders its own document. */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <body className="min-h-full">
        <title>Something went wrong · First Attempt HRMS</title>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          <main className="flex min-h-svh items-center justify-center bg-background p-4">
            <EmptyState
              icon={TriangleAlert}
              title="Something went wrong"
              hint="The app couldn't load. Try again, or reload the page."
              action={
                <div className="flex flex-col items-center gap-3">
                  <Button onClick={() => retry()}>Try again</Button>
                  {error.digest && <p className="font-mono text-xs text-muted-foreground">Reference: {error.digest}</p>}
                </div>
              }
            />
          </main>
        </ThemeProvider>
      </body>
    </html>
  );
}
