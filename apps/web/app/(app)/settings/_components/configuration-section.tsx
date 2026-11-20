"use client";

import { APP_SETTINGS, type SettingDefinition } from "@fa/shared";
import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/patterns/empty-state";
import { Field, invalidProps } from "@/components/patterns/field";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { LoadError } from "@/components/patterns/load-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { displayValue, draftOf, missingValueMessage, valueOfDraft } from "./format";
import { useAppSettings, useSetAppSetting, type AppSetting } from "./queries";
import { SettingChanges } from "./setting-changes";

/** The registry by string key: the API may know a key this build does not, and the row is then left out. */
const DEFINITIONS: Readonly<Record<string, SettingDefinition>> = APP_SETTINGS;

/**
 * Owner-only "Configuration" (T-740, D-072): one row per key of `APP_SETTINGS`, built from its
 * definition, so a task that registers a key gets an editor here with no web change. A task whose
 * setting needs more than one control adds its own panel beside this list.
 */
export function ConfigurationSection() {
  const { data, error, isPending, refetch } = useAppSettings();
  const rows = data?.filter((setting) => DEFINITIONS[setting.key]);

  return (
    <section aria-labelledby="configuration-heading" className="grid gap-4">
      <div>
        <h2 id="configuration-heading" className="text-xl font-semibold tracking-tight">
          Configuration
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Only the Owner sees and changes these.</p>
      </div>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : isPending ? (
        <div className="grid gap-3" aria-busy="true">
          <Skeleton className="h-28 rounded-xl" />
          <Skeleton className="h-28 rounded-xl" />
        </div>
      ) : rows && rows.length > 0 ? (
        <ul className="grid gap-3">
          {rows.map((setting) => (
            <li key={setting.key}>
              <SettingRow setting={setting} def={DEFINITIONS[setting.key]} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={SlidersHorizontal} title="Nothing to configure yet" hint="Settings appear here as modules add them." compact />
      )}
    </section>
  );
}

function SettingRow({ setting, def }: { setting: AppSetting; def: SettingDefinition }) {
  const save = useSetAppSetting();
  const [draft, setDraft] = useState(draftOf(def, setting.value));
  const id = `setting-${setting.key}`;
  const next = valueOfDraft(def, draft);
  const dirty = next !== setting.value;
  const isText = def.type === "text";

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (next === null) return;
    save.mutate({ key: setting.key, value: next }, { onSuccess: () => toast.success(`${def.label} saved.`) });
  };

  const reset = () => {
    setDraft(draftOf(def, def.default));
    save.mutate({ key: setting.key, value: def.default }, { onSuccess: () => toast.success(`${def.label} reset to the shipped wording.`) });
  };

  const submit = (
    <Button type="submit" disabled={!dirty || next === null || save.isPending}>
      {save.isPending ? "Saving…" : "Save"}
    </Button>
  );

  return (
    <Form error={save.error} onSubmit={onSubmit} className="rounded-xl border bg-card p-4">
      <div className={isText ? "grid gap-3" : "flex flex-col gap-3 sm:flex-row sm:items-end"}>
        <div className="min-w-0 flex-1">
          <Field id={id} name="value" label={def.label} hint={def.description} error={next === null ? missingValueMessage(def) : null}>
            <SettingControl id={id} def={def} draft={draft} onChange={setDraft} invalid={next === null} />
          </Field>
          {def.type === "text" && def.placeholders && (
            <p className="mt-2 text-xs text-muted-foreground">
              Placeholders, filled in when the email is sent:{" "}
              {def.placeholders.map((p, i) => (
                <span key={p.key}>
                  {i > 0 && ", "}
                  <code className="font-mono">{`{{${p.key}}}`}</code> ({p.label})
                </span>
              ))}
              .
            </p>
          )}
        </div>
        {isText ? (
          <div className="flex flex-wrap gap-2">
            {submit}
            <Button type="button" variant="outline" onClick={reset} disabled={setting.value === def.default || save.isPending}>
              Reset to shipped wording
            </Button>
          </div>
        ) : (
          submit
        )}
      </div>
      <FormErrorNote />
      <div className="mt-3 text-xs text-muted-foreground">
        <p>
          {setting.updatedAt && setting.updatedBy
            ? `Set by ${setting.updatedBy.name} on ${formatDateTimeWithYear(setting.updatedAt)}. `
            : "Never changed. "}
          {isText ? (setting.value === def.default ? "Using the shipped wording." : "Using your wording.") : `Default: ${displayValue(def, def.default)}.`}
        </p>
        {isText && (
          <details className="mt-1">
            <summary className="cursor-pointer">Shipped wording</summary>
            <p className="mt-1 whitespace-pre-wrap">{def.default}</p>
          </details>
        )}
        <SettingChanges settingKey={setting.key} def={def} />
      </div>
    </Form>
  );
}

function SettingControl({ id, def, draft, onChange, invalid }: { id: string; def: SettingDefinition; draft: string; onChange: (draft: string) => void; invalid: boolean }) {
  if (def.type === "integer") {
    return (
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={def.min}
        max={def.max}
        step={1}
        value={draft}
        onChange={(event) => onChange(event.target.value)}
        {...invalidProps(id, invalid ? "invalid" : null)}
      />
    );
  }
  if (def.type === "text") {
    const props = { id, value: draft, onChange: (event: { target: { value: string } }) => onChange(event.target.value), maxLength: def.maxLength, ...invalidProps(id, invalid ? "invalid" : null) };
    return def.multiline ? <Textarea rows={8} {...props} /> : <Input {...props} />;
  }
  const options = def.type === "boolean" ? [{ value: "on", label: "On" }, { value: "off", label: "Off" }] : def.options;
  return (
    <Select value={draft} onValueChange={onChange}>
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
  );
}
