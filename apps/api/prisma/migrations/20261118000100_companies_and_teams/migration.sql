-- Nighty Business: companies, teams and team memberships.
-- Existing single-team data moves into one company with one team, so an upgrade loses nothing.

CREATE TYPE "TeamRole" AS ENUM ('LEAD', 'MEMBER', 'VIEWER');
CREATE TYPE "CompanyStatus" AS ENUM ('ACTIVE', 'SUSPENDED');
CREATE TYPE "DayRolloverMode" AS ENUM ('AUTOMATIC', 'MANUAL');

CREATE TABLE "Company" (
    "id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "status" "CompanyStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Team" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Muscat',
    "dayRollover" "DayRolloverMode" NOT NULL DEFAULT 'AUTOMATIC',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "Team_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "TeamMembership" (
    "teamId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "TeamRole" NOT NULL DEFAULT 'MEMBER',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TeamMembership_pkey" PRIMARY KEY ("teamId","userId")
);

ALTER TABLE "AuditEvent" ADD COLUMN "companyId" UUID;
ALTER TABLE "OperationalDay" ADD COLUMN "teamId" UUID;
ALTER TABLE "Session" ADD COLUMN "activeTeamId" UUID;
ALTER TABLE "ShiftDefinition" ADD COLUMN "teamId" UUID;
ALTER TABLE "Tag" ADD COLUMN "teamId" UUID;
ALTER TABLE "User" ADD COLUMN "companyId" UUID;

-- Backfill an existing installation (an empty database is set up later by the bootstrap).
DO $$
DECLARE
  company_id UUID := gen_random_uuid();
  team_id UUID := gen_random_uuid();
  zone TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM "User") OR EXISTS (SELECT 1 FROM "ShiftDefinition") OR EXISTS (SELECT 1 FROM "OperationalDay") OR EXISTS (SELECT 1 FROM "Tag") THEN
    SELECT CASE WHEN jsonb_typeof(value) = 'string' THEN value #>> '{}' END INTO zone FROM "AppSetting" WHERE key = 'timezone';
    INSERT INTO "Company" ("id", "name", "updatedAt") VALUES (company_id, 'My company', CURRENT_TIMESTAMP);
    INSERT INTO "Team" ("id", "companyId", "name", "timezone", "updatedAt") VALUES (team_id, company_id, 'Operations', COALESCE(NULLIF(zone, ''), 'Asia/Muscat'), CURRENT_TIMESTAMP);
    UPDATE "User" SET "companyId" = company_id;
    UPDATE "ShiftDefinition" SET "teamId" = team_id;
    UPDATE "OperationalDay" SET "teamId" = team_id;
    UPDATE "Tag" SET "teamId" = team_id;
    UPDATE "AuditEvent" SET "companyId" = company_id WHERE "actorUserId" IS NULL;
    -- Administrators lead the team; everyone else is a member.
    INSERT INTO "TeamMembership" ("teamId", "userId", "role")
      SELECT team_id, "id", CASE WHEN "role" = 'ADMIN' THEN 'LEAD'::"TeamRole" ELSE 'MEMBER'::"TeamRole" END FROM "User";
    -- The longest-standing active administrator becomes the company owner.
    UPDATE "User" SET "role" = 'OWNER' WHERE "id" = (
      SELECT "id" FROM "User" WHERE "role" = 'ADMIN' AND "status" = 'ACTIVE' ORDER BY "createdAt" ASC, "id" ASC LIMIT 1
    );
  END IF;
END $$;

ALTER TABLE "OperationalDay" ALTER COLUMN "teamId" SET NOT NULL;
ALTER TABLE "ShiftDefinition" ALTER COLUMN "teamId" SET NOT NULL;
ALTER TABLE "Tag" ALTER COLUMN "teamId" SET NOT NULL;
ALTER TABLE "User" ALTER COLUMN "companyId" SET NOT NULL;

DROP INDEX "OperationalDay_operationalDate_key";
DROP INDEX "ShiftDefinition_name_key";
DROP INDEX "ShiftDefinition_position_key";
DROP INDEX "Tag_name_key";
DROP INDEX "Tag_position_key";

CREATE UNIQUE INDEX "Team_companyId_name_key" ON "Team"("companyId", "name");
CREATE INDEX "TeamMembership_userId_idx" ON "TeamMembership"("userId");
CREATE UNIQUE INDEX "OperationalDay_teamId_operationalDate_key" ON "OperationalDay"("teamId", "operationalDate");
CREATE UNIQUE INDEX "ShiftDefinition_teamId_name_key" ON "ShiftDefinition"("teamId", "name");
CREATE UNIQUE INDEX "ShiftDefinition_teamId_position_key" ON "ShiftDefinition"("teamId", "position");
CREATE UNIQUE INDEX "Tag_teamId_name_key" ON "Tag"("teamId", "name");
CREATE UNIQUE INDEX "Tag_teamId_position_key" ON "Tag"("teamId", "position");

ALTER TABLE "Team" ADD CONSTRAINT "Team_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TeamMembership" ADD CONSTRAINT "TeamMembership_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TeamMembership" ADD CONSTRAINT "TeamMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "User" ADD CONSTRAINT "User_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Session" ADD CONSTRAINT "Session_activeTeamId_fkey" FOREIGN KEY ("activeTeamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ShiftDefinition" ADD CONSTRAINT "ShiftDefinition_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OperationalDay" ADD CONSTRAINT "OperationalDay_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Tag" ADD CONSTRAINT "Tag_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
