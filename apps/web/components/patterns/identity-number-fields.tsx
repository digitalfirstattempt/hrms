"use client";

import { registrationIdentityFor, type VendorRegistrationIdentityKey, type VendorType } from "@fa/shared";
import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { Field } from "@/components/patterns/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** The longest text each input takes: the API's length plus room for spaces, which the API removes. */
const MAX_LENGTH: Record<VendorRegistrationIdentityKey, number> = {
  aadhaar: 14,
  pan: 12,
  companyPan: 12,
  bankAccount: 22,
  ifsc: 13,
  authorizedPersonName: 120,
  accountHolderName: 120,
  bankName: 80,
};

const NUMERIC: ReadonlySet<VendorRegistrationIdentityKey> = new Set(["aadhaar", "bankAccount"]);
const CODE: ReadonlySet<VendorRegistrationIdentityKey> = new Set(["pan", "companyPan", "ifsc"]);

/**
 * The identity, tax and bank details a vendor types itself (T-2340, D-22340), one input per detail of its type
 * (`registrationIdentityFor`). The numbers are hidden while typed (one Show / Hide for the group) and are never saved in
 * a draft; an input's name is the API's property, so a 400 shows next to it. `stored` is what the portal already has:
 * a number shows masked as the hint (type a new one to change it), a plain value fills the input.
 */
export function IdentityNumberFields({
  vendorType,
  idPrefix,
  stored,
  disabled,
}: {
  vendorType: VendorType;
  idPrefix: string;
  stored?: Partial<Record<VendorRegistrationIdentityKey, string | null>>;
  disabled?: boolean;
}) {
  const [shown, setShown] = useState(false);
  const items = registrationIdentityFor(vendorType);
  return (
    <div className="grid gap-3">
      <div>
        <Button type="button" variant="ghost" size="sm" onClick={() => setShown((s) => !s)} aria-pressed={shown}>
          {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />} {shown ? "Hide numbers" : "Show numbers"}
        </Button>
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        {items.map((item) => {
          const id = `${idPrefix}-${item.key}`;
          const current = stored?.[item.key] ?? null;
          return (
            <Field key={item.key} id={id} name={item.key} label={item.label} hint={item.secret && current ? `Saved as ${current}. Type a new one to change it.` : undefined}>
              <Input
                id={id}
                name={item.key}
                type={item.secret && !shown ? "password" : "text"}
                defaultValue={item.secret ? undefined : (current ?? undefined)}
                maxLength={MAX_LENGTH[item.key]}
                inputMode={NUMERIC.has(item.key) ? "numeric" : undefined}
                autoComplete="off"
                spellCheck={false}
                disabled={disabled}
                className={item.secret || CODE.has(item.key) ? "font-mono" : undefined}
              />
            </Field>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The details typed in the form for `vendorType`, trimmed, empty inputs left out (a field left out keeps its value in
 * the portal and is simply not given on the registration form).
 */
export function identityValuesFrom(value: (name: string) => string, vendorType: VendorType): Partial<Record<VendorRegistrationIdentityKey, string>> {
  const out: Partial<Record<VendorRegistrationIdentityKey, string>> = {};
  for (const item of registrationIdentityFor(vendorType)) {
    const typed = value(item.key).trim();
    if (typed !== "") out[item.key] = typed;
  }
  return out;
}
