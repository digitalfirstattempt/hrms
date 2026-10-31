"use client";

import { ASSET_NOTES_MAX, ASSET_SERIAL_MAX, ASSET_TAG_MAX, ASSET_TYPES, ASSET_TYPE_LABEL, type AssetType } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { OptionPicker, useSettledSearch, type PickerOption } from "@/components/patterns/option-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { todayInIndia } from "@/lib/datetime";
import { useAssignAsset, useAvailableAssets, useCreateAsset, type Asset } from "./queries";

function assetOption(asset: Asset): PickerOption {
  return { id: asset.id, title: `${ASSET_TYPE_LABEL[asset.type]} · ${asset.tag}`, detail: asset.serial ? `Serial ${asset.serial}` : "No serial number" };
}

/**
 * Gives an asset to the person: search the stock nobody holds, pick one, set the day. An asset that
 * isn't in stock yet is added first (`NewAssetForm`, in place of this form, never nested in it) and
 * comes back already chosen. The API answers 409 when the asset was taken meanwhile.
 */
export function AssignAssetForm({ employeeId, employeeName, onDone }: { employeeId: string; employeeName: string; onDone: () => void }) {
  const assign = useAssignAsset();
  const search = useSettledSearch();
  const stock = useAvailableAssets(search.q);
  const [chosen, setChosen] = useState<PickerOption | null>(null);
  const [adding, setAdding] = useState(false);
  const [day, setDay] = useState(todayInIndia());
  const today = todayInIndia();

  if (adding) {
    return (
      <NewAssetForm
        onCancel={() => setAdding(false)}
        onCreated={(asset) => {
          setChosen(assetOption(asset));
          setAdding(false);
        }}
      />
    );
  }

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!chosen) return;
    assign.mutate(
      { employeeId, assetId: chosen.id, fromDate: day || undefined },
      {
        onSuccess: () => {
          toast.success(`${chosen.title.split(" · ")[1]} assigned to ${employeeName}.`);
          onDone();
        },
      },
    );
  };

  return (
    <Form error={assign.error} onSubmit={onSubmit} className="grid gap-3 rounded-lg bg-muted/50 p-3">
      <OptionPicker
        id="assetId"
        label="Asset"
        placeholder="Search by tag or serial number"
        selected={chosen}
        onSelect={setChosen}
        typed={search.typed}
        onType={search.setTyped}
        loadError={stock.error}
        isPending={stock.isPending}
        options={stock.data?.items.map(assetOption)}
        emptyHint={search.q !== "" ? "No asset in stock matches." : "Nothing is in stock. Add a new asset."}
      />
      <Button type="button" variant="link" size="sm" className="w-fit px-0" onClick={() => setAdding(true)}>
        Add a new asset
      </Button>
      <Field id="fromDate" label="Given on" required>
        <Input id="fromDate" name="fromDate" type="date" required value={day} max={today} onChange={(event) => setDay(event.target.value)} />
      </Field>
      <FormErrorNote />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!chosen || assign.isPending}>
          {assign.isPending ? "Assigning…" : "Assign"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}

function NewAssetForm({ onCancel, onCreated }: { onCancel: () => void; onCreated: (asset: Asset) => void }) {
  const create = useCreateAsset();
  const [type, setType] = useState<AssetType>("LAPTOP");
  const [tag, setTag] = useState("");
  const [serial, setSerial] = useState("");
  const [notes, setNotes] = useState("");

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    create.mutate(
      { type, tag, serial, notes },
      {
        onSuccess: (asset) => {
          toast.success(`${asset.tag} added to stock.`);
          onCreated(asset);
        },
      },
    );
  };

  return (
    <Form error={create.error} onSubmit={onSubmit} className="grid gap-3 rounded-lg bg-muted/50 p-3">
      <Field id="type" label="Kind of asset" required>
        <Select value={type} onValueChange={(value) => setType(value as AssetType)}>
          <SelectTrigger id="type" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ASSET_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {ASSET_TYPE_LABEL[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="tag" label="Asset tag" required hint="The label on the asset, such as LAP-0042. Saved in capitals.">
        <Input id="tag" name="tag" required maxLength={ASSET_TAG_MAX} autoComplete="off" value={tag} onChange={(event) => setTag(event.target.value)} className="font-mono" />
      </Field>
      <Field id="serial" label="Serial number">
        <Input id="serial" name="serial" maxLength={ASSET_SERIAL_MAX} autoComplete="off" value={serial} onChange={(event) => setSerial(event.target.value)} className="font-mono" />
      </Field>
      <Field id="notes" label="Notes">
        <Textarea id="notes" name="notes" rows={2} maxLength={ASSET_NOTES_MAX} value={notes} onChange={(event) => setNotes(event.target.value)} />
      </Field>
      <FormErrorNote />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={create.isPending}>
          {create.isPending ? "Adding…" : "Add asset"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          Back
        </Button>
      </div>
    </Form>
  );
}
