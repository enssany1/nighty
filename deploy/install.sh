#!/usr/bin/env bash
# Installs Nighty on this server with Docker. Run it from the downloaded Nighty source (or use get.sh):
#   sudo ./deploy/install.sh
# Without questions (all settings from the environment):
#   sudo NIGHTY_HOSTNAME=nighty.example.local NIGHTY_COMPANY="Example" NIGHTY_ADMIN_USER=owner ./deploy/install.sh --yes
# Set NIGHTY_BUILD=1 to build the images on this server instead of downloading them.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE="$(cd "$HERE/.." && pwd)"
source "$HERE/lib.sh"

YES=false
while [ $# -gt 0 ]; do
  case "$1" in
    --yes) YES=true ;;
    *) die "Unknown option $1" ;;
  esac
  shift
done

require_root
require_tools
VERSION="$(tr -d '[:space:]' < "$SOURCE/VERSION")"
say "Nighty $VERSION installer"
[ -f "$NIGHTY_HOME/.env" ] && die "Nighty is already installed in $NIGHTY_HOME. Use $NIGHTY_HOME/update.sh to update it."

ask() { # ask VAR "Question" default
  local name="$1" question="$2" default="${3:-}" current="${!1:-}"
  if [ -n "$current" ]; then return; fi
  if $YES || [ ! -t 0 ]; then printf -v "$name" '%s' "$default"; return; fi
  read -r -p "$question${default:+ [$default]}: " current
  printf -v "$name" '%s' "${current:-$default}"
}
ask NIGHTY_COMPANY "Company name" "My company"
ask NIGHTY_TEAM "First team" "Operations"
ask NIGHTY_TIMEZONE "Time zone" "Asia/Muscat"
ask NIGHTY_ADMIN_USER "Owner's username" "owner"
ask NIGHTY_ADMIN_NAME "Owner's name" "Nighty Owner"
ask NIGHTY_HOSTNAME "Server name people will type in the browser" "$(hostname -f 2>/dev/null || hostname)"
ask NIGHTY_HTTPS_PORT "HTTPS port" "443"
ask NIGHTY_HTTP_PORT "HTTP port (redirects to HTTPS)" "80"
[[ "$NIGHTY_ADMIN_USER" =~ ^[a-z0-9._-]{3,80}$ ]] || die "Usernames use 3-80 lower-case letters, digits, dots, dashes or underscores."
[[ "$NIGHTY_HTTPS_PORT" =~ ^[0-9]+$ && "$NIGHTY_HTTP_PORT" =~ ^[0-9]+$ ]] || die "Ports must be numbers."

say "Copying Nighty to $NIGHTY_HOME"
install -d -m 755 "$NIGHTY_HOME"
install -d -m 700 "$NIGHTY_HOME/backups"
install -d -m 755 "$NIGHTY_HOME/tls"
for file in compose.yaml lib.sh install.sh update.sh backup.sh restore.sh INSTALL.md BACKUP-AND-UPDATES.md; do
  install -m "$( [[ "$file" == *.sh ]] && echo 755 || echo 644 )" "$HERE/$file" "$NIGHTY_HOME/$file"
done

ADMIN_PASSWORD="$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)Aa1!"
URL="https://$NIGHTY_HOSTNAME$( [ "$NIGHTY_HTTPS_PORT" = 443 ] || echo ":$NIGHTY_HTTPS_PORT")"
umask 077
cat > "$NIGHTY_HOME/.env" <<ENV
# Nighty settings. Keep this file private; it is read by docker compose.
NIGHTY_VERSION=$VERSION
POSTGRES_PASSWORD=$(openssl rand -hex 24)
PUBLIC_URL=$URL
HTTPS_PORT=$NIGHTY_HTTPS_PORT
HTTP_PORT=$NIGHTY_HTTP_PORT
BOOTSTRAP_ADMIN_USERNAME=$NIGHTY_ADMIN_USER
BOOTSTRAP_ADMIN_PASSWORD=$ADMIN_PASSWORD
BOOTSTRAP_ADMIN_DISPLAY_NAME=$NIGHTY_ADMIN_NAME
BOOTSTRAP_COMPANY_NAME=$NIGHTY_COMPANY
BOOTSTRAP_TEAM_NAME=$NIGHTY_TEAM
BOOTSTRAP_TIMEZONE=$NIGHTY_TIMEZONE
# Email (optional): SMTP_HOST=, SMTP_PORT=587, SMTP_SECURE=false, SMTP_USER=, SMTP_PASSWORD=, SMTP_FROM=
ENV
umask 022

if [ ! -s "$NIGHTY_HOME/tls/cert.pem" ]; then
  say "Creating a temporary self-signed certificate for $NIGHTY_HOSTNAME"
  openssl req -x509 -newkey rsa:2048 -nodes -days 825 -subj "/CN=$NIGHTY_HOSTNAME" \
    -addext "subjectAltName=DNS:$NIGHTY_HOSTNAME" -keyout "$NIGHTY_HOME/tls/key.pem" -out "$NIGHTY_HOME/tls/cert.pem" 2>/dev/null
  echo "Replace tls/cert.pem and tls/key.pem with your own certificate (see INSTALL.md)."
fi
# The web container runs as an unprivileged user and must read the certificate.
chmod 644 "$NIGHTY_HOME/tls/cert.pem"; chown 101:101 "$NIGHTY_HOME/tls/key.pem"; chmod 600 "$NIGHTY_HOME/tls/key.pem"

say "Getting the Nighty $VERSION images"
get_images "$VERSION" "$SOURCE"

say "Starting Nighty"
"${COMPOSE[@]}" up -d
if ! wait_healthy; then
  "${COMPOSE[@]}" ps
  "${COMPOSE[@]}" logs --tail 80 api web || true
  die "Nighty did not become healthy. The logs above show why; fix it and run: cd $NIGHTY_HOME && docker compose up -d"
fi

# The owner now exists; the one-time password must not stay on disk.
set_env BOOTSTRAP_ADMIN_PASSWORD ""
"${COMPOSE[@]}" up -d >/dev/null 2>&1
wait_healthy || die "Nighty did not come back after removing the one-time password from .env; check: cd $NIGHTY_HOME && docker compose logs api"

say "Scheduling a daily backup at 01:30 (kept for 14 days)"
cat > /etc/cron.d/nighty-backup <<CRON
# Nighty daily backup; see $NIGHTY_HOME/BACKUP-AND-UPDATES.md
30 1 * * * root $NIGHTY_HOME/backup.sh --quiet >> /var/log/nighty-backup.log 2>&1
CRON
chmod 644 /etc/cron.d/nighty-backup

cat <<DONE

Nighty $VERSION is installed and running.

  Address:            $URL
  Owner's username:   $NIGHTY_ADMIN_USER
  One-time password:  $ADMIN_PASSWORD   (shown only now; the owner chooses a new one at first sign-in)

Settings are in $NIGHTY_HOME/.env; backups go to $NIGHTY_HOME/backups.
Update later with: sudo $NIGHTY_HOME/update.sh
DONE
