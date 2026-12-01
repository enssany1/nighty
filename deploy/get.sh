#!/usr/bin/env bash
# One-line installer: downloads the latest Nighty release and runs its installer.
#   curl -fsSL https://raw.githubusercontent.com/enssany1/nighty/main/deploy/get.sh | sudo bash
# Answers can be given as environment variables (see deploy/INSTALL.md), e.g.
#   curl -fsSL .../get.sh | sudo NIGHTY_HOSTNAME=nighty.example.local NIGHTY_COMPANY="Example" bash
set -euo pipefail
REPOSITORY="${NIGHTY_REPOSITORY:-enssany1/nighty}"
VERSION="${NIGHTY_VERSION:-}"
command -v curl >/dev/null || { echo "curl is needed." >&2; exit 1; }
if [ -z "$VERSION" ]; then
  VERSION="$(curl -fsSL "https://api.github.com/repos/$REPOSITORY/releases/latest" | sed -n 's/.*"tag_name": *"v\{0,1\}\([^"]*\)".*/\1/p' | head -1)"
  [ -n "$VERSION" ] || { echo "Could not find the latest Nighty release." >&2; exit 1; }
fi
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
echo "Downloading Nighty $VERSION..."
curl -fsSL "https://github.com/$REPOSITORY/archive/refs/tags/v$VERSION.tar.gz" | tar -xz -C "$WORK" --strip-components=1
# Questions are read from the terminal even when this script itself arrives through a pipe.
if [ -t 1 ] && [ -r /dev/tty ]; then exec bash "$WORK/deploy/install.sh" "$@" < /dev/tty; fi
bash "$WORK/deploy/install.sh" --yes "$@"
