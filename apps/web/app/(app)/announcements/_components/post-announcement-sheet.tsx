"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { usePostAnnouncement } from "./queries";

/**
 * New announcement. There is no audience picker: the API sends the Owner's posts to everyone and anyone else's
 * to the people below them (D-018). `audience` only describes that.
 */
export function PostAnnouncementSheet({ open, onOpenChange, audience }: { open: boolean; onOpenChange: (open: boolean) => void; audience: string }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Post announcement</SheetTitle>
          <SheetDescription>{audience}</SheetDescription>
        </SheetHeader>
        {open && <PostForm onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function PostForm({ onDone }: { onDone: () => void }) {
  const post = usePostAnnouncement();

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    post.mutate(
      { title: String(form.get("title") ?? ""), body: String(form.get("body") ?? "") },
      {
        onSuccess: () => {
          toast.success("Announcement posted.");
          onDone();
        },
      },
    );
  };

  return (
    <form className="flex flex-1 flex-col" onSubmit={onSubmit} aria-describedby={post.isError ? "announcement-error" : undefined}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <Label htmlFor="announcement-title">
            Title
            <span className="text-danger" aria-hidden>
              *
            </span>
          </Label>
          <Input id="announcement-title" name="title" required maxLength={120} autoComplete="off" placeholder="e.g. Office closed on Friday" />
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <Label htmlFor="announcement-body">
            Message
            <span className="text-danger" aria-hidden>
              *
            </span>
          </Label>
          <Textarea id="announcement-body" name="body" required maxLength={4000} rows={8} />
        </div>
        {post.isError && (
          <p id="announcement-error" role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {errorMessage(post.error)}
          </p>
        )}
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={post.isPending}>
          {post.isPending ? "Posting…" : "Post announcement"}
        </Button>
      </SheetFooter>
    </form>
  );
}
