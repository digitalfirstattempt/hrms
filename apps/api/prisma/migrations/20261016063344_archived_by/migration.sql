-- AlterTable
ALTER TABLE "client_contacts" ADD COLUMN     "archivedById" TEXT;

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "archivedById" TEXT;

-- AlterTable
ALTER TABLE "requirements" ADD COLUMN     "archivedById" TEXT;

-- CreateIndex
CREATE INDEX "client_contacts_archivedById_idx" ON "client_contacts"("archivedById");

-- CreateIndex
CREATE INDEX "clients_archivedById_idx" ON "clients"("archivedById");

-- CreateIndex
CREATE INDEX "requirements_archivedById_idx" ON "requirements"("archivedById");

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_contacts" ADD CONSTRAINT "client_contacts_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "requirements" ADD CONSTRAINT "requirements_archivedById_fkey" FOREIGN KEY ("archivedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
