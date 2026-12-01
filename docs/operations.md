# Nighty operations guide

## Installing on your own server

The simplest way is the installer in `deploy/` (see [deploy/INSTALL.md](../deploy/INSTALL.md)): it runs the released Docker images with HTTPS, daily backups and one-command updates. The rest of this guide describes running Nighty from the source with the Compose files in the repository root, and how Nighty behaves in production.

## Deployment topology

Nighty runs as three containers: an unprivileged Nginx web/reverse-proxy container, a Node/NestJS API container whose application process runs as the unprivileged `node` user, and PostgreSQL 17. Only the web proxy is published by the production Compose overlay. PostgreSQL data and attachment bytes use independent named volumes.

## First production start

Store secrets outside the repository. The first start requires a database password and one-time bootstrap administrator values:

```powershell
$env:POSTGRES_PASSWORD = "a-long-random-database-password"
$env:BOOTSTRAP_ADMIN_USERNAME = "admin"
$env:BOOTSTRAP_ADMIN_PASSWORD = "a-different-long-random-password"
$env:BOOTSTRAP_ADMIN_DISPLAY_NAME = "Operations Administrator"
$env:BOOTSTRAP_COMPANY_NAME = "Demo Bank"          # optional, default "My company"
$env:BOOTSTRAP_TEAM_NAME = "Operations"            # optional, default "Operations"
$env:BOOTSTRAP_TIMEZONE = "Asia/Muscat"            # optional, IANA time zone of the first team
docker compose -f compose.yaml -f compose.production.yaml up -d --build
```

Migrations run before the API starts. If the `User` table is empty, the bootstrap requires valid one-time administrator values and creates the company, its first team, and exactly one administrator, who becomes the company Owner and the team's Lead. It adds a Morning/Evening/Night schedule covering all 24 hours, assigns the administrator to those shifts, and starts today's first shift. Further teams and people are added in Settings → Teams and Settings → Users. It refuses missing or invalid credentials for an empty database and does nothing once any user exists.

After the first successful login, remove the one-time values and recreate the API container so Docker no longer retains them in the container configuration:

```powershell
Remove-Item Env:BOOTSTRAP_ADMIN_USERNAME -ErrorAction SilentlyContinue
Remove-Item Env:BOOTSTRAP_ADMIN_PASSWORD -ErrorAction SilentlyContinue
docker compose -f compose.yaml -f compose.production.yaml up -d --no-deps --force-recreate api
docker compose -f compose.yaml -f compose.production.yaml exec api node -e 'if (process.env.BOOTSTRAP_ADMIN_USERNAME || process.env.BOOTSTRAP_ADMIN_PASSWORD) process.exit(1)'
```

The final command exits successfully only when both values are empty in the recreated container. Established installations restart without either one-time value; an empty database still fails closed.

Terminate TLS at a trusted reverse proxy in front of port 8088. The bundled Nginx proxy sets CSP, frame, content-type, referrer, and permissions headers and limits uploads to 11 MiB. Keep the API and database unpublished as defined by `compose.production.yaml`.

### Upgrading an installation from the single-team version

The `companies_and_teams` migration moves existing data without loss: everything becomes company "My company" with one team, "Operations", which keeps the previous General time zone. Existing administrators become team Leads, operators become Members, and the oldest active administrator becomes the company Owner. Rename the company's team and add teams afterwards in Settings. Take a backup first, as for any upgrade.

### Companies, teams and roles

- **Company roles:** Owner (an administrator who can appoint other owners), Administrator (manages every team, people, and company settings), Member (works only in the teams they belong to).
- **Team roles:** Lead (shifts, Tags, members and team settings for that team), Member (writes during their assigned shifts), Viewer (reads the canvas and Tags only).
- Each team has its own time zone, shifts, operational days, Tags and Handover. One shift per team is active at a time. People can belong to several teams and switch between them in the sidebar.
- Data from another company is never returned; requests for it answer 404.

### Deploying below a URL path

