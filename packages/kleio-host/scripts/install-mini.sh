#!/bin/sh
# Kleio host installer — run ON the Mac mini as the service user. Idempotent.
#
#   sh install-mini.sh            install/upgrade and start
#   sh install-mini.sh uninstall  stop and remove the Kleio host jobs (state kept)
#   sh install-mini.sh cli        only (re)install the `kleio-host` command; no restarts
#
# Layout: $HOME/kleio-host/{dist,sidecar,bin,node_modules?}  (code, rsync'd from the laptop;
#                                                         bin/kleio-link-host is Kleio's link)
#         $HOME/Library/Application Support/Kleio/host   (state; see src/paths.ts)
#
# Start only with all three launchd jobs unloaded:
#   com.kleio.host.sidecar  — kleio-host sidecar  (supervises app-sidecar.mjs)
#   com.kleio.host.serve    — kleio-host serve    (HTTP host on 127.0.0.1:8443,
#                                                  site previews on 127.0.0.1:8444,
#                                                  the link listener on 127.0.0.1:8445)
#   com.kleio.host.link     — kleio-link-host serve (Kleio's link: paired phones,
#                                                  through a relay or directly,
#                                                  to the link listener)
# A running job is not permission to restart it, even if the engine reports idle.
#
# When Tailscale is installed, Tailscale Serve fronts the API and preview
# ports with TLS + tailnet ACL, for devices paired over Tailscale and for site
# previews. The preview port is a separate browser origin so agent-written
# pages can never reach the API. Without Tailscale, phones pair and connect
# over the link alone, and there are no site previews: they need Tailscale
# for now.
#
# App mode (KLEIO_HOST_MODE=app): the Kleio app runs this from inside
# Kleio.app to make this Mac the host ("On this Mac"). It copies the host from
# the app, then installs the same three jobs, with these differences:
#   - the code is a copy per version: KLEIO_HOST_CODE, a folder in
#     ~/Library/Application Support/Kleio/host-code, copied from
#     KLEIO_APP_CONTENTS (Kleio.app/Contents: Resources/host, Resources/sidecar
#     and MacOS/ggnode, which the jobs run as their node). APFS clones where
#     the disk allows; put together in <folder>.partial and renamed into place,
#     so a failed copy leaves no version folder. A folder already complete is
#     kept as it is.
#   - no retiring of old jobs (so no sudo, pkill, osascript or pgrep), no
#     Tailscale, no `kleio-host` command and no ~/.zprofile change;
#   - the jobs carry AssociatedBundleIdentifiers, so Login Items lists them
#     under Kleio;
#   - a host installed the other way (jobs that run from outside host-code)
#     is left alone: it stops before changing anything;
#   - explicit uninstall requires an unrecorded copy and its jobs. State stays.
# The app records the version that answered /kleio/health in host-code/current.
set -eu

APP=""
case "${KLEIO_HOST_MODE:-}" in
  "") ;;
  app) APP=1 ;;
  *) echo "KLEIO_HOST_MODE is app or unset, not ${KLEIO_HOST_MODE}" >&2; exit 2 ;;
esac
# The app signals only this shell during first setup. Finish the foreground work first.
cancel_requested=0
RESUME="${KLEIO_RESUME_ID:-}"
if [ -n "$APP" ] && [ -n "${KLEIO_PROVISION_ID:-}$RESUME" ]; then
  trap 'cancel_requested=1' TERM
fi
checkpoint() {
  [ "$cancel_requested" = 0 ] || exit 143
}
CODE_ROOT="$HOME/Library/Application Support/Kleio/host-code"
APP_BUNDLE_ID="com.kleio.app"
if [ -n "$APP" ]; then
  case "$HOME" in /?*) ;; *) echo "HOME must be a folder, not '$HOME'" >&2; exit 2 ;; esac
  CODE="${KLEIO_HOST_CODE:-}"
  NODE="${KLEIO_NODE_BIN:-$CODE/bin/ggnode}"
