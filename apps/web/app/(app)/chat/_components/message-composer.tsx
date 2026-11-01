"use client";

import { CHAT_MESSAGE_MAX } from "@fa/shared";
import { Send } from "lucide-react";
import { useState } from "react";
import { ErrorNote } from "@/components/patterns/error-note";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/errors";
import { useSendMessage } from "./queries";

/** Show the character count once the text is this close to the limit. */
const COUNT_FROM = Math.floor(CHAT_MESSAGE_MAX * 0.8);

/** The box under a conversation: Enter sends, Shift+Enter adds a line. The API trims and checks the text; a refusal shows its sentence and keeps what was typed. */
export function MessageComposer({ peerId, name, onSent }: { peerId: string | undefined; name: string; onSent: () => void }) {
  const [text, setText] = useState("");
  const send = useSendMessage();
  const blank = text.trim() === "";

  const submit = () => {
    if (blank || send.isPending) return;
    send.mutate(
      { body: text, peerId },
      {
        onSuccess: () => {
          setText("");
          onSent();
        },
      },
    );
  };

  return (
    <form
      className="grid gap-2 border-t p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Label htmlFor="chat-message" className="sr-only">
        Message to {name}
      </Label>
      <div className="flex items-end gap-2">
        <Textarea
          id="chat-message"
          rows={1}
          value={text}
          maxLength={CHAT_MESSAGE_MAX}
          placeholder={`Message ${name}`}
          className="max-h-40 min-h-9 flex-1 resize-none"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <Button type="submit" disabled={blank || send.isPending}>
          <Send /> {send.isPending ? "Sending…" : "Send"}
        </Button>
      </div>
      {text.length >= COUNT_FROM && (
        <p className="tabular text-right text-xs text-muted-foreground">
          {text.length} / {CHAT_MESSAGE_MAX}
        </p>
      )}
      {send.isError && <ErrorNote size="xs">{errorMessage(send.error)}</ErrorNote>}
    </form>
  );
}
