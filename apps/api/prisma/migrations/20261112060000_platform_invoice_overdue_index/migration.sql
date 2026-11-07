-- CreateIndex
CREATE INDEX "platform_invoices_agencyId_status_dueDate_idx" ON "platform_invoices"("agencyId", "status", "dueDate");
