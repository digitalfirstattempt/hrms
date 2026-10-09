"use client";

import { MAX_POLL_OPTIONS, MIN_POLL_OPTIONS, ROLE_LABEL } from "@fa/shared";
import { ListChecks, Plus, X } from "lucide-react";
import { useState } from "react";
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

/** Keys for the option inputs, so removing one keeps the others' typed text. */
const firstOptionKeys = () => Array.from({ length: MIN_POLL_OPTIONS }, (_, i) => i);

function PostForm({ onDone }: { onDone: () => void }) {
  const post = usePostAnnouncement();
  // `null` = no poll. With a poll the title is its question (T-413, D-024).
  const [optionKeys, setOptionKeys] = useState<number[] | null>(null);
  const [nextKey, setNextKey] = useState(MIN_POLL_OPTIONS);

  const addOption = () => {
    setOptionKeys((keys) => [...(keys ?? []), nextKey]);
    setNextKey((key) => key + 1);
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    post.mutate(
      {
        title: String(form.get("title") ?? ""),
        body: String(form.get("body") ?? ""),
        ...(optionKeys && { pollOptions: form.getAll("pollOption").map(String) }),
      },
      {
        onSuccess: () => {
          toast.success(optionKeys ? "Poll posted." : "Announcement posted.");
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
            {optionKeys ? "Question" : "Title"}
            <span className="text-danger" aria-hidden>
              *
            </span>
          </Label>
          <Input
            id="announcement-title"
            name="title"
            required
            maxLength={120}
            autoComplete="off"
            placeholder={optionKeys ? "e.g. Team lunch on Friday or Saturday?" : "e.g. Office closed on Friday"}
          />
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <Label htmlFor="announcement-body">
            Message
            <span className="text-danger" aria-hidden>
              *
            </span>
          </Label>
          <Textarea id="announcement-body" name="body" required maxLength={4000} rows={optionKeys ? 4 : 8} />
        </div>
        {optionKeys ? (
          <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <legend className="sr-only">Poll options</legend>
            <div className="flex items-center justify-between gap-2">
              <span aria-hidden className="text-sm font-medium">
                Poll options
              </span>
              <Button type="button" variant="ghost" size="sm" onClick={() => setOptionKeys(null)}>
                Remove poll
              </Button>
            </div>
            {optionKeys.map((key, index) => (
              <div key={key} className="flex items-center gap-2">
                <Input
                  name="pollOption"
                  required
                  maxLength={100}
                  autoComplete="off"
                  aria-label={`Option ${index + 1}`}
                  placeholder={`Option ${index + 1}`}
                />
                {optionKeys.length > MIN_POLL_OPTIONS && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove option ${index + 1}`}
                    onClick={() => setOptionKeys(optionKeys.filter((k) => k !== key))}
                  >
                    <X />
                  </Button>
                )}
              </div>
            ))}
            {optionKeys.length < MAX_POLL_OPTIONS && (
              <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={addOption}>
                <Plus /> Add option
              </Button>
            )}
            <p className="text-xs text-muted-foreground">People vote once. Only you and the {ROLE_LABEL.BOSS} see the results.</p>
          </fieldset>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="justify-self-start"
            onClick={() => {
              setOptionKeys(firstOptionKeys());
              setNextKey(MIN_POLL_OPTIONS);
            }}
          >
            <ListChecks /> Add a poll
          </Button>
        )}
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
          {post.isPending ? "Posting…" : optionKeys ? "Post poll" : "Post announcement"}
        </Button>
      </SheetFooter>
    </form>
  );
}
