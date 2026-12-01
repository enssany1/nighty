# Owner rulings, 1 December 2026: open-source edition

These rulings replace the licensing and hosted-service rulings of 18 November 2026
(`OWNER_RULINGS_2026-11-18_BUSINESS_EDITION.md`, sections "Phase 3", "Phase 4" and "Licensing").

- **The whole project is open source under the MIT License**, published in the public repository
  `enssany1/nighty`. There is no paid edition.
- **People install it themselves with Docker.** The `deploy/` installer runs the released images
  (`ghcr.io/enssany1/nighty-api`, `ghcr.io/enssany1/nighty-web`) with HTTPS, daily backups, restore and updates
  that roll back by themselves; it builds the images from source when the registry cannot be reached.
- **All paid parts are removed:** licence keys and user limits, plans, invoices, the provider console and the
  company deletion grace period. Owners keep the ZIP export of their company's data.
- **The hosted demo at www.envi.one/nighty is shut down** and its data deleted.
- Everything else from Phases 1 and 2 stays: many teams, roles, single sign-on, reports, notifications,
  branding, password rules, retention, audit, and PostgreSQL row-level security.
