"use client";

import { APP_SETTINGS, canChangeAppSetting, MANAGER_APP_SETTING_KEYS, type SettingDefinition } from "@fa/shared";
import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useCurrentUser } from "@/lib/session";
import { displayValue, draftOf, valueOfDraft } from "../../settings/_components/format";
import { useLineupSettings, useSetAppSetting, type AppSetting } from "../../settings/_components/queries";

const DEFINITIONS: Readonly<Record<string, SettingDefinition>> = APP_SETTINGS;

/**
 * The line-up's two settings for the Owner and Managers (T-2309, D-22309, Excel FLOW-032: the Manager configures, the
 * recruiter updates): which interview statuses feed the sheet and whether past days keep their interviews. The API
 * enforces the key list; this only hides the panel from everyone else. One explicit Save per setting.
 */
export function LineupSettings() {
  const { role } = useCurrentUser();
  const allowed = MANAGER_APP_SETTING_KEYS.every((key) => canChangeAppSetting(role, key));
  const { data, error, isPending, refetch } = useLineupSettings(allowed);
  if (!allowed) return null;
  const rows = data?.filter((setting) => DEFINITIONS[setting.key]);

  return (
    <details className="rounded-xl border bg-card p-4">
      <summary className="cursor-pointer text-sm font-medium">Line-up settings</summary>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        What the line-up sheet counts. They apply to the whole agency, and only the Owner and Managers change them.
      </p>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <Skeleton className="mt-3 h-24 rounded-xl" />
      ) : (
        <ul className="mt-3 grid gap-4">
          {rows?.map((setting) => (
            <li key={setting.key}>
              <LineupSettingRow setting={setting} def={DEFINITIONS[setting.key]} />
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function LineupSettingRow({ setting, def }: { setting: AppSetting; def: SettingDefinition }) {
  const save = useSetAppSetting();
  const [draft, setDraft] = useState(draftOf(def, setting.value));
  const id = `lineup-${setting.key}`;
  const next = valueOfDraft(def, draft);
  const dirty = next !== null && next !== setting.value;
  const options = def.type === "boolean" ? [{ value: "on", label: "On" }, { value: "off", label: "Off" }] : def.type === "choice" ? def.options : [];

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (next === null) return;
    save.mutate({ key: setting.key, value: next }, { onSuccess: () => toast.success(`${def.label} saved.`) });
  };

  return (
    <Form error={save.error} onSubmit={onSubmit} className="grid gap-2">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <Field id={id} name="value" label={def.label} hint={def.description}>
            <Select value={draft} onValueChange={setDraft}>
              <SelectTrigger id={id} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <p className="mt-1 text-xs text-muted-foreground">Default: {displayValue(def, def.default)}.</p>
        </div>
        <Button type="submit" disabled={!dirty || save.isPending}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
      </div>
      <FormErrorNote />
    </Form>
  );
}