else
  CODE="${KLEIO_HOST_CODE:-$HOME/kleio-host}"
  NODE="${KLEIO_NODE_BIN:-/opt/homebrew/bin/node}"
fi
TS="${TAILSCALE_BIN:-/usr/local/bin/tailscale}"
PORT="${KLEIO_HOST_PORT:-8443}"
PREVIEW_PORT="${KLEIO_PREVIEW_PORT:-8444}"
LINK_PORT="${KLEIO_LINK_PORT:-8445}"
LINK_BIN="$CODE/bin/kleio-link-host"
LINK_LABEL="com.kleio.host.link"
# Legacy marker, removed only on explicit service-user uninstall.
LINK_STARTED="$CODE/.link-job"
AGENTS="$HOME/Library/LaunchAgents"
UID_="$(id -u)"

# A previous installation is not ours to stop, move or adopt.
check_legacy_jobs() {
  for folder in "$AGENTS" /Library/LaunchAgents /Library/LaunchDaemons; do
    for prior in "$folder"/com.atlas.*.plist "$folder"/com.hermes.*.plist "$folder"/com.noledge.*.plist \
      "$folder"/com.kleio.desktop-host*.plist "$folder"/com.kleio.host-spike.plist \
      "$folder"/com.kleio.ios-ws-server.plist "$folder"/com.kleio.control.plist "$folder"/com.kleio.bridge.plist; do
      if [ -e "$prior" ] || [ -L "$prior" ]; then
        echo 'recovery_required: previous host footprint; jobs left untouched' >&2
        exit 1
      fi
    done
  done
}

# bootout returns before the job is actually gone; a bootstrap that races it
# fails with "Input/output error". Wait until launchd no longer lists the label.
bootout() {
  launchctl bootout "gui/$UID_/$1" 2>/dev/null || true
  i=0
  while launchctl print "gui/$UID_/$1" >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -ge 100 ] && { echo "warning: $1 did not unload in 10s" >&2; break; }
    sleep 0.1
  done
}

# Push notifications (src/apns.ts) are on when the Apple key and its settings
# sit in the host's secrets folder:
#   $STATE/secrets/apns.p8   the .p8 key from developer.apple.com
#   $STATE/secrets/apns.env  KLEIO_APNS_KEY_ID=, KLEIO_APNS_TEAM_ID=,
#                            KLEIO_APNS_BUNDLE_ID=, KLEIO_APNS_ENV= (sandbox|production)
# They go into the serve job on every install, so a reinstall never silently
# turns notifications off again. Prints the plist XML; nothing when absent.
apns_env_xml() {
  secrets="$STATE/secrets"
  [ -f "$secrets/apns.p8" ] && [ -f "$secrets/apns.env" ] || return 0
  printf '    <key>KLEIO_APNS_KEY_PATH</key><string>%s</string>\n' "$secrets/apns.p8"
  while IFS='=' read -r key value || [ -n "$key" ]; do
    case "$key" in
      '' | '#'*) continue ;;
      KLEIO_APNS_KEY_ID | KLEIO_APNS_TEAM_ID | KLEIO_APNS_BUNDLE_ID | KLEIO_APNS_ENV) ;;
      *) echo "apns.env: unknown setting $key" >&2; return 1 ;;
    esac
    case "$value" in
      '' | *[!A-Za-z0-9._-]*) echo "apns.env: bad value for $key" >&2; return 1 ;;
    esac
    printf '    <key>%s</key><string>%s</string>\n' "$key" "$value"
  done < "$secrets/apns.env"
}

