<p align="center">
  <img src="gg-app/src-tauri/icons/kleio/icon.png" alt="Kleio app icon" width="128">
</p>

<h1 align="center">Kleio</h1>

<p align="center">
  <img src="docs/screenshots/kleio-home.png" alt="Kleio for Mac's Home screen, with buttons for Chat, Code, Motion, Goals, Specialists and Voice agent">
</p>

<p align="center">
  <strong>Every AI. One app. You drive.</strong>
</p>

<p align="center">
  <a href="https://github.com/fmckie/kleio/releases/latest"><img src="https://img.shields.io/github/v/release/fmckie/kleio?display_name=release&style=for-the-badge&label=Download%20for%20Mac" alt="Download the latest Kleio for Mac"></a>
</p>

Apple silicon Mac (M1 or later)? Open the `.dmg` under **Assets**, drag Kleio to Applications,
then open it there. [Get to your first chat](#install).

Everybody uses AI. If you want to be ahead of everybody, you use Kleio.

I'm a developer and I use AI every day. Kleio is the app I wanted: more out of every token, and
the job done faster and done right.

## The problem

Use Claude's app and you get Claude. Use Codex and you get OpenAI. Cursor gives you a menu, but on
Cursor's plan and Cursor's limits.

You live inside their design. It's expensive. And your usage runs out fast.

**Kleio puts you back in the front seat.**

- **Your choice of AI.** Sign in with the plans you already pay for, add an API key, or run a model
  on your own Mac. [See the list](#your-choice-of-ai).
- **Open source.** MIT licensed. Read it, change it, make it yours.
- **Always moving.** Kleio is actively developed and new features land constantly.
  [See what's new](https://github.com/fmckie/kleio/releases).

## What Kleio is

Kleio is a personal AI app for your Mac. It brings the best ideas from across AI into one place:
bots like Grok's, a voice agent, animated videos, long-running goals and a coding agent.

The Mac where Kleio runs is called your **host**. It can be your laptop. If you want work to
continue with the lid closed, run Kleio on a separate Mac that stays awake instead.

## Proof

Kleio's engine is **GG Coder**, the coding agent from Ken Kai's
[GG Framework](https://github.com/KenKaiii/gg-framework). He raced it against 19 other coding
agents, all on the same AI model. It finished first and used the least.

| Agent              | Time for the full suite | Usage per suite | GG Coder compared          |
| ------------------ | ----------------------- | --------------- | -------------------------- |
| **GG Coder**       | **99 s**                | **$0.015**      |                            |
| Codewhale          | 110 s                   | $0.022          | 10% faster, 32% less usage |
| Kimi Code          | 120 s                   | $0.029          | 18% faster, 47% less usage |
| GitHub Copilot CLI | 125 s                   | $0.027          | 21% faster, 44% less usage |
| Goose              | 126 s                   | $0.021          | 22% faster, 27% less usage |
| ForgeCode          | 138 s                   | $0.042          | 28% faster, 63% less usage |
| Claude Code        | 141 s                   | $0.039          | 30% faster, 60% less usage |
| Factory Droid      | 144 s                   | $0.026          | 32% faster, 40% less usage |
| Crush              | 153 s                   | $0.038          | 36% faster, 59% less usage |
| Dirac              | 154 s                   | $0.030          | 36% faster, 48% less usage |
| Mistral Vibe       | 155 s                   | $0.037          | 36% faster, 58% less usage |
| DeepSeek-Reasonix  | 157 s                   | $0.026          | 37% faster, 40% less usage |
| Oh My Pi           | 167 s                   | $0.031          | 41% faster, 50% less usage |
| Xum                | 172 s                   | $0.047          | 43% faster, 68% less usage |
| Prime Agent        | 176 s                   | $0.031          | 44% faster, 51% less usage |
| Docker Agent       | 176 s                   | $0.023          | 44% faster, 33% less usage |
| Deep Agents        | 189 s                   | $0.041          | 48% faster, 62% less usage |
| Hermes Agent       | 191 s                   | $0.040          | 48% faster, 61% less usage |
| Qwen Code          | 212 s                   | $0.063          | 54% faster, 76% less usage |
| jcode              | 236 s                   | $0.058          | 58% faster, 74% less usage |

<sub>Every agent on Claude Haiku 5.5, across more than 3,000 test runs. The table is one race on 25 October 2026: 7 tasks, 5 runs each, every agent on a current version.</sub>

The table and the note under it are Ken Kai's, unchanged, from
[his README](https://github.com/KenKaiii/gg-framework/blob/c1aa287bdeea5243dfc8091dd6efa6d649449146/README.md).
To be straight about it:

- This is GG Coder's result, not Kleio's. Kleio itself has not been raced.
- Kleio's engine comes from an earlier GG Coder release, with selected later fixes and my own
  changes. [UPSTREAM.md](UPSTREAM.md) has the details.
- Ken Kai has run a newer race since. His
  [current README](https://github.com/KenKaiii/gg-framework#readme) has it.

## The tour

Home has six buttons. Here is what each one does for you.

### Chat

Talk to the AI you picked, and switch model whenever you like. Set up Brain and Kleio remembers
what matters about you.

### Code

Point Kleio at a project and hand it the work. It reads, writes and runs commands in your project
folder on the host. Its command checks are safeguards, not a sandbox. Tools and shell commands run as
the host user and can use accounts signed in there, including GitHub.

Stuck in the middle of a build? Start a message with `@help`. Helper answers while the build keeps
going. It can read your project, but it can't change it.

### Motion

Describe a video and Kleio makes it: a product launch, an app walkthrough, a video of your website,
a before and after. It asks a few plain questions, builds the animation and hands you a finished
MP4.

### Goals

Give Kleio an objective that is bigger than one sitting. It briefs you, asks for what it needs,
then runs its own team of workers. When a stretch of work ends, you see how it ended and what was
checked.

### Specialists

Kleio's answer to Grok's bots. Give each one a name and a job: the morning news at 7:30, a weekly
meal plan, research when you ask. Write the timing into the job and Kleio sets the schedule. Put
several in a group chat and they work on it together.

The cheeky part: each specialist gets its own AI. Run your researcher on a private model and your
writer on Claude.

### Voice agent

Press ⌘⇧B and talk. Kleio tells you what finished, what failed and what needs you. It shows reports
and documents while you talk. It writes prompts for you, reads them back and sends them only when
you say yes.

Voice needs your own OpenAI API key.

### Your choice of AI

Connect as many as you like in **Settings → AI Providers**. Then pick a model for each chat, each
coding session and each specialist.

| Connect                                                         | How                                                    |
| --------------------------------------------------------------- | ------------------------------------------------------ |
| Claude (Anthropic)                                              | Sign in. Uses your existing plan                       |
| ChatGPT (OpenAI)                                                | Sign in. Uses your existing plan                       |
| Grok (xAI)                                                      | Sign in with SuperGrok or X Premium, or add an API key |
| Kimi (Moonshot)                                                 | Sign in with a Kimi For Coding plan, or add an API key |
| Z.AI (GLM), MiniMax, DeepSeek, Sakana, OpenRouter, Hugging Face | Add an API key                                         |
| Xiaomi MiMo                                                     | Add a Token Plan or API Credits key                    |
| Ollama                                                          | Runs on your host. No key                              |
| LM Studio, llama.cpp, vLLM or any OpenAI-compatible server      | Add its address                                        |
| Tinfoil                                                         | Set up on your host                                    |

### Kleio for iPhone (coming soon)

While your host is awake and connected, Kleio for iPhone lets you
check in, answer questions and send new work from wherever you are. It runs on my own phone today.
A public release is coming soon.

## Worried about privacy?

You have two ways to keep your chats away from the big AI companies.

**Use Tinfoil.** Tinfoil is a private AI cloud. Your prompts are processed inside sealed hardware
that even Tinfoil can't read, and its code is open so you can check that instead of trusting it.
Tinfoil is set up on your host, by hand for now, and Kleio marks its models **Private**.
[More about Tinfoil](https://docs.tinfoil.sh/introduction).

**Or run a model yourself.** Install [Ollama](https://ollama.com) on your host and Kleio finds it.
Want a different model? Search Hugging Face inside Kleio and download one into Ollama. The model
runs on your own Mac, so your chats stay on your machine.

Two honest notes. The voice agent runs on OpenAI, so what it reads goes to OpenAI. And when you
pick a cloud provider, your messages go to that company.

## Install

[Download the Mac app](https://github.com/fmckie/kleio/releases/latest) by choosing the file ending
in `.dmg` under **Assets**. Open it, drag Kleio to Applications and open Kleio there.

**Version 2.3.0** opens with **Pair with your host**. It needs an existing host or
[manual setup](packages/kleio-host/README.md#install-on-the-mini).
[Pairing instructions](packages/kleio-host/README.md#pair-a-device).

### First chat in Kleio 2.4.0 (release candidate)

For a new installation only. If you already have a host, keep it and its data. Do not reset it
or remove locks to retry setup. A verified upgrade and recovery path is still required.

1. On an Apple silicon Mac with macOS 14 or later, connect to the internet and choose
   **Get started on this Mac**. Kleio sets up a background service and reopens. No second Mac needed.
2. Choose your AI and sign in with a supported account. No separate API key needed. Your provider
   may require a paid plan and receives the messages you send it.
3. Type a question or edit a suggestion, then send it.

**Want work to continue when you close your laptop?** On a Mac you can leave awake, follow the
same setup. Update the host first; changing just the client cannot restrict an older host.
Pair only your own devices. Standard access on a 2.4 host allows status and disconnect only.
For chat and remote coding, in **Settings → Connection → Pair a device**, select **Grant admin
access to my own device for chat and remote coding**, then **Show pairing code** and
**Copy pairing text**. Keep it private. On the new laptop, choose **Connect to another Mac**, paste the
text and confirm the host. Approve the laptop on the other Mac only if the device codes match.
Admin devices share chats and files, can manage devices and can publish using the host's
GitHub account. Review paired devices and revoke any you no longer control. Standard devices
are never promoted automatically. The first Mac runs Kleio and stores the conversations. If it sleeps or disconnects, wake it and
restore its connection. Let the laptop reconnect before trying to pair again.

Kleio for Mac updates itself. There is no Intel, Windows or Linux release.

## Links

- [Download Kleio for Mac](https://github.com/fmckie/kleio/releases/latest)
- [What's new](https://github.com/fmckie/kleio/releases)
- [Host setup and pairing guide](packages/kleio-host/README.md)
- [Kleio Coder, the same engine in your terminal](packages/ggcoder/README.md)
- [How Kleio for Mac is signed and released](gg-app/DISTRIBUTION.md)
- [Report a bug](https://github.com/fmckie/kleio/issues)

<details>
<summary>Build from source</summary>

You need Node.js 22, pnpm 10 and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
git clone https://github.com/fmckie/kleio.git
cd kleio
pnpm install
node gg-app/scripts/kleio/cli.mjs dev  # trusted ~/kleio checkout, macOS 14+
```

For daily work, use [the isolated Mac workflow](docs/kleio-development.md): `kleio status` to
check the active session and storage, `kleio dev` to edit, `kleio clean` to review storage,
and `kleio install` only for explicit local promotion. Use `kleio install --check` to check
prerequisites without changing the installed app.
For throwaway first-run testing, see
[Develop against a local host](packages/kleio-host/README.md#develop-against-a-local-host).

```bash
pnpm build      # build all packages (gg-ai → gg-agent + gg-core → ggcoder)
pnpm check      # typecheck
pnpm test       # vitest
pnpm lint
```

Kleio for iPhone builds from here too. It needs Xcode, your own Apple developer team and iOS 18 or
later: `DEVICE=<udid> pnpm --filter gg-app ios:device`.

</details>

## Credit

Kleio is built on [GG Framework](https://github.com/KenKaiii/gg-framework) by Ken Kai. I did not
design it from scratch. I took his engine and his app and reshaped them into Kleio, then added the
host, the link between your devices, specialists, voice and the iPhone app.

Where Kleio came from, what it took and where the line sits are in [UPSTREAM.md](UPSTREAM.md).

Kleio is MIT licensed. [LICENSE](LICENSE) keeps Ken Kai's original copyright notice alongside
Kleio's.
