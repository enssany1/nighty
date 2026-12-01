#!/usr/bin/env bash
# Restores a backup made by backup.sh. Everything entered after that backup is lost.
#   sudo /opt/nighty/restore.sh /opt/nighty/backups/20261118T013000Z
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NIGHTY_HOME="${NIGHTY_HOME:-$HERE}"
source "$HERE/lib.sh"
YES=false; FROM=""
while [ $# -gt 0 ]; do case "$1" in --yes) YES=true ;; *) FROM="$1" ;; esac; shift; done
require_root
[ -n "$FROM" ] && [ -f "$FROM/database.dump" ] || die "Usage: restore.sh <backup folder>, for example $(ls -1d "$NIGHTY_HOME"/backups/20*Z 2>/dev/null | tail -1)"
(cd "$FROM" && sha256sum --quiet -c SHA256SUMS) || die "The backup files are damaged."
if ! $YES; then
  read -r -p "Replace ALL current Nighty data with the backup from $(basename "$FROM")? Type RESTORE to continue: " answer
  [ "$answer" = "RESTORE" ] || die "Nothing was changed."
fi
say "Stopping Nighty"
"${COMPOSE[@]}" stop web api
"${COMPOSE[@]}" up -d postgres
wait_healthy_postgres() { for i in $(seq 1 60); do "${COMPOSE[@]}" exec -T postgres pg_isready -U nighty -d nighty >/dev/null 2>&1 && return 0; sleep 2; done; return 1; }
wait_healthy_postgres || die "The database did not start."
say "Restoring the database"
"${COMPOSE[@]}" exec -T postgres psql -q -U nighty -d postgres -c 'DROP DATABASE IF EXISTS nighty WITH (FORCE);' -c 'CREATE DATABASE nighty OWNER nighty;'
"${COMPOSE[@]}" exec -T postgres pg_restore -U nighty -d nighty --no-owner --no-privileges < "$FROM/database.dump"
say "Restoring attachments"
"${COMPOSE[@]}" run --rm --no-deps -T --entrypoint sh api -c 'rm -rf /data/attachments/* /data/attachments/.[!.]* 2>/dev/null; tar -C /data -xzf - && chown -R node:node /data/attachments' < "$FROM/attachments.tar.gz"
say "Starting Nighty"
"${COMPOSE[@]}" up -d
wait_healthy || die "Nighty did not become healthy after the restore; check: docker compose logs api"
echo "Restored the backup from $(basename "$FROM")."
