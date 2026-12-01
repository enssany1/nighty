-- Email addresses, team notification settings and the notification outbox (business edition, Phase 2).
ALTER TABLE "User" ADD COLUMN "email" VARCHAR(254);
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
ALTER TABLE "User" ADD CONSTRAINT "User_email_lowercase_check" CHECK ("email" IS NULL OR "email" = lower("email"));

CREATE TYPE "NotificationChannel" AS ENUM ('EMAIL', 'TEAMS');
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

CREATE TABLE "TeamNotificationSettings" (
  "teamId" UUID NOT NULL,
  "teamsWebhookSecret" TEXT,
  "teamsWebhookHint" VARCHAR(120),
  "teamsOnHandover" BOOLEAN NOT NULL DEFAULT true,
  "emailIncomingShift" BOOLEAN NOT NULL DEFAULT false,
  "emailLeads" BOOLEAN NOT NULL DEFAULT false,
  "digestEnabled" BOOLEAN NOT NULL DEFAULT false,
  "digestHour" INTEGER NOT NULL DEFAULT 7,
  "digestMinDays" INTEGER NOT NULL DEFAULT 2,
  "digestLastSentOn" DATE,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "TeamNotificationSettings_pkey" PRIMARY KEY ("teamId"),
  CONSTRAINT "TeamNotificationSettings_digest_check" CHECK ("digestHour" BETWEEN 0 AND 23 AND "digestMinDays" BETWEEN 1 AND 60)
);
ALTER TABLE "TeamNotificationSettings" ADD CONSTRAINT "TeamNotificationSettings_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Notification" (
  "id" UUID NOT NULL,
  "companyId" UUID NOT NULL,
  "teamId" UUID,
  "event" VARCHAR(60) NOT NULL,
  "channel" "NotificationChannel" NOT NULL,
  "recipient" VARCHAR(254) NOT NULL,
  "subject" VARCHAR(300) NOT NULL,
  "payload" JSONB NOT NULL,
  "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastError" VARCHAR(500),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sentAt" TIMESTAMPTZ(3),
  CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Notification_status_nextAttemptAt_idx" ON "Notification"("status", "nextAttemptAt");
CREATE INDEX "Notification_teamId_createdAt_idx" ON "Notification"("teamId", "createdAt");
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
