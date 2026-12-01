import pg from "pg";
import { currentTenant } from "./tenant-context";

const APPLY = "SELECT set_config('nighty.company_id', $1, false), set_config('nighty.bypass', $2, false)";

/**
 * A connection pool that tells PostgreSQL, every time a connection is handed out, which company the current work
 * belongs to. Row-level security policies use it. Both settings are written on every checkout, so nothing carries
 * over from the previous user of the connection.
 */
export class TenantPool extends pg.Pool {
  // The Prisma adapter uses connect() for transactions and query() for single statements.
  override connect(): Promise<pg.PoolClient>;
  override connect(callback: (err: Error | undefined, client: pg.PoolClient | undefined, done: (release?: unknown) => void) => void): void;
  override connect(callback?: (err: Error | undefined, client: pg.PoolClient | undefined, done: (release?: unknown) => void) => void): Promise<pg.PoolClient> | void {
    if (callback) return super.connect(callback as never);
    const tenant = currentTenant();
    return super.connect().then(async (client) => {
      try {
        await client.query(APPLY, [tenant.mode === "company" ? (tenant.companyId ?? "") : "", tenant.mode === "company" ? "off" : "on"]);
        return client;
      } catch (error) {
        client.release(error as Error);
        throw error;
      }
    });
  }

  override query(...args: unknown[]): never {
    const run = async () => {
      const client = await this.connect();
      try {
        return await (client.query as (...input: unknown[]) => Promise<unknown>)(...args);
      } finally {
        client.release();
      }
    };
    return run() as never;
  }
}
