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
A new sandbox provisions its own operator. For ordinary Dev, confirm `pair Dev as owner`
in the terminal to authorize the local Dev client for chat, Code and shell as your Mac user.
Its private `owner.env` is separate from any earlier standard `app.env`. A rejected saved
pairing is not replaced automatically. Offline onboarding never requests this grant. A
legacy or damaged sandbox must not be deleted, reinitialized or silently upgraded: retain it
for [review](kleio-host-authority.md). Offline onboarding needs no host.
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

## Offline first run: `kleio dev --onboarding`

Check `kleio status` first. Both modes share one lease, Vite port and incremental Rust target.
Quit your existing Dev window before switching modes. Without the link, substitute
`node gg-app/scripts/kleio/cli.mjs` for `kleio` at the checkout root.

- `kleio dev --onboarding` opens Welcome in the native Dev app. `kleio dev` without flags
  still starts its private host and uses the ordinary paired Dev profile.
- `kleio dev --onboarding --resume` resumes the last simulated setup milestone. Interrupted
  installation or connection offers recovery, a paired Mac opens AI selection and completed
  setup opens Home. No checkpoint yet means Welcome.
- While the onboarding window has focus, hold **Control + Option** and press **W** for Welcome
  or **R** to resume without stopping Dev. Finish any typing first: these reload the window.
  The frontend still hot reloads; Rust saves can restart the native process.

Hold **Control + Option** and press a number **before** the action to change its next result.
The last shortcut wins, survives the simulated relaunch and is consumed once. Retry normally
for success, or press **Control + Option + 0** to disarm it.

| Action | Cancel | Fail |
| --- | --- | --- |
| Installation | 1 | 2 |
| Automatic connection | 3 | 4 |
| Sign-in | 5 | 6 |

The normal Cancel buttons also work. Use the real Get started button. The install steps,
connection, host, account and model responses are local simulations; reopening reloads the
same native window. ChatGPT finishes automatically. For Claude submit a dummy code such as
`demo`. **Never enter real credentials.** The catalogue and screens are real, but only these
two sign-ins are simulated. The exercise ends at the real focused composer. Sending, opening
external links, pairing a real computer, downloads and other services are unavailable.

One fixed home (`~/Library/Application Support/Kleio Dev/onboarding`) and a separate WebKit
store are reused. Opening Welcome leaves the previous checkpoint available until you start
setup again. Only the latest simulated milestone persists, not codes or drafts. This does not
reset or remove ordinary Dev or production profiles. There is no host or backend watcher in
this mode. The adapter is loaded only by Vite serve for this isolated profile; the native
onboarding window and its restricted commands are compiled only into the macOS Dev build.

### Administer this Mac (offline only)

With the **Kleio Dev** onboarding window focused, hold **Control + Option** and press a key.
Selecting a machine reloads Welcome. The selection survives the simulated relaunch, **W** and
**R** in this window. A new session defaults to **7**. The power information and authentication
responses below are fixtures, not readings or changes on your Mac.

| Key   | Scenario                                                                                        |
| ----- | ----------------------------------------------------------------------------------------------- |
| **7** | Maya’s Mac mini, Touch ID works, desktop may sleep                                              |
| **8** | Same Mac mini without Touch ID, simulated macOS owner confirmation                              |
| **N** | Mac mini with no available authentication method; admin actions stay locked                     |
| **9** | Maya’s Mac Studio, Touch ID works, always on (no sleep warning in Connection)                   |
| **B** | Maya’s MacBook Pro, Touch ID works, laptop and lid guidance                                     |
| **S** | Switch to a standard device already paired to Studio Mac, without changing the saved checkpoint |

1. Choose **Get started on this Mac** and wait for the simulated relaunch. At **Choose your AI**,
   select **Go to Home**. No AI provider is needed to manage devices. Open the Settings gear →
   **Connection**. Check the sleep disclosure and the advanced connection details (•••).
2. Choose **Show other devices**. On **7** and **8**, a simulated successful check opens a
   15-minute window automatically. No system prompt appears. Expect **This Mac (host)** and
   **No other devices paired.** The Mac app is a paired admin. The host operator is not a device,
   so there is no extra row to hide, announce or revoke. This does not migrate historical records.
3. Choose **Pair a device → Show pairing code**. The QR and text contain only an unusable demo
   envelope. **Copy pairing text** gives feedback but doesn't write to the system clipboard.
   Don't scan it or supply actual pairing data. Use the keys below instead.
