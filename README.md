# Nighty – Shift Operations Handover

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

Nighty is a free, open-source, self-hosted shift handover workspace for 24/7 operations teams (NOC, SOC, IT service desk, control room). Each operational day is one scrollable canvas where every shift logs updates, to-do lists and follow-ups. Handover is a deliberate, manual action, and open Follow items carry over to the next shift exactly once, so nothing is lost between teams.

![Daily canvas: earlier shifts collapsed, the current shift open with formatted entries](docs/screenshots/02-daily-canvas.png)

## Install on your own server

On a Linux server with Docker:

```bash
curl -fsSL https://raw.githubusercontent.com/enssany1/nighty/main/deploy/get.sh | sudo bash
```

The installer asks a few questions (company, owner, server name), downloads the ready-made Docker images
(`ghcr.io/enssany1/nighty-api` and `ghcr.io/enssany1/nighty-web`), sets up HTTPS, starts Nighty, schedules daily
backups and prints the owner's one-time password. Updates are one command: `sudo /opt/nighty/update.sh`.
See [deploy/INSTALL.md](deploy/INSTALL.md) and [deploy/BACKUP-AND-UPDATES.md](deploy/BACKUP-AND-UPDATES.md).

## Screenshots

| Sign in | Tag whiteboard |
| --- | --- |
| ![Sign-in page](docs/screenshots/01-login.png) | ![Tag whiteboard](docs/screenshots/03-tag-whiteboard.png) |

| Shift settings | Mobile |
| --- | --- |
| ![Shift schedule settings](docs/screenshots/04-settings-shifts.png) | <img src="docs/screenshots/05-mobile.png" alt="Daily canvas on a phone" width="280"> |

## Features

- **Daily handover canvas** – one page per operational day, grouped by shift, with rich-text entries and full revision history.
- **Three entry types** – Update, To-do list and Follow. Follow items transfer to the next shift exactly once at handover.
- **Manual handover** – the outgoing shift decides when to hand over to the next shift; it is never forced by the clock.
- **Automatic new day** – when the date changes, today's operational day opens on the shift scheduled for the current time and open Follow items carry over.
- **Autosave** – entries are saved and shown on the board as you type; there is no Submit button.
- **Slash commands and formatting** – type `/` for Update, To-do list, Follow, headings, lists, quotes, code, dividers, `/now` and `/today`; select text for bold, italic and seven Notion-style colours.
- **Flexible schedules** – shifts may overlap, but the active schedule must cover all 24 hours with no gap.
- **Tag whiteboards** – shared reference boards (for example `#issues`, `#maintenance`) with pasted images and file attachments.
- **Search** across entries and whiteboards (`Ctrl K`).
- **Many teams** – a company with as many teams as it needs; people switch between their teams in the sidebar. Company roles Owner, Administrator and Member; team roles Lead, Member and Viewer. PostgreSQL row-level security keeps companies apart.
- **Reports** – open Follows and handover activity, on screen and as Excel or PDF downloads.
- **Notifications** – handover summaries and a daily reminder of old Follows, to a Microsoft Teams channel and by email.
- **Single sign-on** – Microsoft Entra ID, Google Workspace or any OpenID Connect provider, per company.
- **Branding** – company name, accent colour and logo.
- **Self-hosting** – one-command install with Docker, HTTPS, daily backups, restore, and updates that roll back by themselves; owners can download all their data as a ZIP.
- **Administration** – users, teams and roles, shift definitions, tags, password and lockout rules, retention and an immutable audit log.
- **Security** – server-side sessions in HTTP-only cookies, CSRF protection, Argon2id password hashing, 30-minute idle expiry, company password rules, sign-in lockout and forced change of temporary passwords; stored secrets are encrypted.
- **Retention** – 365 days by default; cleanup can be previewed and run by an administrator, or run automatically once a day.
- **Responsive** – works on desktop, tablet and phone.

## Tech stack

- **Web:** React 19, TypeScript, Vite, Tiptap
- **API:** NestJS 11, TypeScript, Prisma 7, OpenAPI-generated client
- **Database:** PostgreSQL 17
- **Packaging:** Docker Compose (Nginx web proxy, API, PostgreSQL), with backup and restore scripts
- **Tests:** Jest, Vitest and Playwright

## Development

### Run from source

Prerequisites: Docker Desktop and Docker Compose.

```powershell
$env:BOOTSTRAP_ADMIN_USERNAME = "admin"
$env:BOOTSTRAP_ADMIN_PASSWORD = "choose-a-unique-12-character-password"
docker compose up -d --build
```

Open [http://localhost:8088](http://localhost:8088). Database migrations run automatically. On an empty database only, the bootstrap variables create the company, its first team, the first administrator (company Owner and team Lead), the approved Morning/Evening/Night 24-hour schedule, and today's operational day. Optional `BOOTSTRAP_COMPANY_NAME`, `BOOTSTRAP_TEAM_NAME` and `BOOTSTRAP_TIMEZONE` name them. Remove the bootstrap password from the shell after the first successful login.

The checked-in development database seed is optional and never runs in production:

```powershell
$env:DATABASE_URL = "postgresql://nighty:nighty_dev@127.0.0.1:5432/nighty?schema=public"
npm ci
npm run prisma:setup:test -w @nighty/api
```

Development seed users are `aisha`, `marcus`, `daniel`, and `ethan`; their local-only password is `NightyDemo!2026`.

## Product behavior

- Update, To-do list, and Follow are the only canvas actions. They save automatically while you type; press Enter twice to start the next entry.
- Handover between shifts is manual and is never locked to the scheduled clock time. A new operational day opens automatically when the date changes in the configured time zone (set `DAY_ROLLOVER=manual` to turn this off).
- Follow actions transfer exactly once to the next shift.
- Shifts may overlap, but the active schedule must cover all 24 hours without an uncovered gap.
- Secure server-side sessions use HTTP-only cookies and expire after 30 inactive minutes.
- Images pasted into a canvas or Tag whiteboard render inline; ordinary files remain attachments.
- Retention defaults to 365 days and permanently deletes eligible operational days only after an administrator previews and confirms cleanup.

## Verification

```powershell
npm ci
npm run api:generate
npm run check
npm run test:integration -w @nighty/api
npm run build --workspaces --if-present
npm audit --omit=dev --audit-level=high
docker compose config
docker compose build api web
```

Production deployment, health checks, backup, restore, security, and troubleshooting are documented in [docs/operations.md](docs/operations.md). Product and architecture decisions remain under [docs/approved](docs/approved).

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/api` | NestJS API, Prisma schema and migrations |
| `apps/web` | React single-page application |
| `packages/api-client` | TypeScript client generated from the OpenAPI contract |
| `deploy` | Self-host installer, updates, backup and restore |
| `docker`, `compose*.yaml` | Container images and Compose files for development |
| `scripts` | Bootstrap, backup and restore scripts |
| `docs` | Operations guide, approved product design and implementation records |
| `orchestration` | Records and tooling from the AI-assisted build workflow used to develop Nighty |

## License

Released under the [MIT License](LICENSE).
