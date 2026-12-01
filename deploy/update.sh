#!/usr/bin/env bash
# Updates Nighty to the latest release (or a given version) and rolls back by itself if it does not start.
#   sudo /opt/nighty/update.sh                 Latest release from GitHub
#   sudo /opt/nighty/update.sh 2.1.0           A specific release
#   sudo /opt/nighty/update.sh --from DIR      A Nighty source folder already on this server (no internet)
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NIGHTY_HOME="${NIGHTY_HOME:-$HERE}"
source "$HERE/lib.sh"
FORCE=false; WANTED=""; FROM=""
while [ $# -gt 0 ]; do
  case "$1" in
    --force) FORCE=true ;;
    --from) FROM="$2"; shift ;;
    -*) die "Unknown option $1" ;;
    *) WANTED="${1#v}" ;;
  esac
  shift
done
require_root
require_tools
[ -f "$NIGHTY_HOME/.env" ] || die "Nighty is not installed in $NIGHTY_HOME. Use deploy/install.sh from the Nighty source."

WORK="$(mktemp -d /var/tmp/nighty-update.XXXXXX)"
trap 'rm -rf "$WORK"' EXIT
if [ -n "$FROM" ]; then
  NEW="$(cd "$FROM" && pwd)"
else
  command -v curl >/dev/null || die "curl is needed to download updates (or use --from with a downloaded copy)."
  if [ -z "$WANTED" ]; then
    WANTED="$(curl -fsSL "https://api.github.com/repos/$REPOSITORY/releases/latest" | sed -n 's/.*"tag_name": *"v\{0,1\}\([^"]*\)".*/\1/p' | head -1)"
    [ -n "$WANTED" ] || die "Could not find the latest Nighty release on GitHub."
  fi
  say "Downloading Nighty $WANTED"
  curl -fsSL "https://github.com/$REPOSITORY/archive/refs/tags/v$WANTED.tar.gz" -o "$WORK/source.tar.gz" || die "Could not download Nighty $WANTED."
  mkdir "$WORK/source" && tar -xzf "$WORK/source.tar.gz" -C "$WORK/source" --strip-components=1
  NEW="$WORK/source"
fi
[ -f "$NEW/VERSION" ] && [ -f "$NEW/deploy/compose.yaml" ] || die "$NEW does not look like the Nighty source."

CURRENT="$(env_value NIGHTY_VERSION)"; TARGET="$(tr -d '[:space:]' < "$NEW/VERSION")"
echo "Installed: $CURRENT   New: $TARGET"
if [ "$CURRENT" = "$TARGET" ] && ! $FORCE; then echo "Nighty $TARGET is already installed (use --force to reinstall it)."; exit 0; fi
if [ "$(printf '%s\n%s\n' "$CURRENT" "$TARGET" | sort -V | tail -1)" = "$CURRENT" ] && [ "$CURRENT" != "$TARGET" ] && ! $FORCE; then
  die "$TARGET is older than the installed version ($CURRENT). Older versions cannot read newer data."
fi

BACKUP="$NIGHTY_HOME/backups/$(date -u +%Y%m%dT%H%M%SZ)"
say "Backing up before the update"
"$NIGHTY_HOME/backup.sh" --into "$BACKUP" --keep 30

FILES=(compose.yaml lib.sh install.sh update.sh backup.sh restore.sh INSTALL.md BACKUP-AND-UPDATES.md)
PREVIOUS_PREFIX="$(env_value NIGHTY_IMAGE_PREFIX || true)"
for file in "${FILES[@]}"; do cp "$NIGHTY_HOME/$file" "$WORK/previous-$file" 2>/dev/null || true; done
say "Installing Nighty $TARGET"
for file in "${FILES[@]}"; do install -m "$( [[ "$file" == *.sh ]] && echo 755 || echo 644 )" "$NEW/deploy/$file" "$NIGHTY_HOME/$file"; done
set_env NIGHTY_VERSION "$TARGET"
get_images "$TARGET" "$NEW"
"${COMPOSE[@]}" up -d --remove-orphans

if wait_healthy; then
  echo; echo "Nighty is updated to $TARGET. Backup from before the update: $BACKUP"
  exit 0
fi

warn "Nighty $TARGET did not start. Putting $CURRENT and the data from before the update back."
"${COMPOSE[@]}" logs --tail 60 api > "$BACKUP/failed-update.log" 2>&1 || true
for file in "${FILES[@]}"; do
  [ -f "$WORK/previous-$file" ] && install -m "$( [[ "$file" == *.sh ]] && echo 755 || echo 644 )" "$WORK/previous-$file" "$NIGHTY_HOME/$file"
done
set_env NIGHTY_VERSION "$CURRENT"
set_env NIGHTY_IMAGE_PREFIX "$PREVIOUS_PREFIX"
"$NIGHTY_HOME/restore.sh" --yes "$BACKUP"
die "The update to $TARGET failed and Nighty $CURRENT was restored. The error log is $BACKUP/failed-update.log."