# A `kleio-host` command for login and SSH shells (`kleio-host pair`, `devices`,
# `revoke`), running the same node and cli.js as the launchd jobs. It goes in a
# folder the user owns (no sudo), and that folder joins PATH in ~/.zprofile,
# which zsh login shells (Terminal, `ssh mini`, `zsh -lc`) read. Both steps
# are skipped when already done, so re-running changes nothing.
BIN_DIR="$HOME/.local/bin"
PATH_LINE='export PATH="$HOME/.local/bin:$PATH"  # kleio-host command'
install_cli() {
  mkdir -p "$BIN_DIR"
  tmp="$BIN_DIR/.kleio-host.$$"
  cat > "$tmp" <<SH
#!/bin/sh
# Written by kleio-host install-mini.sh; re-run it to update.
KLEIO_HOST_PORT="\${KLEIO_HOST_PORT:-$PORT}" exec "$NODE" "$CODE/dist/cli.js" "\$@"
SH
  chmod 755 "$tmp"
  mv -f "$tmp" "$BIN_DIR/kleio-host"
  touch "$HOME/.zprofile"
  if ! grep -Fq "$PATH_LINE" "$HOME/.zprofile"; then
    printf '\n%s\n' "$PATH_LINE" >> "$HOME/.zprofile"
    echo "added ~/.local/bin to PATH in ~/.zprofile"
  fi
  echo "command: $BIN_DIR/kleio-host"
}

# App mode: the jobs belong to the Kleio app in Login Items.
ASSOCIATED_XML=""
[ -z "$APP" ] || ASSOCIATED_XML="  <key>AssociatedBundleIdentifiers</key><array><string>$APP_BUNDLE_ID</string></array>
"

render_plist() { # label, subcommand, extra-env-xml
  cat <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$1</string>
  <key>ProgramArguments</key><array>
    <string>$NODE</string>
    <string>$CODE/dist/cli.js</string>
    <string>$2</string>
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
    <key>HOME</key><string>$HOME</string>
    <key>KLEIO_HOST_PORT</key><string>$PORT</string>
    <key>KLEIO_PREVIEW_PORT</key><string>$PREVIEW_PORT</string>
    <key>KLEIO_LINK_PORT</key><string>$LINK_PORT</string>
$URL_XML
    <key>KLEIO_SIDECAR_PATH</key><string>$CODE/sidecar/app-sidecar.mjs</string>
    <key>KLEIO_NODE_BIN</key><string>$NODE</string>
$3
  </dict>
  <key>WorkingDirectory</key><string>$HOME</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>$STATE/logs/$2.out.log</string>
  <key>StandardErrorPath</key><string>$STATE/logs/$2.err.log</string>
$ASSOCIATED_XML</dict></plist>
PL
}

# The tailnet addresses, for the plists; nothing on a host without Tailscale.
url_env_xml() {
  [ -n "$PUBLIC_URL" ] || return 0
  printf '    <key>KLEIO_PUBLIC_URL</key><string>%s</string>\n' "$PUBLIC_URL"
  printf '    <key>KLEIO_PREVIEW_URL</key><string>%s</string>\n' "$PREVIEW_URL"
}

# kleio-link-host serve, with kleio-host's state folder (the link's key, its
# secret and the allow-list) and kleio-host's link listener.
render_link_plist() {
  cat <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LINK_LABEL</string>
  <key>ProgramArguments</key><array>
    <string>$LINK_BIN</string>
    <string>serve</string>
    <string>--state-dir</string>
    <string>$STATE</string>
    <string>--upstream</string>
    <string>127.0.0.1:$LINK_PORT</string>
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>/usr/bin:/bin</string>
    <key>HOME</key><string>$HOME</string>
  </dict>
  <key>WorkingDirectory</key><string>$HOME</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>$STATE/logs/link.out.log</string>
  <key>StandardErrorPath</key><string>$STATE/logs/link.err.log</string>
$ASSOCIATED_XML</dict></plist>
PL
}

# Power status is not a drain. Require unloaded jobs and never displace a racing job.
require_unloaded() {
  for job in com.kleio.host.sidecar com.kleio.host.serve "$LINK_LABEL"; do
    if launchctl print "gui/$UID_/$job" >/dev/null 2>&1; then
      echo 'host_busy: existing service loaded; no restart' >&2
      exit 1
    elif [ "$?" -ne 113 ]; then
      echo 'host_busy: service state unknown; no restart' >&2
      exit 1
    fi
  done
}

