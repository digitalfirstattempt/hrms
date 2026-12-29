"use client";

import { CLIENT_CONTACT_FUNCTION_LABEL } from "@fa/shared";
import { Archive, Mail, Pencil, Phone, Plus, Star } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Pager } from "@/components/patterns/pager";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/errors";
import { useClampPage } from "@/lib/pagination";
import { useCan } from "@/lib/permissions";
import { ArchiveDialog } from "@/components/patterns/archive-dialog";
import { LoadError } from "@/components/patterns/load-error";
import { ContactForm } from "./contact-form";
import { EscalationMatrix } from "./escalation-matrix";
import { useArchiveContact, useClientContacts, useUpdateContact, type ClientContact } from "./queries";

/** A client's active contacts, server-paginated. Add, edit, make primary and archive when `canWrite`. */
export function ClientContacts({ clientId, canWrite }: { clientId: string; canWrite: boolean }) {
  const canAdd = useCan("client_contacts", "create") && canWrite;
  const canEdit = useCan("client_contacts", "edit") && canWrite;
  const canArchive = useCan("client_contacts", "delete") && canWrite;
  const [page, setPage] = useState(1);
  // `"new"` = the add form; a contact = that contact's edit form, shown in place of its row.
  const [editing, setEditing] = useState<ClientContact | "new" | null>(null);
  const [archiving, setArchiving] = useState<ClientContact | null>(null);
  const { data, isPending, error } = useClientContacts(clientId, page);
  useClampPage(data, setPage);
  const update = useUpdateContact(clientId);
  const archive = useArchiveContact(clientId);

  const makePrimary = (contact: ClientContact) => {
    update.mutate(
      { id: contact.id, body: { isPrimary: true } },
      {
        onSuccess: (saved) => toast.success(`${saved.name} is now the primary contact.`),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  const onArchive = () => {
    if (!archiving) return;
    archive.mutate(archiving.id, {
      onSuccess: (saved) => {
        toast.success(`${saved.name} archived.`);
        setArchiving(null);
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  return (
    <section aria-labelledby="client-contacts" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="client-contacts" className="text-overline text-muted-foreground uppercase">
          Contacts
        </h3>
        {canAdd && editing !== "new" && (
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing("new")}>
            <Plus /> Add contact
          </Button>
        )}
      </div>
      {editing === "new" && <ContactForm clientId={clientId} contact={null} onDone={() => setEditing(null)} />}
      <EscalationMatrix clientId={clientId} />
      {error ? (
        <LoadError error={error} compact />
      ) : isPending ? (
        <Skeleton className="h-16" />
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          {canAdd ? "No contacts yet. Add the person you speak to at this client." : "No contacts yet."}
        </p>
      ) : (
        <>
          <ul className="grid gap-2">
            {data.items.map((contact) =>
              editing !== "new" && editing?.id === contact.id ? (
                <li key={contact.id}>
                  <ContactForm clientId={clientId} contact={contact} onDone={() => setEditing(null)} />
                </li>
              ) : (
                <li key={contact.id} className="flex flex-col gap-2 rounded-xl border bg-card p-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 text-sm">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {contact.name}
                      {contact.isPrimary && <StatusBadge tone="primary">Primary</StatusBadge>}
                      <StatusBadge>{`${CLIENT_CONTACT_FUNCTION_LABEL[contact.function]} · L${contact.escalationLevel}`}</StatusBadge>
                    </p>
                    {contact.designation && <p className="text-xs text-muted-foreground">{contact.designation}</p>}
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                      {contact.phone && (
                        <a href={`tel:${contact.phone}`} className="inline-flex items-center gap-1 hover:underline">
                          <Phone className="size-3.5 text-muted-foreground" />
                          {contact.phone}
                        </a>
                      )}
                      {contact.email && (
                        <a href={`mailto:${contact.email}`} className="inline-flex min-w-0 items-center gap-1 break-all hover:underline">
                          <Mail className="size-3.5 shrink-0 text-muted-foreground" />
                          {contact.email}
                        </a>
                      )}
                    </div>
                  </div>
                  {(canEdit || canArchive) && (
                    <div className="flex shrink-0 gap-1">
                      {canEdit && !contact.isPrimary && (
                        <Button type="button" variant="ghost" size="sm" disabled={update.isPending} onClick={() => makePrimary(contact)}>
                          <Star /> Make primary
                        </Button>
                      )}
                      {canEdit && (
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit ${contact.name}`} onClick={() => setEditing(contact)}>
                          <Pencil />
                        </Button>
                      )}
                      {canArchive && (
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Archive ${contact.name}`} onClick={() => setArchiving(contact)}>
                          <Archive />
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              ),
            )}
          </ul>
          {data.total > data.pageSize && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
        </>
      )}
      <ArchiveDialog
        open={archiving !== null}
        onOpenChange={(open) => !open && setArchiving(null)}
        title={archiving ? `Archive ${archiving.name}?` : "Archive this contact?"}
        description={
          archiving?.isPrimary
            ? "They leave this client's contacts and the client will have no primary contact until you pick one."
            : "They leave this client's contacts."
        }
        confirmLabel="Archive contact"
        pending={archive.isPending}
        onConfirm={onArchive}
      />
    </section>
  );
}
