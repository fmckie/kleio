# Contributing to Kleio

Thank you for helping. Bug reports, ideas, translations, clearer docs and code are all welcome, and
you don't need to be an expert.

## Before you start

- **Found a bug or have an idea?** [Search the issues](https://github.com/fmckie/kleio/issues) first,
  then open a new one if it isn't there.
- **Found a security problem?** Please don't post it publicly. [SECURITY.md](SECURITY.md) says how to
  report it privately.
- **Planning something big?** Open an issue and agree the approach first, so your time isn't wasted.
- **New here?** Look for the
  [good first issue](https://github.com/fmckie/kleio/labels/good%20first%20issue) label.

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## A useful bug report

Tell us:

1. What you did, what you expected and what happened instead.
2. Your Kleio version and macOS version.
3. How Kleio is set up: on one Mac, or a laptop or iPhone connected to another Mac.
4. A screenshot, if it helps.

Check for private things first. Remove API keys, pairing codes, names and anything from your chats
that you wouldn't want on the internet.

## Set up

You need [Node.js](https://nodejs.org) 22 and pnpm 10. To run the app you also need a Mac with macOS 14
or later and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Some Motion tests
use `ffmpeg`.

```bash
git clone https://github.com/fmckie/kleio.git
cd kleio
pnpm install
pnpm build
```

You can work on the engine and the host on Linux or Windows. The app needs a Mac.

On a Mac, start the development app with:

```bash
node gg-app/scripts/kleio/cli.mjs dev
```

It expects the checkout to be at `~/kleio`. It runs as **Kleio Dev**, with its own data and its own
host, so it stays apart from the Kleio you use every day.
[Kleio on a development Mac](docs/kleio-development.md) covers the rest.

## Where things are

| Folder                | What it is                                                     |
| --------------------- | -------------------------------------------------------------- |
| `gg-app`              | The Mac and iPhone app: React screens and a Rust (Tauri) shell |
| `packages/kleio-host` | The host: runs Kleio on your Mac and serves your other devices |
| `packages/kleio-link` | The encrypted link between your devices and the host           |
| `packages/ggcoder`    | The engine: sessions, tools and skills. Also the terminal app  |
| `packages/gg-core`    | Models, sign-in and other shared parts                         |
| `packages/gg-agent`   | The loop that runs an AI and its tools                         |
| `packages/gg-ai`      | Connections to each AI provider                                |

[How Kleio's code is organised](docs/architecture.md) goes deeper. If you work with an AI coding tool,
[AGENTS.md](AGENTS.md) gives it the project's rules.

## Make a change

1. Fork the repo and make a branch from `main`.
2. Keep it to one thing. Two small pull requests are easier to check than one big one.
3. Add or update a test when you fix a bug or change how something behaves.
4. If people using Kleio will notice the change, run `pnpm changeset` and describe it in plain words.
5. Run the checks:

   ```bash
   pnpm check
   pnpm lint
   pnpm format:check
   pnpm test
   ```

6. Open a pull request. Say what changed, why, and how you checked it. Add before and after pictures
   for anything people can see.

GitHub runs the same checks on Linux and Windows, and builds the app on a Mac too. They need to pass
before a change is merged. Please don't skip a test to get there.

It's fine to use AI to help. Read and test what it wrote before you send it.

## Translations

The README comes in several languages. The English one is the original. If a translation reads
badly or has fallen behind, a pull request that fixes only that file is very welcome.

## Licence

Kleio is [MIT licensed](LICENSE). By sending a change, you agree to release it under the same licence.

Only send work that you wrote, or that has a licence which allows this. Please don't copy code from
the current version of GG Framework, the project Kleio grew from. Its licence is now AGPL, which
doesn't fit an MIT project.
