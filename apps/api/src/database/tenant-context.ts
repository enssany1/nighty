import { AsyncLocalStorage } from "node:async_hooks";
import type { NextFunction, Request, Response } from "express";

/**
 * Which rows the database lets the current work see (row-level security).
 * - "company": a signed-in customer request; the database shows only that company's rows.
 * - "system": sign-in, public pages, schedulers and start-up work; all rows.
 * Work started outside any request (timers, start-up) has no store and counts as "system".
 */
export interface TenantStore { mode: "company" | "system"; companyId: string | null }

const storage = new AsyncLocalStorage<TenantStore>();

export function currentTenant(): TenantStore { return storage.getStore() ?? { mode: "system", companyId: null }; }

/** Every HTTP request starts as system work; the roles guard narrows it to the caller's company once signed in. */
export function tenantMiddleware(_request: Request, _response: Response, next: NextFunction) {
  storage.run({ mode: "system", companyId: null }, next);
}

/** Narrows the rest of the current request to one company. */
export function restrictToCompany(companyId: string) {
  const store = storage.getStore();
  if (!store) return;
  store.mode = "company";
  store.companyId = companyId;
}

/** Runs installation-wide work (for example, checking that an email domain is not used by another company) from inside a customer request. */
// Prisma queries start only when awaited, so the work is awaited inside the context, not by the caller.
export function runAsSystem<T>(work: () => PromiseLike<T>): Promise<T> { return storage.run({ mode: "system", companyId: null }, async () => await work()); }

/** Runs work as one company's request would; used by tests and checks. */
export function runAsCompany<T>(companyId: string, work: () => PromiseLike<T>): Promise<T> { return storage.run({ mode: "company", companyId }, async () => await work()); }