Set `VITE_BASE_PATH` before building when Nighty is served below a path such as `/nighty/`. The value must begin and end with `/`:

```powershell
$env:VITE_BASE_PATH = "/nighty/"
docker compose -f compose.yaml -f compose.production.yaml up -d --build
```

The public reverse proxy must strip that prefix before forwarding to Nighty's web port. For Nginx, keep the trailing slash on both the location and `proxy_pass` target so `/nighty/api/...`, `/nighty/assets/...`, and SPA navigation all reach the bundled proxy correctly:

```nginx
location = /nighty { return 308 https://$host/nighty/; }
location /nighty/ {
  proxy_pass http://127.0.0.1:8088/;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

Do not map Nighty to the site's root `/api` path; its API remains namespaced below the configured base path.

## Server settings

Set these in the deployment's `.env` (Compose passes them to the API). All are optional; each feature explains in Settings what is missing.

| Setting | Used for |
|---|---|
| `PUBLIC_URL` | The address people open, for example `https://nighty.example.local`. Needed for single sign-on (its redirect address is `PUBLIC_URL/api/auth/sso/callback`) and for links in emails and Teams messages. |
| `NIGHTY_SECRET_KEY` | 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts Teams webhook addresses and single sign-on client secrets. If empty, Nighty creates `.nighty-secret.key` inside the attachments volume on first use. Keep the key with your backups: without it those secrets must be entered again. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Outgoing email for handover summaries and reminders. Leave `SMTP_HOST` empty to turn email off. |
| `RETENTION_SCHEDULER=off`, `NOTIFICATIONS_WORKER=off` | Stop the background jobs, for example on a second API instance. |

### Single sign-on

An administrator connects the company's identity provider in Settings → Single sign-on:

- **Microsoft Entra ID:** register an application (Web) with the redirect address shown, create a client secret, and enter the Directory (tenant) ID, Application (client) ID and secret. Add the `email` optional claim if users' UPNs differ from their mail addresses.
- **Google Workspace:** create an OAuth client ID (Web application) with the redirect address shown. Only accounts in the company's Workspace domains are accepted.
- **Other OpenID Connect providers** (Okta, Keycloak, …): enter the issuer address.

People are matched to Nighty accounts by work email, so add email addresses under Users first, or allow accounts to be created on first sign-in. Use **Test sign-in** before turning on "Only allow single sign-on"; owners always keep password sign-in as a way back in.

### Notifications

In Settings → Team & members, a team lead connects a Microsoft Teams channel (Workflows → "Post to a channel when a webhook request is received") and chooses who gets handover summaries and the daily reminder of old Follows. Deliveries are retried after 1, 5, 30 and 120 minutes; the delivery log shows failures and their reason.

### Reports

Everyone in a team can open Reports from the left menu: open Follows, and handover activity for up to 92 days, with Excel and PDF downloads. Company administrators can report on all teams. Downloads are recorded in the audit trail.

### Company data export

Owners can download everything the company has under **Settings → Data export**: a ZIP with JSON files and the original attachments. Password hashes, sessions and stored secrets are left out.

### Row-level security

PostgreSQL itself keeps companies apart, as a second wall behind the application's own checks. At start-up the API (connected with `DATABASE_URL`, the database owner) creates or refreshes a role called `nighty_app` that owns nothing and cannot bypass row-level security, gives it data rights on every table, and from then on runs as that role. Its password is derived from `DATABASE_URL`, so nothing new has to be configured or stored.

Every connection handed to the application states whose work it is (`nighty.company_id` and `nighty.bypass`):

- a signed-in customer request is limited to that company's rows once the session is checked;
- sign-in, public pages, schedulers and start-up work are system work and see every company;
- a connection that says nothing sees nothing.

