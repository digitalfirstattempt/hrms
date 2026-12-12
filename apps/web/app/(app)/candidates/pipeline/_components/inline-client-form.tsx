"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ErrorNote } from "@/components/patterns/error-note";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { saveOnEnter } from "./inline-enter";
import { fieldMessage, unplacedMessages } from "@/lib/api/errors";
import { useCreateClient, type CreateClientBody } from "@/app/(app)/clients/_components/queries";

/** The client the inline form made: the picker option plus whether it may already get requirements. */
export type CreatedClient = { id: string; title: string; detail: string; approved: boolean };

/** The API properties this form shows next to a field; every other sentence goes in the note under it. */
const SHOWN = new Set(["name", "city", "locations.0.city"]);

/** The `POST /clients` body of the inline form: the name and, when typed, one location city (T-2459). */
export function inlineClientBody(name: string, city: string): CreateClientBody {
  const place = city.trim();
  // A new client starts On hold, recruitment only, as the add wizard sends it (the API's defaults too).
  return { name: name.trim(), status: "ON_HOLD", serviceType: "RECRUITMENT", ...(place ? { city: place, locations: [{ city: place, state: null, address: null }] } : {}) };
}

/**
 * Add client inside Add to pipeline's client step (T-2459, D-22459): the name and an optional city, the rest as the API
 * defaults it (the caller manages it; it starts waiting for approval, D-2171). A `<div>` with button actions, because it
 * sits inside the sheet's form and forms cannot nest; Enter in an input saves this form, not the sheet (`saveOnEnter`).
 */
export function InlineClientForm({ onCreated, onCancel }: { onCreated: (client: CreatedClient) => void; onCancel: () => void }) {
  const create = useCreateClient();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);

  const save = () => {
    if (name.trim() === "") {
      setNameError("Enter the client name.");
      return;
    }
    setNameError(null);
    create.mutate(inlineClientBody(name, city), {
      onSuccess: (saved) => {
        void queryClient.invalidateQueries({ queryKey: ["client-picker"] });
        const approved = saved.approvalStatus === "APPROVED";
        onCreated({ id: saved.id, title: saved.name, detail: approved ? "New client" : "New client, waiting for approval", approved });
      },
    });
  };

  const error = create.error;
  const cityError = fieldMessage(error, "locations.0.city") ?? fieldMessage(error, "city");
  const rest = error ? unplacedMessages(error, SHOWN) : [];
  return (
    <div role="group" aria-label="Add client" className="grid gap-3 rounded-lg border p-3" onKeyDown={saveOnEnter(save, create.isPending)}>
      <Field id="inline-client-name" label="Client name" required error={nameError ?? fieldMessage(error, "name")}>
        <Input id="inline-client-name" value={name} maxLength={160} onChange={(event) => setName(event.target.value)} autoComplete="off" />
      </Field>
      <Field id="inline-client-city" label="City" error={cityError} hint="Where the client hires. You can add more in Clients.">
        <Input id="inline-client-city" value={city} maxLength={80} onChange={(event) => setCity(event.target.value)} placeholder="Pune" />
      </Field>
      {rest.length > 0 && <ErrorNote>{rest.join(" ")}</ErrorNote>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" size="sm" onClick={save} disabled={create.isPending}>
          {create.isPending ? "Adding…" : "Add client"}
        </Button>
      </div>
    </div>
  );
}