4. Press **P**, wait for a poll (about 1.5 seconds), and compare **3F9 AC2** with the incoming
   device code, not the **D3V-…** pair code. **Allow** finishes on the simulated requester after
   about a second. **Deny** closes the offer without adding a device. Generate another to retry.
5. To see **New device paired**, leave the device registered. Switch away and refocus Kleio Dev
   at least a minute after its last check. The production notice checks on focus, not continuously;
   existing devices on its first look count as seen. Try **Review devices** or **Got it**. Expand
   the phone in Connection, choose **Revoke this device**, then **Keep** or **Revoke**.
6. Compare **⌘⇧K → Devices**: this existing pane also offers **Make the new device an admin**,
   the unlock deadline and **Lock**. Settings defaults to standard; check the explicit admin option only for a trusted owner device.

| Control + Option | During local administration                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **P** / **K**    | Incoming Maya’s iPhone (**3F9 AC2**) / MacBook Air (**B74 E1D**). Press both to contest the first claim.                             |
| **C**            | Close the unlock and cancel the next simulated authentication. Retry for normal success.                                             |
| **J** / **O**    | Reject / time out the next authentication. Each closes the unlock first.                                                             |
| **L**            | Lock administration now, including a confirmation still in progress.                                                                 |
| **X**            | Expire the unlock now. Quiet refresh won't prompt. The next protected action can unlock again.                                       |
| **E**            | Expire the displayed offer on the host. Before minting, arm a 10-second countdown instead of five minutes.                           |
| **Q**            | Requester quits waiting. Its claim stays on the host, but even Allow can't finish it. The same happens after two minutes of waiting. |
| **T**            | With a requester waiting, simulate another admin replacing the offer just as you decide. The stale decision is refused.              |
| **F**            | With a code showing, fail the next withdrawal. Select **Done** to see the warning.                                                   |
| **0**            | Clear armed outcomes, without reviving a retired code or a departed requester.                                                       |

**Done** or leaving the view normally withdraws an unredeemed, unapproved offer while unlocked.
Only one offer is live. A new one replaces the previous one. Reloading resets the synthetic
registry, offers and unlock. The profile is session-only; no extra persistent checkpoint is used.
This exercises UI and command responses, not hardware, transport, remote push delivery, actual
background jobs, independent operator recovery or changes to host settings.

### Connect to another Mac (Studio Mac)

Use only the synthetic inputs below. No host, Terminal, clipboard lookup, real pairing
text or account is needed. The simulator accepts this demo ticket, not a real Link ticket:

```json
{"v":5,"type":"kleio-pair","demo":"Studio Mac","code":"ABC-DEF"}
```

1. From Welcome choose **Connect to another Mac**. Paste the line and select **Use pairing text**.
2. Check **Studio Mac** and pair code **ABC-DEF**. Nothing is saved by checking the text.
   Select **Request connection** to start pairing. Back returns to the paste screen.
3. Wait for **Approve on Studio Mac**. Only approve if the *device* code is **582 319**.
   This wait does not approve automatically. Use the real Cancel button or Escape to cancel.
4. With Kleio Dev focused, hold **Control + Option** and press one of the following:

| Key while waiting | Simulated Studio Mac decision |
| --- | --- |
| A | Approve this device |
| D | Deny the request |
| E | Expire the ticket |
| I | Reject an invalid ticket |
| U | Report a previously used ticket |

Cancellation returns to an empty paste field. After rejection use **Try again** to return
there. Each fresh paste of the demo line simulates a newly issued ticket. An edited code
is also rejected during verification. None of these failures saves a pairing.

**Manual alternative:** Select **Use an address and code instead**, enter `https://studio.invalid`
and `ABC-DEF`, then press **Pair**. Ignore the normal Terminal instruction in this offline
exercise. An incorrect address or code leaves you in the form to correct it. Back returns
to pairing text. This path uses the address form's own confirmation, not Link approval.

**Other controls** (hold **Control + Option**):

- **L** at Welcome makes Link unavailable. Open Connect to another Mac to go directly to
  manual entry. Back now dismisses to Welcome. **0** at Welcome restores Link.
- **M** before pairing gives Studio Mac a working ChatGPT selection. This does not approve
  a request. **0** clears this setting and other armed outcomes. **W** and **R** also reset them.

On either successful route select **Restart now**. The window reloads with Studio Mac active.
Normally the existing **Choose your AI** screen names Studio Mac. With **M**, the saved model
opens the chat directly. **R** resumes the remote checkpoint, including its host identity;
a completed first chat returns to Home. **W** starts again at Welcome. Only the simulated
route and milestone go into the checkpoint, never the pasted text, device name or codes.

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
