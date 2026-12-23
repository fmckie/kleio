# gg-app distribution (macOS / Windows / Linux)

## 2.4.0 release hold

Apple silicon, macOS 14+, iPhone project build 57 for alignment only. This is an unsigned
Mac candidate. Do not publish an updater, restart a running host or offer a pilot until the
[host continuity gates](../docs/kleio-host-authority.md) and signed acceptance pass.
Older hosts can execute tasks for standard devices. Review and upgrade the host before
pairing; only grant admin to your own trusted devices. Never replace a legacy installation.

Build from the reviewed commit with fresh resources. `publish:update --dry-run` still signs
and normally submits to Apple. A later normal run rebuilds, so a prior dry run is not approval
for new bytes. Require approved promotion of the exact tested DMG, app archive, signature
and manifest after Gatekeeper, clean Mac, a real first reply within five minutes, reboot,
sleep/wake, revocation and upgrade/rollback checks. No signing or publishing in PR preparation.

## Background

This is mostly upstream distribution documentation. The fork imports the source
but restricts publication jobs to `KenKaiii/gg-framework`. Local integration does
not authorize signing, downloads of system runtimes, publication, or deployment.
Kleio's own Mac releases are built on one Mac with `publish:update`, described in
[Kleio releases from this Mac](#kleio-releases-from-this-mac-publishupdate).

## Local promotion is separate

Use [kleio install](../docs/kleio-development.md#local-promotion-and-recovery) only for an
explicit local app swap. It uses separate staging and Cargo targets, no updater artifacts or
publication, and two verified rollback slots. `publish:update --dry-run` is **not** a substitute.
`kleio dev` bypasses packaged resources entirely; staging instructions below describe distribution.

## The bundling model

A packaged gg-app must launch from Finder / Explorer / a file manager with **no
Node on the user's PATH** and reach the project picker. Two things are bundled
to make that work, and the Mac app carries a third:

1. **A per-platform Node runtime** (`scripts/stage-node.mjs`). Downloads the
   official standalone Node build for the build machine's platform/arch and
   stages it as a Tauri [`externalBin`](https://v2.tauri.app/develop/sidecar/)
   at `src-tauri/binaries/ggnode-<target-triple>(.exe)`. Tauri copies it next to
   the app executable at bundle time. We **download** rather than copy
   `process.execPath` because package-manager Node (e.g. Homebrew) is
   dynamically linked to `libnode.dylib` and is not self-contained; official
   nodejs.org builds link only against system libraries. Pin/override with
   `GG_NODE_VERSION`, or skip the download with `GG_NODE_SOURCE=<path>`.

2. **A single-file sidecar bundle** (`scripts/bundle-sidecar.mjs`). esbuild
   bundles `packages/ggcoder/dist/app-sidecar.js` → `src-tauri/sidecar/app-sidecar.mjs`
   (ESM, `platform=node`) and ships it under `bundle.resources`. Bundled default
   skills are copied into `src-tauri/sidecar/skills/` so every installed app can
   discover them without a user-local setup step. Native / heavy optional packages
   can't be inlined, so they are marked `external` and copied verbatim (with their
   dependency trees, pnpm symlinks dereferenced) into
   `src-tauri/sidecar/node_modules/`.

3. **The Kleio host, on macOS only** (`scripts/stage-host.mjs`). It builds
   `@kleio/host`, its page and PDF capture helper (`build-capture.sh`, needs
   Xcode) and `kleio-link-host`, then stages them with `install-mini.sh` and a
   `VERSION` (`<app version>+<commit>`) at `src-tauri/host/`. Only
   `src-tauri/tauri.macos.conf.json` lists `host/` as a resource, so Windows and
   Linux builds don't need it. "On this Mac" runs that `install-mini.sh` in app
   mode (`KLEIO_HOST_MODE=app`), which copies the host, with the app's
   `ggnode` and `sidecar/`, into `~/Library/Application Support/Kleio/host-code/<VERSION>/`
   and starts it there. `publish-update.mjs` stages and signs it; a macOS
   `cargo build` or `tauri dev` needs it staged first (`pnpm --filter gg-app
stage:host`).

At runtime the Rust shell resolves the first two from the bundle in production and falls
back to the workspace in dev (`src-tauri/src/lib.rs`, `resolve_node` /
`resolve_sidecar`): a debug build, or `GG_NODE_BIN` / `GG_SIDECAR_PATH` being
set, keeps the dev PATH/workspace behavior.

### Excluded / external packages

Marked `external` and copied next to the bundle:

- `sharp` — native image codec (**required**; its platform `@img/sharp-*` binary
  is copied for the build OS/arch).
- `@mozilla/readability`, `linkedom`, `turndown`, `turndown-plugin-gfm` — used by
  web-fetch HTML→markdown.
- `unpdf` — PDF text extraction.
- `playwright`, `@huggingface/transformers`, `ogg-opus-decoder` — heavy optional
  deps that are **lazy-loaded** and degrade gracefully if a platform variant is
  absent.

Because each OS/arch bundle is built on its own CI runner, the copied `sharp`
binary always matches the target. Other-platform `@img/sharp-*` variants are
correctly skipped (they don't exist on the build machine).

## Build & verify locally

```bash
pnpm --filter @kleio/coder... build         # rebuild the engine and workspace dependencies
pnpm --filter gg-app stage:node             # download + stage the Node runtime
pnpm --filter gg-app bundle:sidecar         # esbuild bundle + copy externals
node gg-app/scripts/smoke-sidecar.mjs       # boot bundled node + sidecar, hit /state
# Mac distribution builds also require a fresh host (includes ad-hoc signing of capture):
pnpm --filter gg-app stage:host
# Mac only: read-only version, installer, path and executable checks
node gg-app/scripts/stage-host.mjs --check-only gg-app/src-tauri
pnpm --filter gg-app tauri build            # full installer
```

Stage the runtime + sidecar **before** `tauri build` (as above). The Tauri
`beforeBuildCommand` is only `pnpm build` (the frontend) — it deliberately does
NOT run `prebundle`, because on macOS the nested binaries are code-signed
between staging and bundling (see below); re-staging inside the build would
overwrite those signatures with unsigned files.

### Offline Mac resource verification

Use a detached build tree with current sources and a self-contained dependency tree.
Symlinking to another checkout can embed its path in esbuild module names even with a
scratch HOME. Do not reuse an ignored `host/` or `sidecar/` after a checkout change.
`VERSION` identifies a commit, not uncommitted edits: match the input files as well.
For an isolated build, replace `gg-app/src-tauri` in the check above with its resource root
(containing `host`, `binaries` and `sidecar`); run the check from the source checkout.

For unsigned resource tests, use the already built resources, not the signing commands
above. In a network-restricted sandbox with a disposable temporary directory, test both
relocated layouts using their bundled runtime, not a developer Node installation:

```bash
"$CONTENTS/MacOS/ggnode" gg-app/scripts/smoke-sidecar.mjs --mac-contents "$CONTENTS"
"$HOST_CODE/bin/ggnode" gg-app/scripts/smoke-sidecar.mjs --host-code "$HOST_CODE"
```

Use disposable copies only. These probes create a fresh home and loopback sessions;
they do not start the installed host or prove that a signed desktop app will launch.

### macOS code signing of nested binaries

Apple notarization requires every embedded Mach-O (the staged Node runtime and
the sidecar's native addons: sharp, libvips, onnxruntime, fsevents) to carry a
Developer ID signature + secure timestamp + hardened runtime. Tauri signs the
app shell and the `externalBin` it knows about, but not arbitrary
`bundle.resources`, so `publish:update` (and upstream's release workflow, between
cert import and `tauri build`) runs `scripts/sign-nested-macos.sh` to deep-sign
them. The app shell + Node runtime get the JIT / library-loading entitlements in
`src-tauri/entitlements.plist` (referenced from `bundle.macOS.entitlements`) —
without them a hardened-runtime Node crashes at launch.

## Window chrome

`titleBarStyle: Overlay` + `hiddenTitle` are macOS-only and are applied at
runtime in Rust (`window_chrome()` / `apply_mac_overlay`), not in the shared
`tauri.conf.json`. Windows/Linux keep native decorations. The webview tags
`<html>` with `platform-macos|windows|linux` (`src/platform.ts`) so the mac
traffic-light insets in `App.css` only apply on macOS — no dead left gutter or
top offset on Windows/Linux.

## Kleio releases on GitHub (`mac-release.yml`)

`.github/workflows/mac-release.yml` runs `publish:update -- --draft` on a GitHub-hosted
Mac, then publishes that draft after approval
([docs/releasing.md](../docs/releasing.md) has the whole procedure). It starts by hand
only, on `main` only. Releasing from this Mac, in the next section, is the backup.

### One-time setup

On the Mac that already releases Kleio, with `gh` signed in as the repository's owner:

```bash
node gg-app/scripts/setup-mac-release.mjs
```

It says what it will do and asks first. It creates two environments, each limited to
`main` and needing the owner's approval, and sends seven secrets to the first. They go
from the keychain to `gh secret set` on stdin: never printed, never an argument, never in
a file. macOS asks for the Mac password to export the Developer ID key; it takes that one
certificate and leaves the others alone. Run it again to replace the secrets, for example
after renewing the certificate or changing the app-specific password.

| Environment           | Holds                                                                                                                                                                                          | Used by                |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `mac-release`         | `KLEIO_MAC_CERTIFICATE`, `KLEIO_MAC_CERTIFICATE_PASSWORD`, `KLEIO_UPDATER_PRIVATE_KEY`, `KLEIO_UPDATER_KEY_PASSWORD`, `KLEIO_NOTARY_APPLE_ID`, `KLEIO_NOTARY_PASSWORD`, `KLEIO_NOTARY_TEAM_ID` | the build job          |
| `mac-release-publish` | nothing: it only asks for approval                                                                                                                                                             | the job that publishes |

To take the secrets back, delete the `mac-release` environment in the repository's
settings. If one may have leaked, also revoke it: the app-specific password at
account.apple.com, the certificate in the Apple Developer portal. A leaked updater key is
worse: whoever has it can sign an update, and changing it means every installed copy
has to be reinstalled by hand.

### What keeps it safe

- Pull requests can't start the workflow, and GitHub refuses both environments to any
  branch but `main`. Anyone who can push to `main` can change the workflow, so read what
  is on `main` before approving.
- Each job gets only the token rights it needs, and no token is left on disk. A dry run's
  build gets none. Actions are pinned to exact commits; Dependabot proposes updates.
- The certificate lives in a temporary keychain that is deleted at the end of the build,
  even when it fails or is cancelled. `mac-release.mjs` refuses to touch a keychain
  anywhere but on GitHub's own Macs.
- `publish-update.mjs` takes the secrets out of its environment before it builds, so
  package scripts never see them. Only Tauri gets the ones it signs and notarizes with.
- The Actions log is public. The Apple ID and every secret are kept out of it.

### The Mac it runs on

`runs-on: xcode-27` with Xcode 27.2, the same Xcode as this Mac, because the SDK changes
how macOS draws the app. When Xcode changes here, change `DEVELOPER_DIR` there. The job
stops at once if the image no longer has that version.

## Kleio releases from this Mac (`publish:update`)

`pnpm --filter gg-app run publish:update` builds, signs, notarizes and publishes
a Kleio release from this Mac as the GitHub release `kleio-v<version>`.

### One-time setup: notarization credentials

Make an app-specific password at account.apple.com → Sign-In and Security →
App-Specific Passwords, for an Apple ID in team `35MTH2SNXQ` whose Developer ID
agreements are accepted. Then store it, and the team, in the login keychain:

```bash
# The Apple ID is the account and the app-specific password the secret. Leave -w
# last with no value: security asks for the password twice, so it never lands
# in the shell history.
security add-generic-password -U -s kleio-notary -l "Kleio notarization" -a "YOUR_APPLE_ID_EMAIL" -w
security add-generic-password -U -s kleio-notary-team -l "Kleio notarization team" -a team -w 35MTH2SNXQ

security find-generic-password -s kleio-notary | grep '"acct"'   # the Apple ID, never the password
security find-generic-password -s kleio-notary-team -w           # 35MTH2SNXQ
```

The script also needs the Developer ID Application identity in the keychain and
the updater key (`~/.tauri/kleio-updater.key`, its password under the keychain
service `kleio-updater`). It checks the notary credentials with
`xcrun notarytool history` before building, and stops if the stored team is not
the signing identity's.

### What it does, in order

1. Builds the sidecar, Node runtime and host, and signs every Mach-O in them
   (`sign-nested-macos.sh`).
2. `tauri build --bundles app,dmg` with `APPLE_ID`, `APPLE_PASSWORD` and
   `APPLE_TEAM_ID` set from the keychain. Tauri signs the app, has Apple notarize
   it and staples the ticket, then makes the DMG and the update bundle
   (`Kleio.app.tar.gz` + `.sig`) from the stapled app.
3. Notarizes the DMG with `xcrun notarytool submit --wait` and staples it. Tauri
   only code-signs the DMG.
4. Checks, printing each result, and stops before uploading if any fails
   (`scripts/macos-release-checks.mjs`): `codesign --verify` on the app; every
   Mach-O inside has the hardened runtime, a secure timestamp and team
   `35MTH2SNXQ`, and `ggnode` and `gg-app` carry the Node entitlements;
   `stapler validate` and `spctl` (`source=Notarized Developer ID`) on the app,
   on the app unpacked from `Kleio.app.tar.gz`, on the DMG and on the app inside
   the mounted DMG; that the DMG kept its window layout; and the update's minisign
   signature against `plugins.updater.pubkey`.
5. Uploads `Kleio_<version>_aarch64.dmg`, `Kleio.app.tar.gz`, its `.sig` and
   `latest.json`.

Installed copies read `latest.json` and install `Kleio.app.tar.gz`. A fresh
download uses the DMG. Both hold the same notarized, stapled app, so Gatekeeper
opens it without a warning, even offline.

`--dry-run` does all of this but the upload; Apple keeps the notary submissions
privately, so it publishes nothing. `--dry-run --skip-notarize` builds and signs
without the credentials, skips notarization and the Gatekeeper checks, and ends
"NOT notarized: this build cannot be published". A real publish refuses
`--skip-notarize`.

`--draft` does all of it but the publishing: the four files wait on a draft release, and
`bundle/draft.json` records their SHA-256. `node gg-app/scripts/mac-release.mjs publish
<draft.json>` publishes that draft if main's CI passed on its commit and nothing on it
changed. GitHub releases this way. An option it doesn't know stops the script, so a
mistyped `--draft` can't publish.

Releases are Apple Silicon only: `ggnode`, the Rust app, the sidecar's native
modules and `kleio-link-host` are arm64 builds, and `latest.json` lists only
`darwin-aarch64`.

## Release pipeline (upstream)

Upstream's `release.yml` workflow was deleted when Kleio stopped taking upstream
code. Kleio releases only through the two sections above. The two below
describe that deleted workflow's secrets and signing setup and are kept only as
reference for a future Windows release workflow.

`.github/workflows/ci.yml`'s `app` job exercises the cross-OS spawn path on
every push/PR (stage + bundle + smoke + `cargo test`) without a full bundle.

### Protected release environment and required secrets (upstream)

Create a GitHub Actions environment named **`desktop-production`**, require the
release approvers there, restrict deployment to protected `v*` tags, and store
all secrets below in that environment—not as unprotected repository secrets.
The workflow validates the tag is on `main` and fails before building if any
target-required credential is missing.

Updater signing (every OS):

| Secret                               | Purpose                                                                                                    |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `TAURI_SIGNING_PRIVATE_KEY`          | minisign private key for updater signatures. **Must match** `plugins.updater.pubkey` in `tauri.conf.json`. |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | password for that key.                                                                                     |

If the updater key is lost, rotate both the key and the `pubkey` in
`tauri.conf.json` (old installs won't auto-update across the rotation).

macOS code signing + notarization (required on the macOS matrix leg; an absent
value fails preflight rather than publishing an unsigned build):

| Secret                       | Purpose                                                                    |
| ---------------------------- | -------------------------------------------------------------------------- |
| `APPLE_CERTIFICATE`          | base64 of the exported **Developer ID Application** `.p12`.                |
| `APPLE_CERTIFICATE_PASSWORD` | the password chosen when exporting that `.p12`.                            |
| `APPLE_SIGNING_IDENTITY`     | full identity name, e.g. `Developer ID Application: NAME (396M7LY29W)`.    |
| `KEYCHAIN_PASSWORD`          | any throwaway password for the ephemeral CI keychain.                      |
| `APPLE_ID`                   | Apple ID email used for notarization.                                      |
| `APPLE_PASSWORD`             | an **app-specific** password for that Apple ID (not the account password). |
| `APPLE_TEAM_ID`              | Apple Team ID — `396M7LY29W`.                                              |

## macOS signing setup for upstream's CI (one-time)

1. **Create a Developer ID Application certificate.** On your Mac, Keychain
   Access → Certificate Assistant → _Request a Certificate From a Certificate
   Authority_ to make a CSR. In the Apple Developer portal
   (Certificates, IDs & Profiles) create a **Developer ID Application**
   certificate, upload the CSR, download the `.cer`, and open it to install
   into your login keychain.
2. **Find the identity string:**
   ```bash
   security find-identity -v -p codesigning
   # → "Developer ID Application: NAME (396M7LY29W)"  → APPLE_SIGNING_IDENTITY
   ```
3. **Export the cert to a `.p12`** (Keychain Access → My Certificates →
   right-click the cert → Export), set a password (→ `APPLE_CERTIFICATE_PASSWORD`),
   then base64 it:
   ```bash
   openssl base64 -A -in cert.p12 -out cert-base64.txt   # contents → APPLE_CERTIFICATE
   ```
4. **App-specific password for notarization.** appleid.apple.com → Sign-In and
   Security → App-Specific Passwords → generate one (→ `APPLE_PASSWORD`). Never
   commit it; store it only as a GitHub secret. If one leaks, revoke and
   regenerate.
5. **Add all seven Apple secrets** plus both updater-signing secrets to the
   protected `desktop-production` environment, then push a `v*` tag that points
   to a commit on `main`. An environment reviewer must approve before the jobs run.

> Notarization uses the Apple ID path (`APPLE_ID` + `APPLE_PASSWORD` +
> `APPLE_TEAM_ID`). To switch to the App Store Connect API key path instead, set
> `APPLE_API_ISSUER` / `APPLE_API_KEY` / `APPLE_API_KEY_PATH` and drop the
> Apple ID trio.

## Follow-ups (not blocking functionality)

- **Windows code signing** — unsigned installers trigger SmartScreen. Add an
  Authenticode cert + signing step.
