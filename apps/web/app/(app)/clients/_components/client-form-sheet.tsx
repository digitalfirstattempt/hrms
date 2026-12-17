"use client";

import { canManage, canReadClientAgreements, canReadClientCommercial } from "@fa/shared";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCan } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { clientFormSave, firstProblemField, formText, type ClientFormProblems } from "./client-body";
import { ClientAgreements } from "./client-agreements";
import { ClientApproval } from "./client-approval";
import { ClientCommercialTerms } from "./client-commercial-terms";
import { ClientContacts } from "./client-contacts";
import { ClientDocuments } from "./client-documents";
import { useClientFormFields } from "./client-form-fields";
import { CLIENT_FORM_TAB_LABEL, TABS_AFTER_FIRST_SAVE, clientFormTabs, tabOfField, tabsWithErrors, type ClientFormTab } from "./client-form-tabs";
import { canWriteClients } from "./format";
import { useCreateClient, useUpdateClient, type Client } from "./queries";

/**
 * Add client (`client` null) or edit client, in a centered dialog, as tabs picked by the Client Type (T-2347, D-22347).
 * The list adds through the `/clients/new` wizard (T-2447, D-22447) and opens this sheet to edit; both share the fields
 * (`useClientFormFields`) and the body builder (`clientFormSave`). Short fields sit two to a row (`HALF_WIDTH`).
 * The first save of a new client keeps the sheet open on the saved client (the caller passes it back as `client`), which
 * opens the Contact & HR and Agreement & documents tabs. Owner and Managers only.
 */
/** Fields short enough to sit two to a row in the dialog; every other block (groups, addresses, lists) spans the row. */
const HALF_WIDTH = new Set([
  "name",
  "serviceType",
  "industry",
  "managerId",
  "onboardingOwnerId",
  "gstin",
  "feeModel",
  "feePaise",
  "feeCtcBasis",
  "targetJoinings",
  "replacementDeadlineDays",
  "billingCycle",
  "creditDays",
  "billingDays",
  "closingDate",
]);

export function ClientFormSheet({
  client,
  open,
  onOpenChange,
  onSaved,
}: {
  client: Client | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (client: Client) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {/* A fixed height: the panel keeps its size and the tab row stays put when a shorter tab opens. */}
      <SheetContent size="xl" className="h-[min(56rem,calc(100dvh-2rem))]">
        <SheetHeader>
          <SheetTitle>{client ? "Edit client" : "Add client"}</SheetTitle>
          <SheetDescription>
            {client ? client.name : "Only the name is required. Contacts, agreements and documents open after you add the client."}
          </SheetDescription>
        </SheetHeader>
        {open && <ClientForm key={client?.id ?? "new"} client={client} onCancel={() => onOpenChange(false)} onSaved={onSaved} />}
      </SheetContent>
    </Sheet>
  );
}