start_job() {
  launchctl bootstrap "gui/$UID_" "$AGENTS/$1.plist"
  launchctl print "gui/$UID_/$1" >/dev/null 2>&1 || { echo "failed to start $1" >&2; exit 1; }
}

# App mode leaves a host installed the other way alone: one of the jobs
# exists and runs from outside host-code. Reads only; changes nothing.
refuse_other_install() {
  for label in com.kleio.host.sidecar com.kleio.host.serve "$LINK_LABEL"; do
    f="$AGENTS/$label.plist"
    [ -e "$f" ] || [ -L "$f" ] || continue
    [ ! -L "$f" ] && [ -f "$f" ] && grep -Fq "<string>$CODE_ROOT/" "$f" && continue
    echo "This Mac already runs a Kleio host that wasn't installed by the Kleio app" >&2
    echo "($f runs from outside $CODE_ROOT)." >&2
    echo "Nothing was changed. To use this Mac's host from the app, uninstall that one first." >&2
    exit 1
  done
}

# App mode: the code, copied from Kleio.app into its version's folder.
code_complete() {
  [ -f "$1/VERSION" ] && [ "$(cat "$1/VERSION")" = "${1##*/}" ] && [ -f "$1/dist/cli.js" ] && [ -f "$1/sidecar/app-sidecar.mjs" ] && [ -x "$1/bin/kleio-link-host" ] &&
    [ -x "$1/bin/ggnode" ] && [ -f "$1/package.json" ] && [ -f "$1/install-mini.sh" ]
}

# APFS clone (cp -c) where the disk allows, a plain copy otherwise.
clone() {
  cp -c -pR "$1" "$2" 2>/dev/null || { rm -rf "$2"; cp -pR "$1" "$2"; }
}

# Retry is not an upgrade. Only observe a complete, matching launch batch.
resume_first_setup() {
  mark="$CODE_ROOT/.first-setup"
  [ ! -e "$CODE_ROOT/current" ] && [ -f "$mark" ] && [ ! -L "$mark" ] &&
    [ ! -L "$AGENTS" ] && code_complete "$CODE" &&
    probe=$("$contents/MacOS/ggnode" "$src/dist/cli.js" preflight --setup "$RESUME" "${KLEIO_FIRST_KEY:-}") &&
    [ "$probe" = setup-v2 ] || { echo 'recovery_required: unconfirmed first setup' >&2; exit 1; }
  for part in bin dist sidecar VERSION package.json install-mini.sh bin/ggnode bin/kleio-link-host dist/cli.js sidecar/app-sidecar.mjs; do
    [ ! -L "$CODE/$part" ] || { echo 'recovery_required: linked first setup copy' >&2; exit 1; }
  done
  cmp -s "$contents/MacOS/ggnode" "$NODE" && cmp -s "$src/dist/cli.js" "$CODE/dist/cli.js" &&
    cmp -s "$src/bin/kleio-link-host" "$LINK_BIN" || { echo 'recovery_required: first setup code changed' >&2; exit 1; }
  loaded=0
  for job in com.kleio.host.sidecar com.kleio.host.serve "$LINK_LABEL"; do
    if info=$(launchctl print "gui/$UID_/$job" 2>/dev/null); then
      plist="$AGENTS/$job.plist"
      program=$NODE
      [ "$job" != "$LINK_LABEL" ] || program=$LINK_BIN
      fields=$(printf '%s\n' "$info" | sed 's/^[[:blank:]]*//')
      printf '%s\n' "$fields" | grep -Fxq "path = $plist" &&
        printf '%s\n' "$fields" | grep -Fxq "program = $program" ||
        { echo 'host_busy: different loaded job' >&2; exit 1; }
      loaded=$((loaded + 1))
    elif [ "$?" -ne 113 ]; then
      echo 'host_busy: service state unknown; no restart' >&2; exit 1
    fi
  done
  [ "$loaded" -gt 0 ] || return 0
  URL_XML=""
  APNS_XML=$(apns_env_xml)
  [ "$loaded" = 3 ] &&
    render_plist com.kleio.host.sidecar sidecar "" | cmp -s - "$AGENTS/com.kleio.host.sidecar.plist" &&
    render_plist com.kleio.host.serve serve "$APNS_XML" | cmp -s - "$AGENTS/com.kleio.host.serve.plist" &&
    render_link_plist | cmp -s - "$AGENTS/$LINK_LABEL.plist" ||
    { echo 'host_busy: incomplete or changed first setup jobs' >&2; exit 1; }
  echo "code: $CODE (resumed)"
  exit 0
}

