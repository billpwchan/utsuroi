#!/usr/bin/env bash
# Build and release to a host whose Caddy serves the site straight from /srv/sites/utsuroi: the build is sent
# into a new timestamped release, `current` is swapped to it atomically and older releases are removed. Caddy
# resolves `current` on every request, so nothing restarts.
# deploy/gateway.caddy (copied from deploy/gateway.caddy.example, with your hostname) is the site block. When
# FRAGMENT_INSTALLER is set and the block differs from the installed one, the host runs `$FRAGMENT_INSTALLER install
# utsuroi <block>`; the live host uses the shared gateway's install_gateway_site_fragment.sh, which validates the
# whole configuration, reloads it, and restores the previous block on failure. Without it, install the block in your
# Caddy by hand.
# The target comes from the environment or from deploy/local.sh (not committed):
#   HOST=user@host   KEY=/path/to/ssh-key   SITE=https://your.host/ (checked after the release)
#   FRAGMENT_INSTALLER=/path/on/host/install_gateway_site_fragment.sh (optional)
# The host user needs passwordless sudo.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f deploy/local.sh ] && . deploy/local.sh
: "${HOST:?set HOST (user@host) in the environment or in deploy/local.sh}"
: "${KEY:?set KEY (ssh key file) in the environment or in deploy/local.sh}"
STAMP=$(date +%Y%m%d-%H%M%S)
NAME=utsuroi
if [ ! -f deploy/gateway.caddy ]; then
  echo "copy deploy/gateway.caddy.example to deploy/gateway.caddy and set your hostname" >&2
  exit 1
fi
R=/srv/sites/utsuroi

npm run build
# the first file down is a stopwatch for the line (src/core/line.js), so it travels at its real size
node scripts/press.mjs dist assets/lm/probes.bin
PREV=$(ssh -i "$KEY" "$HOST" "sudo install -d -o root -g root -m 0755 $R/releases && (readlink -e $R/current || true)")
# Sent straight into the new release with the previous one as the basis: unchanged files (same content and mtime)
# become hard links into it and changed ones travel as deltas, so nothing is staged on the host.
rsync -rlptz --rsync-path="sudo rsync" ${PREV:+--link-dest="$PREV/"} -e "ssh -i $KEY" dist/ "$HOST:$R/releases/$STAMP/"
rsync -z -e "ssh -i $KEY" deploy/gateway.caddy "$HOST:$NAME-site.caddy"
ssh -i "$KEY" "$HOST" "STAMP=$STAMP NAME=$NAME R=$R FRAGMENT_INSTALLER=${FRAGMENT_INSTALLER:-} bash -s" <<'REMOTE'
set -euo pipefail
sudo chmod -R a+rX "$R/releases/$STAMP"
# a rename is atomic, so no request finds `current` missing
sudo ln -sfn "releases/$STAMP" "$R/current.next"
sudo mv -T "$R/current.next" "$R/current"
for old in "$R"/releases/*; do
  [ "$(basename "$old")" = "$STAMP" ] || sudo rm -rf -- "$old"
done
if [ -n "$FRAGMENT_INSTALLER" ]; then
  installed=$("$FRAGMENT_INSTALLER" status "$NAME" 2>/dev/null | awk 'length($1) == 64 { print $1 }' || true)
  wanted=$(sha256sum < ~/"$NAME"-site.caddy | cut -d' ' -f1)
  [ "$wanted" = "$installed" ] || "$FRAGMENT_INSTALLER" install "$NAME" ~/"$NAME"-site.caddy
fi
rm -f ~/"$NAME"-site.caddy
echo "released $STAMP"
REMOTE
if [ -n "${SITE:-}" ]; then curl -fsS -o /dev/null -w "live %{http_code}\n" "$SITE"; fi
