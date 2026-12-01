-- Company password rules, sign-in lockout and branding (business edition, Phase 2).
ALTER TABLE "User"
  ADD COLUMN "passwordChangedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lockedUntil" TIMESTAMPTZ(3);

CREATE TABLE "PasswordHistory" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PasswordHistory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PasswordHistory_userId_createdAt_idx" ON "PasswordHistory"("userId", "createdAt");
ALTER TABLE "PasswordHistory" ADD CONSTRAINT "PasswordHistory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CompanyBranding" (
  "companyId" UUID NOT NULL,
  "accentColor" VARCHAR(7),
  "logoMimeType" VARCHAR(40),
  "logo" BYTEA,
  "logoSha256" CHAR(64),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "CompanyBranding_pkey" PRIMARY KEY ("companyId"),
  CONSTRAINT "CompanyBranding_accentColor_check" CHECK ("accentColor" IS NULL OR "accentColor" ~ '^#[0-9a-f]{6}$'),
  CONSTRAINT "CompanyBranding_logo_check" CHECK (("logo" IS NULL) = ("logoMimeType" IS NULL) AND ("logo" IS NULL OR octet_length("logo") <= 262144))
);
ALTER TABLE "CompanyBranding" ADD CONSTRAINT "CompanyBranding_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
