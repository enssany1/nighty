import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import { createHmac } from "node:crypto";
import pg from "pg";
import { PrismaClient } from "../generated/prisma/client";
import { TenantPool } from "./tenant-pool";

/** The role the application runs as. It owns nothing, so PostgreSQL's row-level security applies to it. */
export const APP_ROLE = "nighty_app";

function databaseUrl(): string {
  const value = process.env.DATABASE_URL?.trim();
  if (!value) throw new Error("DATABASE_URL is required");
  return value;
}

/** Derived from the owner's connection string, so every instance agrees on it and nothing extra has to be stored. */
export function appRolePassword(ownerUrl: string): string {
  return createHmac("sha256", ownerUrl).update(APP_ROLE).digest("base64url");
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private readonly pool: TenantPool;
  /** False only when the database refused to create the application role (see prepareAppRole). */
  rowLevelSecurity = true;

  constructor() {
    const ownerUrl = databaseUrl();
    // pg lets the connection string win over separate user and password fields, so the app role goes into the URL.
    const appUrl = new URL(ownerUrl);
    appUrl.username = APP_ROLE;
    appUrl.password = appRolePassword(ownerUrl);
    const pool = new TenantPool({
      connectionString: appUrl.toString(),
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
    });
    super({ adapter: new PrismaPg(pool) });
    this.pool = pool;
  }

  async onModuleInit(): Promise<void> {
    await this.prepareAppRole();
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
    await this.pool.end().catch(() => undefined);
  }

  /**
   * Creates or refreshes the application role with the owner's connection: login with the derived password,
   * data rights on every table, and nothing else. Runs after migrations at every start, so new tables are covered.
   * Without the right to create roles (some managed databases) Nighty keeps working as the owner, without
   * row-level security, and says so in the log.
   */
  private async prepareAppRole(): Promise<void> {
    const ownerUrl = databaseUrl();
    const owner = new pg.Client({ connectionString: ownerUrl, connectionTimeoutMillis: 5_000 });
    const password = appRolePassword(ownerUrl).replace(/'/g, "''");
    try {
      await owner.connect();
      await owner.query(`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN
          CREATE ROLE ${APP_ROLE} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${password}';
        ELSE
          ALTER ROLE ${APP_ROLE} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '${password}';
        END IF;
      EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
      END $$;`);
      await owner.query(`GRANT CONNECT ON DATABASE "${(await owner.query("SELECT current_database() AS name")).rows[0].name}" TO ${APP_ROLE}`);
      await owner.query(`GRANT USAGE ON SCHEMA public TO ${APP_ROLE}`);
      await owner.query(`GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA public TO ${APP_ROLE}`);
      await owner.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE}`);
      await owner.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${APP_ROLE}`);
    } catch (error) {
      this.logger.warn(`Row-level security is off: the database role ${APP_ROLE} could not be prepared (${error instanceof Error ? error.message : String(error)}). Nighty runs as the database owner.`);
      this.pool.options.connectionString = ownerUrl;
      this.rowLevelSecurity = false;
    } finally {
      await owner.end().catch(() => undefined);
    }
  }
}
