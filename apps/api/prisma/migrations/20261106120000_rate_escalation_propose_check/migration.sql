-- T-908 (D-363): the first day a revision may be proposed is never after the escalation day.
ALTER TABLE "client_rate_escalations"
  ADD CONSTRAINT "client_rate_escalations_propose_from" CHECK ("proposeFrom" <= "nextOn");
