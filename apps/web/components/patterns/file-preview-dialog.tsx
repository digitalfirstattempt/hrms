"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { LoadError } from "@/components/patterns/load-error";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Shows a PDF or an image in place (T-2065, D-2142). `load` fetches the file through the signed-in API client, so the
 * file never gets a URL of its own: it is held as a blob URL only while the dialog is open and revoked on close.
 */
export function FilePreviewDialog({ title, load, onClose }: { title: string | null; load: (() => Promise<Blob>) | null; onClose: () => void }) {
  return (
    <Dialog open={title !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="grid max-h-[90svh] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">{title}</DialogTitle>
          <DialogDescription>Preview. Use Download to keep a copy.</DialogDescription>
        </DialogHeader>
        {title !== null && load && <PreviewBody key={title} title={title} load={load} />}
      </DialogContent>
    </Dialog>
  );
}

function PreviewBody({ title, load }: { title: string; load: () => Promise<Blob> }) {
  const [state, setState] = useState<{ url: string; type: string } | { error: unknown } | null>(null);
  useEffect(() => {
    let url: string | null = null;
    let live = true;
    load().then(
      (blob) => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        setState({ url, type: blob.type });
      },
      (error: unknown) => live && setState({ error }),
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [load]);
  if (state === null) return <Skeleton className="h-[60svh]" />;
  if ("error" in state) return <LoadError error={state.error} compact />;
  if (state.type.startsWith("image/")) {
    return (
      <div className="min-h-0 overflow-auto rounded-md border bg-muted/40 p-2">
        {/* A blob URL, so `unoptimized`; the size is only the layout hint, the image keeps its own ratio. */}
        <Image src={state.url} alt={title} width={1200} height={1600} unoptimized className="mx-auto h-auto w-auto max-w-full" />
      </div>
    );
  }
  return <iframe src={state.url} title={title} className="h-[70svh] w-full rounded-md border bg-white" />;
}
