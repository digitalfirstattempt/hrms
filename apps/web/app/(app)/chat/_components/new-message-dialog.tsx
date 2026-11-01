"use client";

import { ROLE_LABEL } from "@fa/shared";
import { OptionPicker, useSettledSearch } from "@/components/patterns/option-picker";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PEOPLE_PICKER_SIZE, usePeople } from "./queries";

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
  const people = usePeople(search.q, open);
  const options = people.data?.items.filter((p) => p.id !== meId).slice(0, PEOPLE_PICKER_SIZE);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New message</DialogTitle>
          <DialogDescription>Choose who to write to. Only the two of you can read a direct message.</DialogDescription>
        </DialogHeader>
        <OptionPicker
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
          loadError={people.error}
          isPending={options === undefined}
          options={options?.map((p) => ({ id: p.id, title: p.name, detail: ROLE_LABEL[p.role] }))}
          emptyHint={search.q !== "" ? "No one matches." : "No one to message yet."}
        />
        {people.data && people.data.total > PEOPLE_PICKER_SIZE && <p className="text-xs text-muted-foreground">Search to narrow the list.</p>}
      </DialogContent>
    </Dialog>
  );
}
