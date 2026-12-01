import nodemailer from "nodemailer";

export interface MailMessage { to: string; subject: string; text: string; html: string; }
export interface MailSender { readonly configured: boolean; send(message: MailMessage): Promise<void>; }
export interface TeamsSender { post(url: string, payload: unknown): Promise<void>; }
export const MAIL_SENDER = Symbol("MAIL_SENDER");
export const TEAMS_SENDER = Symbol("TEAMS_SENDER");

/** Sends through the installation's SMTP server (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM, SMTP_SECURE). */
export function smtpSender(env = process.env): MailSender {
  const host = env.SMTP_HOST?.trim();
  if (!host) return { configured: false, async send() { throw new Error("Email is not set up on this server (SMTP_HOST is empty)"); } };
  const port = Number(env.SMTP_PORT || 587);
  const transport = nodemailer.createTransport({
    host, port, secure: env.SMTP_SECURE === "true" || port === 465,
    ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? "" } } : {}),
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  const from = env.SMTP_FROM?.trim() || `Nighty <no-reply@${host}>`;
  return { configured: true, async send(message) { await transport.sendMail({ from, ...message, disableFileAccess: true, disableUrlAccess: true }); } };
}

/** Posts to a Microsoft Teams workflow; never follows redirects and gives up after 10 seconds. */
export const httpTeamsSender: TeamsSender = {
  async post(url, payload) {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Microsoft Teams answered ${response.status}`);
  },
};

const TEAMS_HOSTS = [".webhook.office.com", ".logic.azure.com", ".api.powerplatform.com", ".powerautomate.com"];

/** Only Microsoft's own webhook addresses are accepted, so the server cannot be pointed at internal systems. */
export function teamsWebhookProblem(value: string): string | null {
  let url: URL;
  try { url = new URL(value.trim()); } catch { return "Paste the full webhook address, starting with https://"; }
  if (url.protocol !== "https:") return "The webhook address must start with https://";
  if (url.username || url.password) return "The webhook address must not contain a user name or password";
  if (url.port && url.port !== "443") return "The webhook address must use the standard HTTPS port";
  const host = url.hostname.toLowerCase();
  if (!TEAMS_HOSTS.some((suffix) => host.endsWith(suffix))) return "This is not a Microsoft Teams webhook address. In Teams, create a Workflow from the \"Post to a channel when a webhook request is received\" template and paste its address.";
  return null;
}

/** A recognisable but harmless reminder of which webhook is saved. */
export function webhookHint(value: string) {
  const url = new URL(value.trim());
  return `${url.hostname} …${url.pathname.slice(-6)}`.slice(0, 120);
}
