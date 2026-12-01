-- Row-level security: a second wall between companies inside PostgreSQL itself.
-- The application connects as the role nighty_app (created at start-up; it owns no tables), so these policies apply
-- to it. Each time it takes a connection it sets:
--   nighty.company_id  the signed-in customer's company, or empty
--   nighty.bypass      'on' for system work (sign-in, provider console, schedulers), 'off' for customer requests
-- A connection that sets neither sees nothing. The table owner (migrations, backups, server scripts) is not affected.

CREATE FUNCTION nighty_bypass() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('nighty.bypass', true), 'off') = 'on'
$$;

CREATE FUNCTION nighty_company() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('nighty.company_id', true), '')::uuid
$$;

-- Rows that carry the company directly.
ALTER TABLE "Company" ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_tenant ON "Company" USING (nighty_bypass() OR id = nighty_company()) WITH CHECK (nighty_bypass() OR id = nighty_company());

ALTER TABLE "Team" ENABLE ROW LEVEL SECURITY;
CREATE POLICY team_tenant ON "Team" USING (nighty_bypass() OR "companyId" = nighty_company()) WITH CHECK (nighty_bypass() OR "companyId" = nighty_company());

ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
CREATE POLICY user_tenant ON "User" USING (nighty_bypass() OR "companyId" = nighty_company()) WITH CHECK (nighty_bypass() OR "companyId" = nighty_company());

ALTER TABLE "CompanyBranding" ENABLE ROW LEVEL SECURITY;
CREATE POLICY branding_tenant ON "CompanyBranding" USING (nighty_bypass() OR "companyId" = nighty_company()) WITH CHECK (nighty_bypass() OR "companyId" = nighty_company());

ALTER TABLE "CompanySso" ENABLE ROW LEVEL SECURITY;
CREATE POLICY sso_tenant ON "CompanySso" USING (nighty_bypass() OR "companyId" = nighty_company()) WITH CHECK (nighty_bypass() OR "companyId" = nighty_company());

ALTER TABLE "SsoLoginState" ENABLE ROW LEVEL SECURITY;
CREATE POLICY sso_state_tenant ON "SsoLoginState" USING (nighty_bypass() OR "companyId" = nighty_company()) WITH CHECK (nighty_bypass() OR "companyId" = nighty_company());

ALTER TABLE "Invoice" ENABLE ROW LEVEL SECURITY;
CREATE POLICY invoice_tenant ON "Invoice" USING (nighty_bypass() OR "companyId" = nighty_company()) WITH CHECK (nighty_bypass() OR "companyId" = nighty_company());

ALTER TABLE "Notification" ENABLE ROW LEVEL SECURITY;
CREATE POLICY notification_tenant ON "Notification" USING (nighty_bypass() OR "companyId" = nighty_company()) WITH CHECK (nighty_bypass() OR "companyId" = nighty_company());

-- Rows that belong to a team: visible when their team is (the Team policy above decides).
ALTER TABLE "TeamMembership" ENABLE ROW LEVEL SECURITY;
CREATE POLICY membership_tenant ON "TeamMembership" USING (nighty_bypass() OR EXISTS (SELECT 1 FROM "Team" t WHERE t.id = "teamId")) WITH CHECK (nighty_bypass() OR EXISTS (SELECT 1 FROM "Team" t WHERE t.id = "teamId"));

ALTER TABLE "ShiftDefinition" ENABLE ROW LEVEL SECURITY;
CREATE POLICY shift_definition_tenant ON "ShiftDefinition" USING (nighty_bypass() OR EXISTS (SELECT 1 FROM "Team" t WHERE t.id = "teamId")) WITH CHECK (nighty_bypass() OR EXISTS (SELECT 1 FROM "Team" t WHERE t.id = "teamId"));