function ClientForm({ client, onCancel, onSaved }: { client: Client | null; onCancel: () => void; onSaved: (client: Client) => void }) {
  const canApprove = useCan("clients", "approve");
  const formId = useId();
  const create = useCreateClient();
  const update = useUpdateClient();
  const save = client ? update : create;
  // The form's own checks (fee, sourcing fee, GSTIN, starting terms), by API property.
  const [problems, setProblems] = useState<ClientFormProblems>({});
  const { me, live, meIsOwner, serviceType, blocks, choices } = useClientFormFields(client, { errors: problems });
  const [tab, setTab] = useState<ClientFormTab>("company");

  const tabs = clientFormTabs(serviceType);
  const activeTab = tabs.includes(tab) ? tab : "company";
  const tabOf = (field: string) => tabOfField(field, serviceType);
  const locked = (t: ClientFormTab) => client === null && TABS_AFTER_FIRST_SAVE.includes(t);
  const errorTabs = new Set<ClientFormTab | null>([...tabsWithErrors(save.error, serviceType), ...Object.keys(problems).map(tabOf)]);

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formEl = event.currentTarget;
    // A required or out-of-range input may sit on a hidden tab: open that tab, then let the browser point at it.
    const invalid = formEl.querySelector<HTMLElement>("input:invalid, textarea:invalid");
    if (invalid) {
      const holder = invalid.closest<HTMLElement>("[data-client-tab]")?.dataset.clientTab;
      const at = tabs.find((t) => t === holder);
      if (at) setTab(at);
      window.setTimeout(() => formEl.reportValidity());
      return;
    }
    // One body builder for the sheet and the `/clients/new` wizard (T-2447, D-22447).
    const result = clientFormSave(formText(formEl), choices());
    if (!result.ok) {
      setProblems(result.problems);
      const first = firstProblemField(result.problems);
      if (first) setTab(tabOf(first) ?? "company");
      return;
    }
    setProblems({});
    const { body, feePaise } = result;
    const onSuccess = (saved: Client) => {
      // A Manager's new fee is not applied: the API holds it as a revision for approval (T-1040, D-954).
      const feeAsked = client !== null && !meIsOwner && saved.feePaise !== feePaise;
      toast.success(
        feeAsked
          ? `${saved.name} updated. The new fee is waiting for approval.`
          : client
            ? `${saved.name} updated.`
            : `${saved.name} added.`,
      );
      onSaved(saved);
    };
    // A refused field opens the first tab holding one, unless the open tab has one too.
    const onError = (error: unknown) => {
      const hit = tabsWithErrors(error, serviceType);
      if (hit.length > 0 && !hit.includes(activeTab)) setTab(hit[0] ?? "company");
    };
    if (client) update.mutate({ id: client.id, body }, { onSuccess, onError });
    else create.mutate(body, { onSuccess, onError });
  };

  const tabNote = (t: ClientFormTab) => {
    if (locked(t)) return "Add the client first. This tab opens once it is saved.";
    return null;
  };
  const canWrite = canWriteClients(me.role) && live?.archivedAt == null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Tabs value={activeTab} onValueChange={(v) => setTab(tabs.find((t) => t === v) ?? "company")} className="min-h-0 min-w-0 flex-1 gap-0">
        {/* The tab row stays in view while the fields scroll under it. On a narrow screen it scrolls sideways; its scrollbar is hidden so it never covers the tabs. */}
        <div className="shrink-0 px-5 pt-4">
          <TabsList aria-label="Client form sections" className="w-full justify-start overflow-x-auto [scrollbar-width:none]">
            {tabs.map((t) => (
              <TabsTrigger key={t} value={t} disabled={locked(t)} className="flex-none">
                {CLIENT_FORM_TAB_LABEL[t]}
                {errorTabs.has(t) && (
                  <>
                    <span aria-hidden className="size-1.5 rounded-full bg-danger" />
                    <span className="sr-only">, has errors</span>
                  </>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <SheetBody>
          <Form id={formId} error={save.error} noValidate onSubmit={onSubmit} className="grid grid-cols-[minmax(0,1fr)] gap-4">
            {/* Every tab's inputs stay mounted (hidden when not open), so one FormData holds the client and Save works from any tab. */}
            {tabs.map((t) => (
              <TabsContent key={t} value={t} forceMount hidden={activeTab !== t} data-client-tab={t} className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
                {tabNote(t) && <p className="text-sm text-muted-foreground sm:col-span-2">{tabNote(t)}</p>}
                {blocks
                  .filter(([field, node]) => node && tabOf(field) === t)
                  .map(([field, node]) => (
                    <div key={field} className={cn("min-w-0", !HALF_WIDTH.has(field) && "sm:col-span-2")}>
                      {node}
                    </div>
                  ))}
              </TabsContent>
            ))}
            <FormErrorNote />
          </Form>
          {/* The client's own sections write through their own routes, outside the client form (a form never nests a form). */}
          {live && activeTab === tabOf("commercial") && canReadClientCommercial(me.role) && <ClientCommercialTerms clientId={live.id} canWrite={canWrite} />}
          {live && activeTab === "contacts" && <ClientContacts clientId={live.id} canWrite={canWrite} />}
          {live && activeTab === "agreement" && canReadClientAgreements(me.role) && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
              <ClientAgreements clientId={live.id} canWrite={canWrite} />
              <ClientDocuments clientId={live.id} canWrite={canWrite} canSeeArchived={canManage(me.role)} />
            </div>
          )}
          {live && activeTab === "approval" && <ClientApproval client={live} canDecide={canApprove && live.archivedAt == null} />}
        </SheetBody>
      </Tabs>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {client ? "Close" : "Cancel"}
        </Button>
        <Button type="submit" form={formId} disabled={save.isPending}>
          {save.isPending ? "Saving…" : client ? "Save changes" : "Add client"}
        </Button>
      </SheetFooter>
    </div>
  );
}
