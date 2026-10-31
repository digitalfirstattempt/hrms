-- AlterTable
ALTER TABLE "client_changes" ADD COLUMN     "fromContractEndsOn" DATE,
ADD COLUMN     "fromContractStartsOn" DATE,
ADD COLUMN     "toContractEndsOn" DATE,
ADD COLUMN     "toContractStartsOn" DATE;

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "contractEndsOn" DATE,
ADD COLUMN     "contractStartsOn" DATE;

-- The end of a contract is never before its start (T-773, D-113).
ALTER TABLE "clients" ADD CONSTRAINT "clients_contract_dates_ordered" CHECK ("contractStartsOn" IS NULL OR "contractEndsOn" IS NULL OR "contractEndsOn" >= "contractStartsOn");
