"use client";

import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABEL, type ExpenseCategory } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { todayInIndia } from "@/lib/datetime";
import { strictRupeesToPaise } from "@/lib/money";
import { useCreateExpense } from "./queries";

/** "Log expense" form in a right-hand sheet. It is saved as pending until someone approves it. */
export function ExpenseFormSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Log expense</SheetTitle>
          <SheetDescription>It stays pending until your manager or the Owner approves it.</SheetDescription>
        </SheetHeader>
        {open && <ExpenseForm onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function ExpenseForm({ onDone }: { onDone: () => void }) {
  const create = useCreateExpense();
  const [category, setCategory] = useState<ExpenseCategory | "">("");
  const [amountError, setAmountError] = useState<string | null>(null);
  const [categoryError, setCategoryError] = useState<string | null>(null);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "");
    const amountPaise = strictRupeesToPaise(text("amount"));
    const badAmount = amountPaise === null || amountPaise <= 0;
    setAmountError(badAmount ? "Enter an amount in rupees, like 450 or 450.50." : null);
    setCategoryError(category ? null : "Choose a category.");
    if (badAmount || !category) return;
    create.mutate(
      {
        title: text("title"),
        category,
        amountPaise,
        spentOn: text("spentOn"),
        notes: text("notes") || null,
      },
      {
        onSuccess: (expense) => {
          toast.success(`${expense.title} logged for approval.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={create.error} className="flex flex-1 flex-col" onSubmit={onSubmit}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4">
        <Field id="title" label="What was it for" required>
          <Input id="title" name="title" required maxLength={200} placeholder="Cab to client office" autoComplete="off" />
        </Field>
        <Field id="category" label="Category" required error={categoryError}>
          <Select value={category} onValueChange={(v) => setCategory(EXPENSE_CATEGORIES.find((c) => c === v) ?? "")}>
            <SelectTrigger
              id="category"
              className="w-full"
              aria-invalid={categoryError ? true : undefined}
              aria-describedby={categoryError ? "category-error" : undefined}
            >
              <SelectValue placeholder="Choose a category" />
            </SelectTrigger>
            <SelectContent>
              {EXPENSE_CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {EXPENSE_CATEGORY_LABEL[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field id="amount" name="amountPaise" label="Amount (₹)" required error={amountError}>
            <Input
              id="amount"
              name="amount"
              inputMode="decimal"
              required
              placeholder="450.50"
              autoComplete="off"
              aria-invalid={amountError ? true : undefined}
              aria-describedby={amountError ? "amount-error" : undefined}
              className="tabular"
            />
          </Field>
          <Field id="spentOn" label="Date spent" required>
            <Input id="spentOn" name="spentOn" type="date" required defaultValue={todayInIndia()} />
          </Field>
        </div>
        <Field id="notes" label="Notes">
          <Textarea id="notes" name="notes" maxLength={1000} placeholder="Receipt number, who it was for" />
        </Field>
        <FormErrorNote />
      </div>
      <SheetFooter className="sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Saving…" : "Log expense"}
        </Button>
      </SheetFooter>
    </Form>
  );
}
