-- Phase 3: hosted-service operations. Plans with limits, manual invoices, provider administrators,
-- suspension details and the 14-day company deletion grace period.
ALTER TYPE "CompanyStatus" ADD VALUE 'PENDING_DELETION';
CREATE TYPE "InvoiceStatus" AS ENUM ('ISSUED', 'PAID', 'VOID');

CREATE TABLE "Plan" (
  "id" UUID NOT NULL,
  "name" VARCHAR(80) NOT NULL,
  "maxTeams" INTEGER,
  "maxUsers" INTEGER,
  "maxStorageMb" INTEGER,
  "monthlyPrice" INTEGER NOT NULL DEFAULT 0,
  "currency" CHAR(3) NOT NULL DEFAULT 'OMR',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Plan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Plan_limits_check" CHECK (("maxTeams" IS NULL OR "maxTeams" > 0) AND ("maxUsers" IS NULL OR "maxUsers" > 0) AND ("maxStorageMb" IS NULL OR "maxStorageMb" > 0) AND "monthlyPrice" >= 0)
);
CREATE UNIQUE INDEX "Plan_name_key" ON "Plan"("name");

ALTER TABLE "Company"
  ADD COLUMN "planId" UUID,
  ADD COLUMN "paidUntil" DATE,
  ADD COLUMN "billingEmail" VARCHAR(254),
  ADD COLUMN "billingNotes" VARCHAR(2000),
  ADD COLUMN "suspendedAt" TIMESTAMPTZ(3),
  ADD COLUMN "suspendedReason" VARCHAR(500),
  ADD COLUMN "deletionRequestedAt" TIMESTAMPTZ(3),
  ADD COLUMN "deletionScheduledFor" TIMESTAMPTZ(3),
  ADD COLUMN "deletionRequestedById" UUID;
ALTER TABLE "Company" ADD CONSTRAINT "Company_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "User" ADD COLUMN "providerAdmin" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "Invoice" (
  "id" UUID NOT NULL,
  "number" VARCHAR(40) NOT NULL,
  "companyId" UUID NOT NULL,
  "periodStart" DATE NOT NULL,
  "periodEnd" DATE NOT NULL,
  "amount" INTEGER NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'OMR',
  "description" VARCHAR(500) NOT NULL,
  "status" "InvoiceStatus" NOT NULL DEFAULT 'ISSUED',
  "issuedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "dueDate" DATE NOT NULL,
  "paidAt" TIMESTAMPTZ(3),
  "notes" VARCHAR(1000),
  CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Invoice_period_check" CHECK ("periodEnd" >= "periodStart" AND "amount" >= 0)
);
CREATE UNIQUE INDEX "Invoice_number_key" ON "Invoice"("number");
CREATE INDEX "Invoice_companyId_issuedAt_idx" ON "Invoice"("companyId", "issuedAt");
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