copy_app_code() {
  contents="${KLEIO_APP_CONTENTS:-}"
  [ -n "$contents" ] || { echo "KLEIO_APP_CONTENTS must be the Kleio.app/Contents folder to copy from" >&2; exit 1; }
  src="$contents/Resources/host"
  for f in "$src/dist/cli.js" "$src/bin/kleio-link-host" "$src/install-mini.sh" "$src/package.json" \
    "$contents/Resources/sidecar/app-sidecar.mjs" "$contents/MacOS/ggnode"; do
    [ -f "$f" ] || { echo "missing $f: is KLEIO_APP_CONTENTS ($contents) Kleio.app/Contents?" >&2; exit 1; }
  done
  # One plain name in host-code: never host-code itself, a folder above it, or current.
  name="${CODE#"$CODE_ROOT"/}"
  case "$CODE" in "$CODE_ROOT"/*) ;; *) name="" ;; esac
  case "$name" in
    "" | . | .. | current | *.partial | *[!A-Za-z0-9._+-]*)
      echo "KLEIO_HOST_CODE must be a folder in $CODE_ROOT, not '$CODE'" >&2
      exit 1
      ;;
  esac
  for path in "$CODE_ROOT" "$CODE_ROOT/current" "$CODE_ROOT/.current.tmp" "$CODE"; do
    [ ! -L "$path" ] || { echo 'recovery_required: linked host code path' >&2; exit 1; }
  done
  if [ -e "$CODE_ROOT/.current.tmp" ]; then
    echo 'recovery_required: interrupted host version update; files preserved' >&2
    exit 1
  fi
  [ -f "$src/VERSION" ] && [ "$(cat "$src/VERSION")" = "$name" ] ||
    { echo 'incompatible host version: nothing changed' >&2; exit 1; }
  # Leave fallback versions in place. Never adopt unknown data.
  for folder in "$CODE_ROOT"/*; do
    [ -d "$folder" ] || continue
    [ "$folder" = "$CODE" ] && continue
    old_name=${folder##*/}
    if [ ! -f "$CODE_ROOT/current" ] || [ -L "$folder" ] ||
       ! printf '%s\n' "$old_name" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+\+[a-f0-9]{8,40}$' ||
       ! code_complete "$folder"; then
      echo 'recovery_required: unrecognized previous host code; files preserved' >&2
      exit 1
    fi
  done
  [ -z "$RESUME" ] || resume_first_setup
  if [ -e "$CODE_ROOT/current" ]; then
    [ -f "$CODE_ROOT/current" ] || { echo 'recovery_required: invalid current version' >&2; exit 1; }
    recorded=$(cat "$CODE_ROOT/current")
    # A different build hash alone does not prove that this is a forward upgrade.
    "$contents/MacOS/ggnode" -e '
      const parse = value => {
        const match = /^(\d+)\.(\d+)\.(\d+)(?:\+[a-f0-9]+)?$/.exec(value);
        if (!match) process.exit(1);
        return match.slice(1).map(BigInt);
      };
      const [old, next] = process.argv.slice(1);
      const have = parse(old), want = parse(next);
      const i = want.findIndex((n, index) => n !== have[index]);
      if (old !== next && (i < 0 || want[i] < have[i])) process.exit(1);
    ' -- "$recorded" "$name" ||
      { echo 'incompatible host version: not a verified forward upgrade' >&2; exit 1; }
    code_complete "$CODE_ROOT/$recorded" ||
      { echo 'recovery_required: recorded host copy incomplete' >&2; exit 1; }
  fi
  check_authority "$contents/MacOS/ggnode" "$src/dist/cli.js"
  if code_complete "$CODE"; then
    check_authority "$NODE" "$CODE/dist/cli.js"
    require_unloaded
    echo "code: $CODE (already there)"
    return 0
  fi
  partial="$CODE.partial"
  if [ -e "$CODE" ] || [ -e "$partial" ] || [ -L "$partial" ]; then
    echo 'recovery_required: incomplete host copy; previous files preserved' >&2
    exit 1
  fi
  require_unloaded
  mkdir -p "$CODE_ROOT"
  mkdir "$partial" "$partial/bin"
  if clone "$src/dist" "$partial/dist" &&
    clone "$contents/Resources/sidecar" "$partial/sidecar" &&
    clone "$src/bin/kleio-link-host" "$partial/bin/kleio-link-host" &&
    clone "$contents/MacOS/ggnode" "$partial/bin/ggnode" &&
    clone "$src/install-mini.sh" "$partial/install-mini.sh" &&
    clone "$src/package.json" "$partial/package.json" &&
    clone "$src/VERSION" "$partial/VERSION"; then
    check_authority "$partial/bin/ggnode" "$partial/dist/cli.js"
    [ ! -e "$CODE" ] && [ ! -L "$CODE" ] || { echo 'recovery_required: host code changed' >&2; exit 1; }
    mv "$partial" "$CODE"
    echo "code: $CODE (copied from $contents)"
  else
    rm -rf "$partial"
    echo "copying the host from $contents failed; nothing was installed" >&2
    exit 1
  fi
}

