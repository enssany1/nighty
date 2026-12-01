-- Single sign-on per company (OpenID Connect: Microsoft Entra ID, Google, others).
CREATE TYPE "SsoProvider" AS ENUM ('ENTRA', 'GOOGLE', 'OIDC');

CREATE TABLE "CompanySso" (
  "companyId" UUID NOT NULL,
  "provider" "SsoProvider" NOT NULL,
  "issuer" VARCHAR(500) NOT NULL,
  "clientId" VARCHAR(500) NOT NULL,
  "clientSecretSealed" TEXT NOT NULL,
  "emailDomains" TEXT[] NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "ssoOnly" BOOLEAN NOT NULL DEFAULT false,
  "autoCreateUsers" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "CompanySso_pkey" PRIMARY KEY ("companyId")
);
ALTER TABLE "CompanySso" ADD CONSTRAINT "CompanySso_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- An email domain can belong to only one company's enabled connection.
CREATE INDEX "CompanySso_emailDomains_idx" ON "CompanySso" USING GIN ("emailDomains");

CREATE TABLE "SsoLoginState" (
  "state" VARCHAR(64) NOT NULL,
  "companyId" UUID NOT NULL,
  "nonce" VARCHAR(64) NOT NULL,
  "codeVerifier" VARCHAR(128) NOT NULL,
  "loginHint" VARCHAR(254),
  "testOnly" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "SsoLoginState_pkey" PRIMARY KEY ("state")
);
CREATE INDEX "SsoLoginState_expiresAt_idx" ON "SsoLoginState"("expiresAt");
