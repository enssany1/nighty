-- Open-source edition (1 December 2026): the paid hosted-service and licensing parts are removed.
-- Plans, invoices, provider administrators, licence keys and the company deletion grace period go away.
DROP FUNCTION IF EXISTS nighty_active_users();
DELETE FROM "AppSetting" WHERE key IN ('licence', 'provider:billing');

DROP TABLE "Invoice";
DROP TYPE "InvoiceStatus";

ALTER TABLE "Company" DROP CONSTRAINT "Company_planId_fkey";
ALTER TABLE "Company"
  DROP COLUMN "planId",
  DROP COLUMN "paidUntil",
  DROP COLUMN "billingEmail",
  DROP COLUMN "billingNotes",
  DROP COLUMN "suspendedAt",
  DROP COLUMN "suspendedReason",
  DROP COLUMN "deletionRequestedAt",
  DROP COLUMN "deletionScheduledFor",
  DROP COLUMN "deletionRequestedById";
DROP TABLE "Plan";

ALTER TABLE "User" DROP COLUMN "providerAdmin";

-- A company waiting to be deleted becomes an ordinary active company again.
UPDATE "Company" SET status = 'ACTIVE' WHERE status = 'PENDING_DELETION';
ALTER TABLE "Company" ALTER COLUMN status DROP DEFAULT;
ALTER TYPE "CompanyStatus" RENAME TO "CompanyStatus_old";
CREATE TYPE "CompanyStatus" AS ENUM ('ACTIVE', 'SUSPENDED');
ALTER TABLE "Company" ALTER COLUMN status TYPE "CompanyStatus" USING status::text::"CompanyStatus";
ALTER TABLE "Company" ALTER COLUMN status SET DEFAULT 'ACTIVE';
DROP TYPE "CompanyStatus_old";
