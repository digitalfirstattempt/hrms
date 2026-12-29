"use client";

import { ROLE_LABEL } from "@fa/shared";
import { OptionPicker, pagedPicker, useSettledSearch } from "@/components/patterns/option-picker";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePeople } from "./queries";

/** Picks the colleague a new direct message goes to (`GET /employees?q=`, every role may read staff); a pick opens that conversation. */
export function NewMessageDialog({
  open,
  onOpenChange,
  meId,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meId: string;
  onPick: (id: string) => void;
}) {
  const search = useSettledSearch();
  const people = pagedPicker(usePeople(search.q, open));
  const options = people.items?.filter((p) => p.id !== meId);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New message</DialogTitle>
          <DialogDescription>Choose who to write to. Only the two of you can read a direct message.</DialogDescription>
        </DialogHeader>
        <OptionPicker
          {...people.props}
          id="chat-person"
          label="To"
          placeholder="Search by name or email"
          selected={null}
          onSelect={(option) => {
            onPick(option.id);
            onOpenChange(false);
          }}
          typed={search.typed}
          onType={search.setTyped}
          options={options?.map((p) => ({ id: p.id, title: p.name, detail: ROLE_LABEL[p.role] }))}
          emptyHint={search.q !== "" ? "No one matches." : "No one to message yet."}
        />
      </DialogContent>
    </Dialog>
  );
}