STATE="$HOME/Library/Application Support/Kleio/host"
export KLEIO_HOST_HOME="$STATE"
PROVISION="${KLEIO_PROVISION_ID:-}"
if [ "${1:-}" = --provision ]; then PROVISION="${2:-}"; fi
check_authority() {
  if [ -e "$STATE" ] || [ -L "$STATE" ] || [ -e "$STATE.installation" ] || [ -L "$STATE.installation" ]; then
    probe=$("$1" "$2" preflight) &&
      [ "$probe" = authority-v2 ] || { echo 'incompatible or recovery_required: host left untouched' >&2; exit 1; }
    PROVISION=""
    return
  fi
  [ "${3:-}" != cli ] || return 0
  [ -n "$PROVISION" ] || { echo 'First setup requires --provision <operation UUID>' >&2; exit 1; }
  check_legacy_jobs
  for prior in "$CODE_ROOT/current" "$STATE.writer" "$AGENTS"/com.kleio.host.*.plist; do
    if [ -e "$prior" ] || [ -L "$prior" ]; then echo 'recovery_required: previous host footprint' >&2; exit 1; fi
  done
  probe=$("$1" "$2" schema) &&
    [ "$probe" = authority-v2 ] || { echo 'incompatible host' >&2; exit 1; }
}
if [ -n "$APP" ]; then
  refuse_other_install
elif [ "${1:-}" != cli ]; then
  for prior in "$AGENTS"/com.kleio.host.*.plist; do
    if [ -L "$prior" ] || { [ -e "$prior" ] && { [ ! -f "$prior" ] || ! grep -Fq "<string>$CODE/" "$prior"; }; }; then
      echo 'recovery_required: different host installation; no changes' >&2
      exit 1
    fi
  done
  [ "${1:-}" = uninstall ] || check_legacy_jobs
fi

