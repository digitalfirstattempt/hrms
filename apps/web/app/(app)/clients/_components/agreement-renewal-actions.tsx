"use client";

import { RefreshCw, XCircle } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { MarkRenewalDialog, type MarkTarget } from "./mark-renewal-dialog";
import { RenewAgreementDialog } from "./renew-agreement-dialog";
import type { ClientAgreement } from "./renewal-queries";

/**
 * Renew, "Not renewing" and (after the expiry day) "Lapsed" for one agreement (T-908, D-364), in the
 * client sheet and the renewal list. Only for Owner and Manager; the API checks who and which agreement.
 * A terminated agreement has nothing to renew.
 */
export function AgreementRenewalActions({ clientId, agreement }: { clientId: string; agreement: ClientAgreement }) {
  const [renewing, setRenewing] = useState(false);
  const [marking, setMarking] = useState<MarkTarget | null>(null);
  if (agreement.status === "TERMINATED") return null;
  const target = (status: MarkTarget["status"]): MarkTarget => ({ id: agreement.id, title: agreement.title, status });
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setRenewing(true)}>
          <RefreshCw /> Renew
        </Button>
        {agreement.renewalStatus !== "NOT_RENEWING" && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setMarking(target("NOT_RENEWING"))}>
            <XCircle /> Not renewing
          </Button>
        )}
        {agreement.expiry.state === "EXPIRED" && agreement.renewalStatus !== "LAPSED" && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setMarking(target("LAPSED"))}>
            Mark lapsed
          </Button>
        )}
      </div>
      <RenewAgreementDialog clientId={clientId} agreement={renewing ? agreement : null} onClose={() => setRenewing(false)} />
      <MarkRenewalDialog clientId={clientId} target={marking} onClose={() => setMarking(null)} />
    </>
  );
}
