"use client";

import { MAX_REWARD_GIFT, MAX_REWARD_NOTE, MAX_REWARD_TITLE } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { currentMonthInIndia, formatMonth } from "@/lib/datetime";
import { monthChoices } from "./format";
import { useGrantReward } from "./queries";
import { RecipientPicker } from "./recipient-picker";

/** Months the reward month list offers: this one and the eleven before it, plus the chosen month when it is older. */
const MONTH_CHOICES = 12;

/** Give a reward or badge to a team lead or recruiter: who, which month, a title and an optional note. Owner and Managers only. */
export function RewardSheet({ open, month, onOpenChange }: { open: boolean; month: string; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Give a reward</SheetTitle>
          <SheetDescription>A badge or note for a team lead or recruiter. They see it under Performance.</SheetDescription>
        </SheetHeader>
        {open && <RewardForm month={month} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function RewardForm({ month: viewed, onDone }: { month: string; onDone: () => void }) {
  const grant = useGrantReward();
  const thisMonth = currentMonthInIndia();
  const [recipientId, setRecipientId] = useState("");
  // Open on the month being viewed, unless it is the next one (rewards are for this month or earlier).
  const [month, setMonth] = useState(viewed > thisMonth ? thisMonth : viewed);
  const [missing, setMissing] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!recipientId) {
      setMissing("Choose who gets the reward.");
      return;
    }
    const data = new FormData(event.currentTarget);
    const note = String(data.get("note") ?? "").trim();
    const gift = String(data.get("gift") ?? "").trim();
    grant.mutate(
      { recipientId, month, title: String(data.get("title") ?? ""), note: note || null, gift: gift || null },
      {
        onSuccess: (reward) => {
          toast.success(`Reward given to ${reward.recipient.name}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={grant.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="recipientId" label="Who gets it" required error={missing}>
          <RecipientPicker
            id="recipientId"
            value={recipientId}
            onChange={(id) => {
              setRecipientId(id);
              setMissing(null);
            }}
            error={missing}
          />
        </Field>
        <Field id="month" label="Month" required>
          <Select value={month} onValueChange={setMonth}>
            <SelectTrigger id="month" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {monthChoices(thisMonth, month, MONTH_CHOICES).map((m) => (
                <SelectItem key={m} value={m}>
                  {formatMonth(m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="title" label="Title" required hint="A short name for the reward, such as Top recruiter.">
          <Input id="title" name="title" required maxLength={MAX_REWARD_TITLE} placeholder="Top recruiter" />
        </Field>
        <Field id="note" label="Note" hint="Optional. Say why they earned it.">
          <Textarea id="note" name="note" rows={4} maxLength={MAX_REWARD_NOTE} />
        </Field>
        <Field id="gift" label="Gift" hint="Optional. Something to hand over, such as a voucher. They mark it claimed, then you mark it handed over.">
          <Input id="gift" name="gift" maxLength={MAX_REWARD_GIFT} placeholder="Movie voucher" />
        </Field>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={grant.isPending}>
          {grant.isPending ? "Saving…" : "Give reward"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
