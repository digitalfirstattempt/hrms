"use client";

import { canManage } from "@fa/shared";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Form, FormErrorNote } from "@/components/patterns/form";
import { Button } from "@/components/ui/button";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCan } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { clientFormSave, firstProblemField, formText, withoutProblem, type ClientFormProblems } from "./client-body";
import { ClientAgreements } from "./client-agreements";
import { ClientApproval } from "./client-approval";
import { ClientCommercialTerms } from "./client-commercial-terms";
import { ClientContacts } from "./client-contacts";
import { ClientDocuments } from "./client-documents";
import { useClientFormFields } from "./client-form-fields";
import { CLIENT_FORM_TAB_LABEL, clientFormTabs, tabOfField, tabsWithErrors, type ClientFormTab } from "./client-form-tabs";
import { canWriteClients } from "./format";
import { useUpdateClient, type Client } from "./queries";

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

/**
 * Edit a client in a centered dialog, as tabs picked by the Client Type (T-2347, D-22347). Edit only (T-2447b): the
 * caller mounts it while a client is being edited, and a client is added through the `/clients/new` wizard (T-2447,
 * D-22447). Both share the fields (`useClientFormFields`) and the body builder (`clientFormSave`). Short fields sit two
 * to a row (`HALF_WIDTH`). Owner and Managers only.
 */
export function ClientFormSheet({
  client,
  onOpenChange,
  onSaved,
}: {
  client: Client;
  onOpenChange: (open: boolean) => void;
  onSaved: (client: Client) => void;
}) {
  return (
    <Sheet open onOpenChange={onOpenChange}>
      {/* A fixed height: the panel keeps its size and the tab row stays put when a shorter tab opens. */}
      <SheetContent size="xl" className="h-[min(56rem,calc(100dvh-2rem))]">
        <SheetHeader>
          <SheetTitle>Edit client</SheetTitle>
          <SheetDescription>{client.name}</SheetDescription>
        </SheetHeader>
        <ClientForm key={client.id} client={client} onCancel={() => onOpenChange(false)} onSaved={onSaved} />
      </SheetContent>
    </Sheet>
  );
}

function ClientForm({ client, onCancel, onSaved }: { client: Client; onCancel: () => void; onSaved: (client: Client) => void }) {
  const canApprove = useCan("clients", "approve");
  const seesCommercial = useCan("client_commercial", "view");
  const seesAgreements = useCan("client_agreements", "view");
  const seesDocuments = useCan("client_documents", "view");
  const seesContacts = useCan("client_contacts", "view");
  const formId = useId();
  const update = useUpdateClient();
  // The form's own checks (fee, sourcing fee, GSTIN, starting terms), by API property.
  const [problems, setProblems] = useState<ClientFormProblems>({});
  const { me, live: fresh, meIsOwner, serviceType, blocks, choices } = useClientFormFields(client, {
    errors: problems,
    onEdit: (field) => field && setProblems((shown) => withoutProblem(shown, field)),
  });
  const live = fresh ?? client;
  const [tab, setTab] = useState<ClientFormTab>("company");

  const tabs = clientFormTabs(serviceType);
  const activeTab = tabs.includes(tab) ? tab : "company";
  const tabOf = (field: string) => tabOfField(field, serviceType);
  const errorTabs = new Set<ClientFormTab | null>([...tabsWithErrors(update.error, serviceType), ...Object.keys(problems).map(tabOf)]);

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
    // One body builder for this sheet and the `/clients/new` wizard (T-2447, D-22447).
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
      const feeAsked = !meIsOwner && saved.feePaise !== feePaise;
      toast.success(feeAsked ? `${saved.name} updated. The new fee is waiting for approval.` : `${saved.name} updated.`);
      onSaved(saved);
    };
    // A refused field opens the first tab holding one, unless the open tab has one too.
    const onError = (error: unknown) => {
      const hit = tabsWithErrors(error, serviceType);
      if (hit.length > 0 && !hit.includes(activeTab)) setTab(hit[0] ?? "company");
    };
    update.mutate({ id: client.id, body }, { onSuccess, onError });
  };

  const canWrite = canWriteClients(me.role) && live.archivedAt === null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Tabs value={activeTab} onValueChange={(v) => setTab(tabs.find((t) => t === v) ?? "company")} className="min-h-0 min-w-0 flex-1 gap-0">
        {/* The tab row stays in view while the fields scroll under it. On a narrow screen it scrolls sideways; its scrollbar is hidden so it never covers the tabs. */}
        <div className="shrink-0 px-5 pt-4">
          <TabsList aria-label="Client form sections" className="w-full justify-start overflow-x-auto [scrollbar-width:none]">
            {tabs.map((t) => (
              <TabsTrigger key={t} value={t} className="flex-none">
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
          <Form id={formId} error={update.error} noValidate onSubmit={onSubmit} className="grid grid-cols-[minmax(0,1fr)] gap-4">
            {/* Every tab's inputs stay mounted (hidden when not open), so one FormData holds the client and Save works from any tab. */}
            {tabs.map((t) => (
              <TabsContent key={t} value={t} forceMount hidden={activeTab !== t} data-client-tab={t} className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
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
          {activeTab === tabOf("commercial") && seesCommercial && <ClientCommercialTerms clientId={live.id} canWrite={canWrite} />}
          {activeTab === "contacts" && seesContacts && <ClientContacts clientId={live.id} canWrite={canWrite} />}
          {activeTab === "agreement" && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
              {seesAgreements && <ClientAgreements clientId={live.id} canWrite={canWrite} />}
              {seesDocuments && <ClientDocuments clientId={live.id} canWrite={canWrite} canSeeArchived={canManage(me.role)} />}
            </div>
          )}
          {activeTab === "approval" && <ClientApproval client={live} canDecide={canApprove && live.archivedAt === null} />}
        </SheetBody>
      </Tabs>
      <SheetFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Close
        </Button>
        <Button type="submit" form={formId} disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save changes"}
        </Button>
      </SheetFooter>
    </div>
  );
}
