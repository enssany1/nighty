#!/usr/bin/env bash
# Backs up the Nighty database and attachments to /opt/nighty/backups/<time>/ and keeps the last 14.
#   sudo /opt/nighty/backup.sh            Run a backup now.
#   sudo /opt/nighty/backup.sh --keep 30  Keep 30 backups instead.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NIGHTY_HOME="${NIGHTY_HOME:-$HERE}"
source "$HERE/lib.sh"
KEEP=14; QUIET=false
while [ $# -gt 0 ]; do case "$1" in --keep) KEEP="$2"; shift ;; --quiet) QUIET=true ;; --into) TARGET="$2"; shift ;; *) die "Unknown option $1" ;; esac; shift; done
require_root
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="${TARGET:-$NIGHTY_HOME/backups/$STAMP}"
install -d -m 700 "$TARGET"
$QUIET || say "Backing up to $TARGET"
"${COMPOSE[@]}" exec -T postgres pg_dump -U nighty -d nighty -Fc > "$TARGET/database.dump"
"${COMPOSE[@]}" exec -T api tar -C /data -czf - attachments > "$TARGET/attachments.tar.gz"
env_value NIGHTY_VERSION > "$TARGET/VERSION"
[ -s "$TARGET/database.dump" ] || die "The database backup is empty."
(cd "$TARGET" && sha256sum database.dump attachments.tar.gz > SHA256SUMS)
chmod 600 "$TARGET"/*
# Keep the newest $KEEP dated backups; folders made by updates are named the same way.
ls -1d "$NIGHTY_HOME"/backups/20*Z 2>/dev/null | sort | head -n -"$KEEP" | xargs -r rm -rf
echo "$(date -u +%FT%TZ) backup ok: $TARGET ($(du -sh "$TARGET" | cut -f1))"
