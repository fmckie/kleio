# AGENTS.md

Read `docs/architecture.md` first — it is the authoritative project context (package
boundaries, app architecture, workflows, gotchas).

## Kleio terminal workflow

- Check `kleio status` first. Default to `kleio dev` on a trusted Mac and reuse the running
  session. Never start a second host. Without a link use `node gg-app/scripts/kleio/cli.mjs dev`
  from the root. Never use production Kleio or GG Coder as a dev target.
- For Rust checks reuse `node gg-app/scripts/kleio/verify.mjs app` (or `link`). Do not create
  independent checkouts or targets just to verify a change. Retain one slot per crate; report its
  location on handoff. After 14 days its verified compiler files qualify for review, not automatic
  removal. Heed the 40 GB warning and build reserves.
- Use `kleio clean` for requested maintenance; start with `kleio clean --dry-run`. Never discard
  files, run setup, apply cleanup, promote via `kleio install` or roll back without explicit
  approval for that action. `kleio install --check` does not install. See
  [development and recovery](docs/kleio-development.md).

## Commands

- Install: `pnpm install`
- Build all: `pnpm build` (build order matters: gg-ai → gg-agent → ggcoder)
- Typecheck: `pnpm check`
- Lint: `pnpm lint` (fix: `pnpm lint:fix`)
- Test all: `pnpm test` (single package: `pnpm --filter @kleio/coder test`)

## CI

CI lives in `.github/workflows/` and **must stay green**. `ci.yml` runs
build + typecheck + test + sidecar smoke. Every pull request runs the test and
verify jobs on Linux and Windows, and the app job on Linux, macOS and Windows.
The full test suite on macOS runs only after merge (push to `main`), daily and
on manual runs, so it **must pass locally on a Mac (`pnpm test`) before a PR
merges**. This is because of the macOS runner shortage that began on 30
November 2026; revisit it when capacity returns. The Windows leg is a blocking
gate; never make it pass with `continue-on-error` or skipped tests. Mac releases run
from the `mac-release.yml` workflow, or from a Mac with `publish:update` as the backup;
see `docs/releasing.md`.

Never commit with `--no-verify`.