if [ "${1:-}" = "uninstall" ]; then
  if [ -n "$APP" ] && { [ -L "$CODE_ROOT" ] || [ -e "$CODE_ROOT/current" ] || [ -L "$CODE_ROOT/current" ] ||
      [ -e "$STATE.installation" ] || [ -L "$STATE.installation" ] || [ -e "$STATE.writer" ] || [ -L "$STATE.writer" ]; }; then
    echo 'recovery_required: refusing to remove a recorded installation' >&2
    exit 1
  fi
  # Backing out of first setup proves no ownership of pre-existing code or jobs.
  if [ -n "$APP" ] && { [ ! -d "$STATE" ] || [ -L "$STATE" ] ||
      [ -e "$CODE_ROOT/.first-setup" ] || [ -L "$CODE_ROOT/.first-setup" ]; }; then
    require_unloaded
    echo 'First setup left host code and jobs untouched.'
    exit 0
  fi
  if [ -n "$APP" ]; then
    # A state directory alone cannot identify the code or the jobs to remove.
    installed=""
    for entry in "$CODE_ROOT"/* "$CODE_ROOT"/.[!.]* "$CODE_ROOT"/..?*; do
      [ -e "$entry" ] || [ -L "$entry" ] || continue
      if [ -n "$installed" ] || [ -L "$entry" ] || ! code_complete "$entry"; then
        echo 'recovery_required: unrecognized host code; files preserved' >&2
        exit 1
      fi
      installed=$entry
    done
    for label in com.kleio.host.sidecar com.kleio.host.serve "$LINK_LABEL"; do
      if [ -z "$installed" ] || ! grep -Fq "<string>$installed/" "$AGENTS/$label.plist"; then
        echo 'recovery_required: unconfirmed host jobs; files preserved' >&2
        exit 1
      fi
    done
  fi
  bootout "$LINK_LABEL"
  bootout com.kleio.host.serve
  bootout com.kleio.host.sidecar
  rm -f "$AGENTS/$LINK_LABEL.plist" "$AGENTS/com.kleio.host.serve.plist" "$AGENTS/com.kleio.host.sidecar.plist"
  if [ -n "$APP" ]; then
    rm -rf "$installed"
    rmdir "$CODE_ROOT"
    echo "kleio-host jobs and code removed; state kept under Application Support/Kleio/host"
    exit 0
  fi
  rm -f "$LINK_STARTED"
  if [ -x "$TS" ]; then
    "$TS" serve --https="$PORT" off 2>/dev/null || true
    "$TS" serve --https="$PREVIEW_PORT" off 2>/dev/null || true
  fi
  echo "kleio-host jobs removed; state kept under Application Support/Kleio/host"
  exit 0
fi

if [ "${1:-}" = "cli" ]; then
  [ -z "$APP" ] || { echo "a host on this Mac installs no kleio-host command" >&2; exit 2; }
  [ -x "$NODE" ] || { echo "node not found at $NODE" >&2; exit 1; }
  check_authority "$NODE" "$CODE/dist/cli.js" cli
  install_cli
  exit 0
fi

checkpoint
[ -z "$APP" ] || copy_app_code
checkpoint

[ -x "$NODE" ] || { echo "node not found at $NODE" >&2; exit 1; }

[ -f "$CODE/dist/cli.js" ] || { echo "missing $CODE/dist/cli.js (rsync the package first)" >&2; exit 1; }
[ -n "$APP" ] || check_authority "$NODE" "$CODE/dist/cli.js"
# dist/ is ESM; without a package.json next to it Node reparses on every start.
[ -f "$CODE/package.json" ] || printf '{ "type": "module" }\n' > "$CODE/package.json"
[ -f "$CODE/sidecar/app-sidecar.mjs" ] || { echo "missing $CODE/sidecar/app-sidecar.mjs" >&2; exit 1; }
[ -x "$LINK_BIN" ] || { echo "missing $LINK_BIN (Kleio's link: deploy-mini.sh builds and copies it; see the README)" >&2; exit 1; }

[ -n "$APP" ] || require_unloaded

# Tailscale, when it's installed: this Mac's name on the tailnet, for devices
# paired over Tailscale and for site previews.
PUBLIC_URL=""
PREVIEW_URL=""
if [ -n "$APP" ]; then
  echo "tailscale: not used by a host on this Mac, so phones pair and connect over Kleio's link alone, with no site previews"
elif [ -x "$TS" ]; then
  DNS_NAME="$("$TS" status --json | "$NODE" -pe 'JSON.parse(require("fs").readFileSync(0,"utf8")).Self.DNSName.replace(/\.$/,"")')" ||
    { echo "tailscale is installed ($TS), but its status can't be read: start it and sign in, then re-run" >&2; exit 1; }
  [ -n "$DNS_NAME" ] || { echo "tailscale has no name for this Mac yet: sign in, then re-run" >&2; exit 1; }
  PUBLIC_URL="https://$DNS_NAME:$PORT"
  PREVIEW_URL="https://$DNS_NAME:$PREVIEW_PORT"
else
  echo "tailscale: not installed ($TS), so phones pair and connect over Kleio's link alone, with no site previews"
fi
URL_XML="$(url_env_xml)"
if [ -n "$PROVISION" ]; then
  mkdir -p "$(dirname "$STATE")"
  set -- --provision "$PROVISION"
  if [ -n "$APP" ]; then set -- "$@" --first-key "${KLEIO_FIRST_KEY:?missing client key}"; fi
else
  set --
fi
checkpoint
KLEIO_HOST_PORT="$PORT" KLEIO_PUBLIC_URL="$PUBLIC_URL" "$NODE" "$CODE/dist/cli.js" init "$@"
checkpoint
mkdir -p "$STATE/logs" "$AGENTS"
# kleio-link-host runs on this Mac and takes the link's key as init left it.
"$LINK_BIN" id --state-dir "$STATE" >/dev/null ||
  { echo "kleio-link-host ($LINK_BIN) can't run here, or refuses the link's key: see above" >&2; exit 1; }

[ -n "$APP" ] || install_cli

APNS_XML="$(apns_env_xml)" || { echo "fix $STATE/secrets/apns.env and re-run" >&2; exit 1; }
[ -n "$APNS_XML" ] && echo "push notifications: on" || echo "push notifications: off (no secrets/apns.env)"

require_unloaded
checkpoint
render_plist com.kleio.host.sidecar sidecar "" > "$AGENTS/com.kleio.host.sidecar.plist"
render_plist com.kleio.host.serve serve "$APNS_XML" > "$AGENTS/com.kleio.host.serve.plist"
render_link_plist > "$AGENTS/$LINK_LABEL.plist"

for label in com.kleio.host.sidecar com.kleio.host.serve "$LINK_LABEL"; do
  start_job "$label"
done
checkpoint
# The app does its own cancellable health wait; don't block cancellation on status.
if [ -n "$APP" ] && [ -n "${KLEIO_PROVISION_ID:-}$RESUME" ]; then exit 0; fi

# Tailscale Serve, with Tailscale: clear whatever was on each port, then front
# the host's API and its site-preview origin. Serve only (tailnet), never Funnel.
if [ -n "$PUBLIC_URL" ]; then
  for p in "$PORT" "$PREVIEW_PORT"; do
    "$TS" serve --https="$p" off 2>/dev/null || true
    "$TS" serve --bg --https="$p" "http://127.0.0.1:$p" >/dev/null
  done
fi

sleep 3
echo
echo "kleio-host installed."
if [ -n "$PUBLIC_URL" ]; then
  echo "  public:  $PUBLIC_URL"
  echo "  preview: $PREVIEW_URL"
else
  echo "  public:  none: without Tailscale, phones use Kleio's link alone"
  echo "  preview: none: site previews need Tailscale for now"
fi
echo "  status:  $(curl -s "http://127.0.0.1:$PORT/kleio/health" || echo '(not yet up)')"
# kleio-host's own words for the link: running or not, on which relay, its key.
if [ -n "$APP" ]; then
  KLEIO_HOST_PORT="$PORT" "$NODE" "$CODE/dist/cli.js" status 2>/dev/null | sed -n '/^link: /,$p' | sed 's/^/  /' || true
else
  "$BIN_DIR/kleio-host" status 2>/dev/null | sed -n '/^link: /,$p' | sed 's/^/  /' || true
  echo "  pair:    kleio-host pair   (new shells; or $BIN_DIR/kleio-host pair)"
fi
