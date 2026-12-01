-- One active shift per team, instead of one for the whole installation.
-- "teamId" is copied from the shift's operational day by a trigger, so every insert path
-- (API, seed, bootstrap, raw SQL) fills it without knowing about it. It is deliberately not
-- in schema.prisma: application code reaches the team through "operationalDay".
ALTER TABLE "ShiftInstance" ADD COLUMN "teamId" UUID;

UPDATE "ShiftInstance" AS s
SET "teamId" = d."teamId"
FROM "OperationalDay" AS d
WHERE d."id" = s."operationalDayId";

ALTER TABLE "ShiftInstance" ALTER COLUMN "teamId" SET NOT NULL;

CREATE FUNCTION "ShiftInstance_set_team"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT d."teamId" INTO NEW."teamId" FROM "OperationalDay" AS d WHERE d."id" = NEW."operationalDayId";
  RETURN NEW;
END;
$$;

CREATE TRIGGER "ShiftInstance_set_team"
  BEFORE INSERT OR UPDATE OF "operationalDayId", "teamId" ON "ShiftInstance"
  FOR EACH ROW EXECUTE FUNCTION "ShiftInstance_set_team"();

DROP INDEX "ShiftInstance_single_active_key";

CREATE UNIQUE INDEX "ShiftInstance_single_active_key"
  ON "ShiftInstance" ("teamId")
  WHERE "status" = 'ACTIVE';
