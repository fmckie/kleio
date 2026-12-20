# Kleio on a development Mac

Use one trusted, full checkout at `~/kleio`, macOS 14 or later, the workspace Node and pnpm,
Xcode, a populated Rust toolchain and the installed workspace dependencies. Cargo runs offline.
Do not run unreviewed PR code locally. The commands never install missing dependencies.

## Everyday commands

Run these from any directory after setup. `kleio --help` lists the commands; each accepts `--help`.

| Command                 | What to expect                                                                                                                               |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `kleio status`          | Read-only checkout, branch, commit, changes, dev webview, Vite, private host, production version, free space, caches and recovery estimates. |
| `kleio dev`             | Start one native Kleio Dev session. If it is already running, edit in that checkout instead.                                                 |
| `kleio clean`           | Review recommendations, all paths or the deep preview. No changes.                                                                           |
| `kleio clean --dry-run` | Noninteractive numbered inventory. Add `--deep` to preview warm compiler files.                                                              |
| `kleio install --check` | Check local promotion prerequisites without building, signing, quitting or replacing anything.                                               |
| `kleio install`         | Build and replace the production app with explicit approval. Not needed for dev edits.                                                       |

`status` checks local processes and listeners, not credentials or host APIs. Unknown or stale
status is not permission to start a competing session. The storage scan may take several seconds.

## Before linking

From the checkout, `node gg-app/scripts/kleio/cli.mjs --help` and
`node gg-app/scripts/kleio/cli.mjs clean` need only Node and the system tools.
You can also use the absolute script path from another directory. Use a normal interactive
terminal with a trusted PATH, not a shell with Node preloads. A child process cannot inspect its
parent's live aliases. In the **shell you will use**, run `type -a kleio` first. Stop if it finds
anything. Only with explicit approval run `pnpm kleio:setup`. Setup checks for Node, a fresh
interactive login zsh's aliases, functions and PATH, and the caller's PATH. It requires an
existing, user-owned `~/.local/bin` already on both paths. It pins the repository and Git
directory identities in `~/Library/Application Support/KleioBuild/checkout` and refuses to
replace even a dangling link. Check `type -a kleio` again from an unrelated directory in a new
Terminal and run `kleio status`. The only expected command is the symlink
`~/.local/bin/kleio`. No global package, daemon or startup-file edits are needed. To unlink,
explicitly run `pnpm kleio:setup --unlink`. A moved checkout or changed Git directory requires
review of the stored pin, not replacing an existing link.

## Daily work: `kleio dev`

Run once in the foreground. Reuse that session when editing; don't start a second host.
The app uses `Kleio Dev` / `com.kleio.app.dev`, a separate WebKit store, loopback Vite on
21420 and a private host on ephemeral ports. Do not point it at production. Sign in separately.
The private app and host homes, credentials, projects, logs and settings persist under
`~/Library/Application Support/Kleio Dev`. Never paste the handoff or host logs into chat.
This protects normal app paths, not against arbitrary code running as your Mac account.

- Frontend edits use HMR. Rust saves restart the native shell; save work first.
- The host and sidecar use the workspace Node and separate compilation banks. On compile errors
  the running backend stays up. Both jobs use the host CLI, so host edits reload both jobs
  without recompiling unchanged engine packages. Sidecar-only edits leave the host running.
  Check `typescript.log` in the dev cache and save again. A live
  turn or sign-in defers the restart. A failed startup or port conflict is not an invitation to
  attach to an existing server.
- Quit the app or use Ctrl-C. For a leftover `.lease`, first verify its owner, child processes,
  open files and working directories. Don't kill by process name or blindly break a lock.
- The older `dev-host.mjs --app` harness is for throwaway first-run and pairing tests. Plain
  `tauri dev` does **not** provide these isolation guarantees.

## Disk and verification

Below 40 decimal GB free expect a warning. Each expensive stage needs its estimated extra space
plus a 10 GB reserve. The starting minimum is 20 GB for dev/check and 25 GB for install, plus
copy/rollback allowances. Unknown capacity blocks builds, not review. Never start a build to fix
an emergency space shortage.

