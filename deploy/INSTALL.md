# Installing Nighty on your own server

Nighty – Shift Operations Handover runs on one Linux server with Docker. It is free and open source under the
MIT License.

## What you need

- A 64-bit Linux server (Ubuntu 22.04 or 24.04, Debian 12, Red Hat Enterprise Linux 9, or similar) with 2 CPU cores,
  4 GB of memory and 20 GB of free disk space, plus room for attachments and backups.
- Docker Engine 24 or later with the Docker Compose plugin (`docker compose version` must work).
  See https://docs.docker.com/engine/install/.
- OpenSSL and curl (included in the systems above).
- A name for the server that people will type in the browser, for example `nighty.example.local`, in your DNS.
- Ports 443 (HTTPS) and 80 (redirects to HTTPS) open to users. Both can be changed during installation.
- Optionally, your own TLS certificate for that name. Without one, the installer makes a self-signed certificate.

## Install

The quickest way downloads the latest release and starts the installer:

```bash
curl -fsSL https://raw.githubusercontent.com/enssany1/nighty/main/deploy/get.sh | sudo bash
```

Or download the source yourself (from the Releases page or with `git clone`) and run:

```bash
cd nighty
sudo ./deploy/install.sh
```

The installer asks for:

| Question | Meaning |
|---|---|
| Company name, first team, time zone | Shown in Nighty; all can be changed later in Settings. |
| Owner's username and name | The first person, with full control. |
| Server name | The name in the browser address, used for the certificate and links in emails. |
| HTTPS and HTTP ports | Defaults 443 and 80. |

It downloads the ready-made images from GitHub's container registry (`ghcr.io/enssany1/nighty-api` and
`nighty-web`). If the server cannot reach the registry, it builds the images from the source instead; you can
force that with `NIGHTY_BUILD=1`. At the end it shows the address and a one-time password for the owner, who
chooses their own password at first sign-in.

To install without questions, give the answers as environment variables:

```bash
sudo NIGHTY_COMPANY="Example Ltd" NIGHTY_ADMIN_USER=owner NIGHTY_ADMIN_NAME="IT Owner" \
     NIGHTY_HOSTNAME=nighty.example.local ./deploy/install.sh --yes
```

Other variables: `NIGHTY_TEAM`, `NIGHTY_TIMEZONE`, `NIGHTY_HTTPS_PORT`, `NIGHTY_HTTP_PORT`.

## Where things are

| Path | What |
|---|---|
| `/opt/nighty/.env` | Settings: version, database password, address, ports, email. Readable by root only. |
| `/opt/nighty/tls/cert.pem`, `key.pem` | The HTTPS certificate and its key. |
| `/opt/nighty/backups/` | Daily backups (01:30, last 14 kept) and backups made before updates. |
| `/etc/cron.d/nighty-backup` | The daily backup schedule. |
| Docker volumes `nighty_postgres`, `nighty_attachments` | The database, attachments, and the key that encrypts stored secrets. |

## Use your own certificate

Put the certificate (with any intermediate certificates after it) and its private key in place, then restart the web service:

```bash
sudo cp my-cert.pem /opt/nighty/tls/cert.pem
sudo cp my-key.pem /opt/nighty/tls/key.pem
sudo chown 101:101 /opt/nighty/tls/key.pem && sudo chmod 600 /opt/nighty/tls/key.pem
cd /opt/nighty && sudo docker compose restart web
```

## Email (optional)

Add your mail server to `/opt/nighty/.env`, then `cd /opt/nighty && sudo docker compose up -d`:

```
SMTP_HOST=mail.example.local
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=nighty
SMTP_PASSWORD=...
SMTP_FROM=Nighty <nighty@example.local>
```

Single sign-on (Microsoft Entra ID, Google or any OpenID Connect provider) is set up in the application under
**Settings → Single sign-on**; register `https://<server name>/api/auth/sso/callback` as the redirect address.

## Everyday commands

```bash
cd /opt/nighty
sudo docker compose ps                 # Is everything running and healthy?
sudo docker compose logs --tail 100 api
sudo docker compose restart            # Restart Nighty
sudo docker compose down && sudo docker compose up -d   # Stop and start again (data is kept)
```

Updates and backups are described in [BACKUP-AND-UPDATES.md](BACKUP-AND-UPDATES.md).

## Remove Nighty

```bash
cd /opt/nighty && sudo docker compose down          # stops Nighty, keeps the data volumes
sudo docker compose down --volumes                  # also deletes ALL data; take a backup first
sudo rm -rf /opt/nighty /etc/cron.d/nighty-backup
```
