# Release the Kleio desktop app

Do these steps in order. Stop before step 6 and wait for the owner to say go.

The version is set once, by the bump in step 2. Every later name comes from it:
the What's new entry, the release branch and the tag. Never type a version or a
tag by hand.

## 0. Start from main

```
git fetch origin
git switch --detach origin/main      # clean tree, nothing uncommitted
gh release list -R fmckie/kleio --limit 3   # the last desktop release: kleio-v<version>
```

## 1. Changesets (the npm packages)

`pnpm changeset status` lists what is pending for the five `@kleio` packages.
They are versioned `<engine>-kleio.<n>` and are released on their own track
(a `release/<version>` PR, then a `v<version>-kleio.<n>` tag). Don't run
`pnpm changeset version` for them: it drops the `-kleio` suffix. A package release
takes them in by hand, as `8eed1428` did. For a desktop-only release, leave them
pending.

## 2. Bump gg-app

```
pnpm --filter gg-app bump patch      # or minor / major
```

This moves every version field together (package.json, tauri.conf.json,
Cargo.toml and Cargo.lock, tauri.ios.conf.json, the Xcode project and both
Info.plists). It also raises the iPhone build number (`bundleVersion`) by one.
Never edit those fields by hand. Check that the new version and build number are
higher than those of the last release (`kleio-v<version>`, step 0). Skip the bump
only if main already holds a version that has never been published.

## 3. Notes in gg-app/src/kleio-changelog.ts

Add a release, newest first, whose `version` is exactly the bumped version. The
What's new window opens after an update only when a release has the app's version.
Give it a short title, one sentence, and at most five changes people will notice,
each a name and one line of at most 48 characters. No setup rules, warnings or
internal fixes: those belong where they apply. `kleio-changelog.test.ts` checks
the limits. Leave `changelog.ts` alone: it is upstream's and the upstream sync
rewrites it.

## 4. Release PR

Make a branch `release/kleio-<version>` with the bump and the notes. Run each
check on its own and read its exit code:

```
pnpm build
pnpm check
pnpm lint
pnpm format:check
pnpm test
pnpm identity:audit
```

Push the branch and open the PR into main. CI runs
`gg-app/scripts/version-alignment.test.mjs` on every OS. It fails if any version
field disagrees, or if the version changed and the iPhone build number didn't go
up. Merge once CI is green.

## 5. Show the owner, then stop

Report the version, the notes, the main commit that will be released (the
merged release PR), the checks, and whether main's CI is green on that commit.

Wait for the owner to say go.

## 6. Release on GitHub (after the owner says go)

[Release the Mac app](https://github.com/fmckie/kleio/actions/workflows/mac-release.yml)
does the whole release on GitHub's Mac. It needs its one-time setup first
([gg-app/DISTRIBUTION.md](../gg-app/DISTRIBUTION.md), "Kleio releases on GitHub").

1. **Run workflow**, on `main`. Leave **Dry run** ticked for a rehearsal that
   publishes nothing; untick it for the release. The first job stops in about a
   minute if the version is already out or a version field disagrees.
2. Approve **mac-release**. This lets the build use the signing secrets. The Mac
   builds, signs, notarizes and checks the app. A dry run ends here.
3. A release then holds the four files on a draft that only the repository's
   writers can see, and the last job waits. Look at the draft under Releases.
4. Once CI is green on that commit, approve **mac-release-publish**. The job checks
   CI, that the draft is untouched and that its files are the ones that were built,
   then publishes them. It doesn't build again.

Whatever goes wrong before the end, the release stays a draft:

| What happened                                                   | What to do                                                                                                                              |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| The build was cancelled after 15 minutes, before its first step | GitHub had no Mac free. **Re-run failed jobs**, later if need be.                                                                       |
| "CI has not passed on main"                                     | Re-run CI's failed jobs on that commit. When it is green, **Re-run failed jobs** on the release and approve again. The draft is reused. |
| The build failed after making the draft, or a file changed      | Delete the draft (`gh release delete kleio-v<version> -R fmckie/kleio`), then run the workflow again.                                   |
| "65 of the gods' pictures aren't in this checkout"              | Git doesn't carry them, so GitHub's Mac has none. Release from a Mac that has them, below.                                              |
| GitHub can't do it today                                        | Release from the Mac, below. Delete the draft first if there is one.                                                                    |

### Backup: release from the Mac

From that commit on main, with a clean tree, in a checkout that has the gods'
pictures (`gg-app/private-art`, which Git doesn't carry; both commands stop
without them):

```
pnpm --filter gg-app run publish:update -- --dry-run   # build, sign, notarize, verify; publishes nothing
pnpm --filter gg-app run publish:update                # publishes kleio-v<version>
```

`publish:update` reads the version from gg-app/package.json and makes the tag
`kleio-v<version>` on the pushed commit. It builds and signs the Mac app on this
Mac (Developer ID, and the updater key in ~/.tauri/kleio-updater.key), has Apple
notarize the app and the DMG, and staples both. It doesn't look at CI: check that
yourself.

Notarization needs two keychain items, set up once on this Mac (the commands are
in gg-app/DISTRIBUTION.md, "Kleio releases from this Mac"): `kleio-notary` (the
Apple ID and its app-specific password) and `kleio-notary-team` (`35MTH2SNXQ`).
Without them both commands stop before building. To see that they are there:

```
security find-generic-password -s kleio-notary | grep '"acct"'   # the Apple ID
security find-generic-password -s kleio-notary-team -w           # 35MTH2SNXQ
```

`publish:update -- --draft` stops at the draft, as GitHub does, and prints the
command that publishes it with the same checks.

### Either way

Installed copies offer the update in their banner. The iPhone isn't updated this
way: install it with `pnpm --filter gg-app ios:device` (or Xcode).

The dry run must end with "built, signed, notarized and verified", after every
check line says `ok`, including `spctl` with `source=Notarized Developer ID` for
the app and the DMG. A dry run that says "NOT notarized" (`--skip-notarize`)
can't be published. The release has four files:

- `Kleio_<version>_aarch64.dmg`: what new users download (Apple Silicon only)
- `Kleio.app.tar.gz` and `Kleio.app.tar.gz.sig`: the update installed copies fetch
- `latest.json`: what the updater reads
