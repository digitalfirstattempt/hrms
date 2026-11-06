-- T-1180 (D-440): each person's UAN and ESIC number, encrypted like Aadhaar, PAN and the bank account.
ALTER TYPE "EmployeeIdentityField" ADD VALUE 'UAN';
ALTER TYPE "EmployeeIdentityField" ADD VALUE 'ESIC_NUMBER';

ALTER TABLE "employee_identities" ADD COLUMN "uanCipher" TEXT,
ADD COLUMN "esicNumberCipher" TEXT;