Policies cover companies, teams, people, memberships, shifts, operational days and their shifts, entries, Tags and posts, attachments, sessions, branding, single sign-on, notifications and company settings (see the `row_level_security` migration). The audit log and lower-level rows reached only through those tables are filtered by the application only. Backups, restores, migrations and server scripts run as the owner and are not affected; restores skip grants (`--no-privileges`) and the API grants them again at start. If the database refuses to create the role (some managed PostgreSQL services), the API logs a warning and runs as the owner without row-level security.

## Operational day rollover

A new operational day opens automatically when the date changes in the application time zone (General settings). Check that time zone after the first login, because it decides when the day changes and which shift opens. Handover between shifts of the same day stays manual. To require Handover for the day change as well, start the API with `DAY_ROLLOVER=manual`.

## Health and readiness

- Web liveness: `GET /healthz`
- API liveness: `GET /api/health/live`
- API readiness, including a PostgreSQL query: `GET /api/health/ready`

Compose waits for PostgreSQL and API health before starting the web proxy. All services use graceful process signals; NestJS shutdown hooks are enabled.

## Backup

The backup script takes a PostgreSQL custom-format dump and an attachment-volume archive under one timestamped directory, then writes SHA-256 digests to `manifest.json`.

```powershell
./scripts/backup.ps1 -DeploymentDirectory . -OutputDirectory D:\NightyBackups
```

Keep the resulting directory together and copy it to storage with access controls appropriate for operations records. When `NIGHTY_SECRET_KEY` is not set, the attachments archive also holds the key that protects stored Teams webhooks and single sign-on secrets, so treat backups as confidential.

## Restore

Restore is destructive and requires the explicit `-ConfirmRestore` switch. The script validates the manifest and both digests, stops the API and web services, restores PostgreSQL, replaces only the named Nighty attachment volume contents, and restarts the application.

```powershell
./scripts/restore.ps1 -BackupDirectory D:\NightyBackups\nighty-YYYYMMDDTHHMMSSZ -DeploymentDirectory . -ConfirmRestore
```

For a disposable drill, pass `-ProjectName` and the relevant `-ComposeFiles` so the restore targets only that named Compose project.

After restoration, verify `/api/health/ready`, sign in, open a known operational day, and download one known attachment.

## Updates

On a Linux server, `scripts/update-server.sh` performs the steps below in one go: it finds the running Compose project, dumps the database to `~/nighty-backups`, downloads the latest `main`, and rebuilds with the same Compose files, database settings and base path.

```bash
curl -fsSL https://raw.githubusercontent.com/enssany1/nighty/main/scripts/update-server.sh | bash
```

The manual steps are:


1. Take and verify a backup.
2. Review release notes and environment changes.
3. Run `docker compose -f compose.yaml -f compose.production.yaml build`.
4. Run `docker compose -f compose.yaml -f compose.production.yaml up -d`.
5. Confirm web/API health and inspect container logs.

Migrations are additive and run automatically. Never edit or delete a named volume manually.

## Incident checks

- Login loops: verify the browser reaches Nighty through one stable origin and inspect cookie/TLS policy.
- API not ready: inspect `docker compose logs api postgres`; readiness fails closed when PostgreSQL cannot be queried.
- Upload failure: confirm the attachment volume is mounted and has free space; the runtime prepares `/data/attachments` for the unprivileged API process.
- Retention partial failure: the operational day remains in `FAILED` retention state. Correct storage access, preview again, and rerun; missing files are idempotent success.
- Day did not change: confirm the application time zone, that `DAY_ROLLOVER` is not `manual`, and look for `Automatic day rollover failed` in `docker compose logs api`.
- Schedule save rejected: overlap is allowed. Inspect the reported uncovered gap and keep active shifts covering every minute of the 24-hour cycle.

## Release checklist

- Generated API client is clean after `npm run api:generate`.
- Full checks, integration tests, production audit, builds, Compose config, image builds, and browser journeys pass.
- Backup and restore are drilled against disposable volumes.
- No credentials, local database files, attachments, backups, `dist`, or `node_modules` are committed.
- A human owner reviews the final diff and validation limitations before declaring a pull request ready.
