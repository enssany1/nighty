# Owner rulings – 18 November 2026: business edition, Phases 1 and 2

The product owner approved turning Nighty into a business application offered two ways: as a hosted service (SaaS) and as an installation on a customer's own servers. The approved roadmap has four phases; this ruling records what Phase 1 delivers. It replaces the version 1 invariant "one team".

Work happened in a private repository until the owner decided, on 1 December 2026, to publish the whole project under the MIT License. **Phases 3 and 4 and the licensing ruling below are superseded by `OWNER_RULINGS_2026-12-01_OPEN_SOURCE.md`**: the paid hosted-service and licensing parts were removed.

## Phase 1: companies, teams and roles

**Structure.** A company has many teams. Each team has its own time zone, day rollover mode, shifts, operational days, canvas, Tags and Handover. People belong to one company and to any number of its teams.

**Company roles**

| Role | Can |
|---|---|
| Owner | Everything an Administrator can, and appoint or remove other Owners. A company always keeps at least one active Owner or Administrator. |
| Administrator | Create teams, manage every team, manage people, company settings, retention and audit. |
| Member | Work in the teams they belong to, with their team role. |

**Team roles**

| Role | Can |
|---|---|
| Lead | Manage that team: name, time zone, rollover, shifts, Tags and members. |
| Member | Write on the canvas during the shifts they are assigned to; post on Tags. |
| Viewer | Read the canvas and Tags. Cannot write. |

**Isolation.** Every query is filtered by the caller's company and active team in the API. Records of another company, or of a team the person cannot open, answer 404 so their existence is not revealed. The database allows one active shift per team. PostgreSQL row-level security adds a second wall (added 18 November 2026; see the operations guide).

**Active team.** The session holds the team the person is working in. People in several teams switch from the sidebar; switching rotates the CSRF token. Someone in no team sees a page telling them who can add them.

**New teams** start from a template (three shifts, two shifts, or a copy of the current team's shifts). The creator becomes the team's Lead, and today's operational day opens at once.

**Upgrade.** An existing single-team installation becomes company "My company" with team "Operations". The team keeps the previous time zone, administrators become Leads, operators become Members, and the oldest active administrator becomes the Owner. Nothing is deleted.

**Settings.** General, security and retention settings belong to the company; a company without its own value uses the installation default. The time zone and day rollover move from General settings to each team. Ruling 1 of 17 November 2026 (automatic new day) now applies per team, in the team's time zone.

## Phase 2: business essentials (approved roadmap, built 18 November 2026)

**Password rules and sign-in lockout, per company.** Minimum length (now enforced; before Phase 2 the setting was stored but not applied), an optional mix of upper and lower case, digit and symbol, no reuse of the last N passwords, optional expiry. Accounts lock after repeated failed sign-ins (default 5 attempts, 15 minutes); the lock message appears only after the right password, so it never confirms a username. Temporary and expired passwords force a change before anything else.

**Branding, per company.** Company name, an accent colour that keeps white text readable (contrast 4.5:1 or better), and a PNG, JPEG or WebP logo up to 256 KB (SVG refused because it can carry script). The sign-in page shows it only on an installation with a single company, so a hosted service never reveals its customers.

**Data retention.** Each company keeps its retention period and can let cleanup run automatically once a day.

**Reports.** Open Follows, and handover activity for up to 92 days, on screen and as Excel or PDF. Team members (viewers included) report on their team; company administrators can report on every team. Every download is audited. PDF cannot show Arabic yet (see `docs/BACKLOG.md`); Excel keeps all text.

**Notifications.** Handover summaries and a daily reminder of old open Follows, to a Microsoft Teams channel (Workflows webhook, Microsoft addresses only, stored encrypted) and by email to the incoming shift and leads. Email uses the installation's SMTP server. Messages go through an outbox with retries; leads see a delivery log.

**Single sign-on.** Per company: Microsoft Entra ID (one tenant), Google Workspace, or another OpenID Connect provider. People are matched by work email; accounts can be created on first sign-in (with no team) if the company chooses. A company can require single sign-on; owners keep their password as a way back in. Secrets are encrypted with `NIGHTY_SECRET_KEY` or a key file kept inside the attachments volume, so it survives updates and is included in backups.

## Phase 3: hosted-service operations (owner choices, 18 November 2026)

The owner chose, when Phase 3 started:

- **Billing is manual.** The provider issues invoices from the console and marks them paid; there is no card payment yet. A payment gateway can be added later.
- **The provider creates companies.** There is no public sign-up; the provider creates the company, its first team and its owner, who gets a one-time password.
- **Deletion has a 14-day grace period.** When an owner asks to delete the company, it is locked at once (only owners can sign in, to export or cancel) and deleted permanently after 14 days. The owner or the provider can cancel in that time.

Built on that basis: the provider console (companies with usage, create, suspend, reactivate, support password reset, cancel deletion), plans with team, active-people and file-storage limits enforced by the API, manual invoices with PDF and a paid-until date, Plan & billing for company administrators, and each company's ZIP export. Provider administrators are a flag on the account, granted only by a command on the server (`scripts/provider-admin.mjs`), never from the web application.

Database row-level security was added on 18 November 2026 (see operations guide).

## Licensing (owner ruling, 18 November 2026)

- **Free edition:** the public repository `enssany1/nighty` stays under the MIT License and stays a single-team product with the features it has today.
- **Business edition:** everything in this private repository is proprietary and paid: hosted subscriptions (plans and invoices) or on-premise licences (licence keys). `LICENSE` and `package.json` say so.
- Business features are not to be pushed to the public repository.

## Phase 4: on-premise package (owner choices, 18 November 2026)

- **An ended licence never stops work.** Administrators are reminded from 30 days before the last day; after it, everyone keeps working but no people or teams can be added until a new key is entered. Without a key, 5 active people can evaluate Nighty.
- **Offline package.** One file holds ready-made Docker images, so customer servers need no internet access.
- **Built by GitHub Actions** in the private repository on request, and **signed on the provider's PC**; the signing keys never leave it.

Built on that basis: Ed25519-signed offline licence keys (licensee, active people, last day), Settings → Licence and an administrator reminder, the `NIGHTY_DEPLOYMENT=onpremise` mode, the install kit (`onprem/`: installer, signed updates with automatic rollback, daily backups, restore, HTTPS with the customer's certificate or a temporary self-signed one), the provider's signing tool (`scripts/nighty-keys.mjs`), the package workflow, and install and backup guides for the customer's IT team.

## Working assumptions, open for the owner to change

- The provider (or the installation's bootstrap) creates companies; there is no self-service sign-up (owner choice, Phase 3).
- The business features are released under an open-core model; licensing is decided in Phase 3.

## Later phases (approved roadmap)

3. SaaS operations: the provider console (create, suspend and support customer companies; usage), plans with team and user limits, online billing when ready, and each company exporting or deleting its data. Database row-level security before customers are onboarded.
4. On-premise package: one-command Docker installer, offline licence key (users and expiry), signed update packages, and install and backup guides for the customer's IT team.

An earlier draft of this record listed the provider console as Phase 2 and single sign-on as Phase 4; the approved roadmap (Whiteboard "Nighty business roadmap") puts single sign-on, reports, notifications, branding and password rules in Phase 2, and that order is followed.
