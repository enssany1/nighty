# Shared by install.sh, update.sh, backup.sh and restore.sh. Not run on its own.
REPOSITORY="${NIGHTY_REPOSITORY:-enssany1/nighty}"
set -euo pipefail

say() { printf '\n==> %s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

NIGHTY_HOME="${NIGHTY_HOME:-/opt/nighty}"
COMPOSE=(docker compose --project-directory "$NIGHTY_HOME" -f "$NIGHTY_HOME/compose.yaml" --env-file "$NIGHTY_HOME/.env")

require_root() { [ "$(id -u)" -eq 0 ] || die "Run this as root (for example: sudo $0 $*)"; }

require_tools() {
  command -v docker >/dev/null || die "Docker is not installed. Install Docker Engine 24 or later first (see INSTALL.md)."
  docker compose version >/dev/null 2>&1 || die "The Docker Compose plugin is missing (docker compose). See INSTALL.md."
  docker info >/dev/null 2>&1 || die "Docker is installed but not running. Start it: systemctl start docker"
  command -v openssl >/dev/null || die "openssl is missing. Install it with your package manager."
}

wait_healthy() {
  local service container status i
  for service in postgres api web; do
    for i in $(seq 1 120); do
      container="$("${COMPOSE[@]}" ps -q "$service" 2>/dev/null || true)"
      status="$( [ -n "$container" ] && docker inspect -f '{{.State.Health.Status}}' "$container" 2>/dev/null || echo starting)"
      [ "$status" = "healthy" ] && break
      [ "$i" -eq 120 ] && return 1
      sleep 2
    done
  done
}

env_value() { grep -E "^$1=" "$NIGHTY_HOME/.env" | tail -1 | cut -d= -f2-; }
set_env() {
  local name="$1" value="$2" file="$NIGHTY_HOME/.env"
  if grep -qE "^$name=" "$file"; then
    local escaped; escaped="$(printf '%s' "$value" | sed -e 's/[\/&|]/\\&/g')"
    sed -i "s|^$name=.*|$name=$escaped|" "$file"
  else
    printf '%s=%s\n' "$name" "$value" >> "$file"
  fi
}

# Gets the images for a version: from GitHub's container registry, or, if that fails (no internet, or images not
# published), by building them from the source folder next to these scripts.
get_images() {
  local version="$1" source="$2" prefix
  prefix="$(env_value NIGHTY_IMAGE_PREFIX 2>/dev/null || true)"
  if [ "$prefix" != "local/" ] && [ "${NIGHTY_BUILD:-}" != "1" ] && "${COMPOSE[@]}" pull -q api web 2>/dev/null; then return 0; fi
  [ -f "$source/docker/api.Dockerfile" ] || die "Could not download the Nighty $version images and there is no source code to build them from."
  say "Building the Nighty $version images from source (this takes a few minutes)"
  docker build -q -f "$source/docker/api.Dockerfile" -t "local/nighty-api:$version" "$source" >/dev/null
  docker build -q -f "$source/docker/web.Dockerfile" --build-arg VITE_BASE_PATH=/ -t "local/nighty-web:$version" "$source" >/dev/null
  # Locally built images are named local/nighty-*, so compose uses them instead of the registry.
  set_env NIGHTY_IMAGE_PREFIX "local/"
}
