import { randomBytes } from "node:crypto";
import type { SecurityPolicy } from "../settings/settings.service";

/** Why a proposed password breaks the company's rules, in words a person can act on. Empty when it is acceptable. */
export function passwordProblems(password: string, policy: Pick<SecurityPolicy, "passwordMinLength" | "passwordRequireMix">, person: { username?: string; displayName?: string } = {}): string[] {
  const problems: string[] = [];
  if ([...password].length < policy.passwordMinLength) problems.push(`Use at least ${policy.passwordMinLength} characters.`);
  if (policy.passwordRequireMix) {
    const missing = [
      /\p{Ll}/u.test(password) ? null : "a lowercase letter",
      /\p{Lu}/u.test(password) ? null : "an uppercase letter",
      /\p{Nd}/u.test(password) ? null : "a digit",
      /[^\p{L}\p{Nd}\s]/u.test(password) ? null : "a symbol",
    ].filter((item): item is string => item !== null);
    if (missing.length) problems.push(`Include ${missing.join(", ")}.`);
  }
  const lower = password.toLowerCase();
  const names = [person.username, ...(person.displayName ?? "").split(/\s+/)].filter((name): name is string => !!name && name.length >= 3);
  if (names.some((name) => lower.includes(name.toLowerCase()))) problems.push("Do not include your username or name.");
  return problems;
}

/** A one-time password that satisfies any company policy up to 128 characters. */
export function temporaryPassword(minLength = 12): string {
  const length = Math.max(20, minLength);
  const body = randomBytes(length).toString("base64url").replace(/[-_]/g, "x").slice(0, length - 4);
  return `${body}aA1!`;
}

/** The date a password stops being valid, or null when the company does not expire passwords. */
export function passwordExpiry(changedAt: Date, maxAgeDays: number): Date | null {
  return maxAgeDays > 0 ? new Date(changedAt.getTime() + maxAgeDays * 86_400_000) : null;
}
