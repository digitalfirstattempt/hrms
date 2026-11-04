"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { IntegrationSecret } from "./integration-queries";

/** Shows a signing secret once (T-872, D-303). It is not kept: closing this dialog is the last time anyone can read it. */
export function IntegrationSecretDialog({ integration, onClose }: { integration: IntegrationSecret | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!integration) return;
    await navigator.clipboard.writeText(integration.secret);
    setCopied(true);
  };
  return (
    <Dialog
      open={integration !== null}
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Signing secret for {integration?.name}</DialogTitle>
          <DialogDescription>Copy it now. It is not shown again. The receiver uses it to check the X-FA-Signature header: HMAC-SHA256 of the timestamp, a dot and the raw body.</DialogDescription>
        </DialogHeader>
        <code className="block break-all rounded-lg border bg-muted px-3 py-2 font-mono text-sm" data-testid="integration-secret">
          {integration?.secret}
        </code>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => void copy()}>
            {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
          </Button>
          <Button type="button" onClick={onClose}>
            I have saved it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
