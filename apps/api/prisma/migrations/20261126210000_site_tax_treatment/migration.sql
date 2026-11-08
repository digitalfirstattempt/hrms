-- CreateEnum
CREATE TYPE "SiteTaxTreatment" AS ENUM ('STANDARD', 'EXEMPT', 'ZERO_RATED', 'SEZ', 'REVERSE_CHARGE');

-- AlterTable
ALTER TABLE "client_billing_sites" ADD COLUMN     "taxTreatment" "SiteTaxTreatment" NOT NULL DEFAULT 'STANDARD';

-- AlterTable
ALTER TABLE "client_site_billing_changes" ADD COLUMN     "fromTaxTreatment" "SiteTaxTreatment",
ADD COLUMN     "toTaxTreatment" "SiteTaxTreatment";

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "taxTreatment" "SiteTaxTreatment" NOT NULL DEFAULT 'STANDARD';