`kleio clean` and `kleio clean --dry-run` only report. `--deep` is also only a preview. In an
interactive audit, press Enter for recommendations, `a` for all rows or `d` for a deep preview.
Review fresh numbered paths, activity and skip reasons, not previous estimates. `kleio clean
--apply` asks for exact rows and confirmation; `kleio clean --deep --apply` asks twice. Review
both the per-path change and overall free space before/after an approved run. Only unchanged,
manifest-matched `.o`, `.d`, `.rmeta` and `.rlib` files under a managed verification slot's
`target/debug/deps` qualify for unlinking. Cleanup must hold the Cargo locks and checks for
open files again before each unlink. Unmarked worktree targets, mixed directories, dependency installs, the
main target, app state, signing material, releases and manual backups are not removal candidates.
A surplus verified CLI backup can go to Trash with deep confirmation, but is not counted as
recovered space. The two newest copies are protected.

The audit separates **eligible recovery** from **retained worktree outputs**. Shared lockfiles
flag possible duplicate dependencies, not proof that a dependency tree is disposable. A zero
standard estimate is normal with only active builds, recent verification files or legacy paths.
On APFS the audit asks for private file extents, ignoring shared hardlinks. Where unavailable,
the eligible estimate uses allocated size as an upper bound. Snapshots and other writers can
make net free bytes different from this estimate. If interrupted, rerun
the preview. Never use broad recursive deletion to finish a partial job.

Use `node gg-app/scripts/kleio/verify.mjs app` or replace `app` with `link` for an isolated
`cargo check --tests`. Link enables `--features host` to cover the host binary and integration
targets. One verification slot per crate lives in `~/Library/Caches/KleioBuild`.
An incompatible slot is refused rather than silently replaced. After 14 days a cold slot's
verified outputs appear in the normal review. `--discard-new` requires per-run confirmation
and only considers that run's new compiler files. Daily dev retains the main incremental target;
local installs use separate release targets. Ad hoc Cargo commands are outside these budgets.

## Local promotion and recovery

Finish your own dev session before an install preflight. `kleio install --check` examines the
working tree, dependencies, disk, session and recovery guards, local host, installed bundle and
nested signatures, signing identity and rollback capacity. It neither acquires a build lease nor
quits an app. Passing preflight does not verify a future build or authorize replacement.

`kleio install` is a deliberate local promotion, **not** a publish command. Review the branch,
commit and dirty inputs, including untracked files. It requires a matching Developer ID, write
access to Applications and same-volume recovery space. It runs the build checks, stages the
runtime, sidecar, capture helper and Link, signs and verifies the app only. It never uses an
updater private key or submits an app to Apple. A notarized installation blocks a new promotion
until separate consent and a notarization workflow are arranged. A detected local host may
share real user state and needs a separate migration decision. No host migration or auto-deploy
is part of this workflow; a remote host continues to run its own code.

Only the verified `/Applications/Kleio.app` may be quit gracefully and exchanged. New local
builds must acknowledge the launch fingerprint from a rendered webview and survive observation;
older, non-CLI backups have only native launch checks. An offline host is not itself a failed
launch. A failed launch attempts to restore the original bundle without reverting user data.

Use `kleio install --rollback` to exchange with the newest verified previous bundle or recover
an interrupted transaction. If only abandoned install leases remain, this command instead
checks owner PIDs and activity, asks for confirmation to release those locks, then stops without
swapping the app. It will not release dev locks. Incomplete pre-journal copies in `staging-*`
are retained for inspection and do not count as backups. Keep the journal and both bundles under
`~/Library/Application Support/KleioBuild` intact until recovery completes. If confirmation,
identity, quit or verification fails, stop and review rather than forcing the swap. Two previous
bundles are kept; a third can exist during promotion. Rotation moves only the oldest verified
CLI backup to Trash with explicit consent. Declining keeps it and blocks another promotion.
Manual backups are never rotated. The private build log is in `install-app/build.log` under
the cache. Exit 2 means usage/cancellation, 3 insufficient capacity, 4 a session conflict;
other failures return nonzero.