ALTER TABLE "OperationalDay" ENABLE ROW LEVEL SECURITY;
CREATE POLICY operational_day_tenant ON "OperationalDay" USING (nighty_bypass() OR EXISTS (SELECT 1 FROM "Team" t WHERE t.id = "teamId")) WITH CHECK (nighty_bypass() OR EXISTS (SELECT 1 FROM "Team" t WHERE t.id = "teamId"));

ALTER TABLE "Tag" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tag_tenant ON "Tag" USING (nighty_bypass() OR EXISTS (SELECT 1 FROM "Team" t WHERE t.id = "teamId")) WITH CHECK (nighty_bypass() OR EXISTS (SELECT 1 FROM "Team" t WHERE t.id = "teamId"));

ALTER TABLE "TeamNotificationSettings" ENABLE ROW LEVEL SECURITY;
CREATE POLICY team_notification_tenant ON "TeamNotificationSettings" USING (nighty_bypass() OR EXISTS (SELECT 1 FROM "Team" t WHERE t.id = "teamId")) WITH CHECK (nighty_bypass() OR EXISTS (SELECT 1 FROM "Team" t WHERE t.id = "teamId"));

-- One level further down: shifts of a day, entries of a shift, posts of a Tag, files of a person, sessions of a person.
ALTER TABLE "ShiftInstance" ENABLE ROW LEVEL SECURITY;
CREATE POLICY shift_instance_tenant ON "ShiftInstance" USING (nighty_bypass() OR EXISTS (SELECT 1 FROM "OperationalDay" d WHERE d.id = "operationalDayId")) WITH CHECK (nighty_bypass() OR EXISTS (SELECT 1 FROM "OperationalDay" d WHERE d.id = "operationalDayId"));

ALTER TABLE "Entry" ENABLE ROW LEVEL SECURITY;
CREATE POLICY entry_tenant ON "Entry" USING (nighty_bypass() OR EXISTS (SELECT 1 FROM "ShiftInstance" s WHERE s.id = "shiftInstanceId")) WITH CHECK (nighty_bypass() OR EXISTS (SELECT 1 FROM "ShiftInstance" s WHERE s.id = "shiftInstanceId"));

ALTER TABLE "TagPost" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tag_post_tenant ON "TagPost" USING (nighty_bypass() OR EXISTS (SELECT 1 FROM "Tag" g WHERE g.id = "tagId")) WITH CHECK (nighty_bypass() OR EXISTS (SELECT 1 FROM "Tag" g WHERE g.id = "tagId"));

ALTER TABLE "Attachment" ENABLE ROW LEVEL SECURITY;
CREATE POLICY attachment_tenant ON "Attachment" USING (nighty_bypass() OR EXISTS (SELECT 1 FROM "User" u WHERE u.id = "uploadedById")) WITH CHECK (nighty_bypass() OR EXISTS (SELECT 1 FROM "User" u WHERE u.id = "uploadedById"));

ALTER TABLE "Session" ENABLE ROW LEVEL SECURITY;
CREATE POLICY session_tenant ON "Session" USING (nighty_bypass() OR EXISTS (SELECT 1 FROM "User" u WHERE u.id = "userId")) WITH CHECK (nighty_bypass() OR EXISTS (SELECT 1 FROM "User" u WHERE u.id = "userId"));

-- Settings: shared ones (password policy defaults, the provider's invoice details) are readable by every company;
-- company settings are stored under company:<id>: and only that company sees them.
ALTER TABLE "AppSetting" ENABLE ROW LEVEL SECURITY;
CREATE POLICY setting_tenant ON "AppSetting"
  USING (nighty_bypass() OR key NOT LIKE 'company:%' OR key LIKE 'company:' || nighty_company()::text || ':%')
  WITH CHECK (nighty_bypass() OR key LIKE 'company:' || nighty_company()::text || ':%');

-- The licence counts active people across the whole installation, even from inside a customer request.
CREATE FUNCTION nighty_active_users() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::int FROM "User" WHERE status = 'ACTIVE'
$$;
