-- CreateIndex
CREATE INDEX "leave_requests_userId_status_startDate_endDate_idx" ON "leave_requests"("userId", "status", "startDate", "endDate");
