// kleio: Kleio's own release notes, shown in the What's new window after the Mac
// app updates (WhatsNewModal.tsx, WhatsNewWindow.tsx). Upstream's CHANGELOG in
// changelog.ts stays as the upstream sync brings it; its versions are not Kleio's.
// Add an entry for each version published with `publish:update`, newest first.
import type { ChangelogEntry } from "./changelog";

export const KLEIO_CHANGELOG: ChangelogEntry[] = [
  {
    version: "2.4.0",
    date: "2026-12-21",
    items: [
      "Kleio is for your own devices. On a 2.4 host, standard devices can check connection status and disconnect. For chat and remote coding, grant admin access only to a device you own. Admin devices can run commands and use the host Mac’s files and signed-in accounts, including GitHub.",
      "Update the host before pairing. Updating a client alone does not restrict an older host. Review existing devices and revoke any you no longer trust. Kleio does not automatically promote standard devices.",
      "Host setup keeps older installations in place and stops if it cannot verify your saved state. If setup asks for recovery, keep your original Mac and files. Do not reset the host or delete its locks.",
      "Ordinary chat no longer checks Git on startup outside a worktree. Creating a GitHub repository now explains which Mac publishes your project.",
      "Each section introduces itself the first time you open it: what it does, with examples to start from. See them again from `Settings → General`.",
    ],
  },
  {
    version: "2.3.0",
    date: "2026-11-30",
    items: [
      "Kleio for Mac is notarized by Apple, so the download opens without a security warning. The last places still using the old name now say Kleio, including the `Motion` folder, now `Kleio Motion`.",
      "A new look across Kleio: sessions and their panels, plan review, `Motion`, `Goals` and `Home` all share one design.",
      "`Goals` give Kleio a long-running objective. It briefs you, asks what it needs, and runs its own team of workers. When a stretch of work finishes, the Workers view shows how it ended and what was checked.",
      "`Claude Fable 5.2` replaces Fable 5.1. It costs less ($8 in, $40 out per million tokens) and offers every thinking level, `xhigh` included. A session set to Fable 5.1 moves to Anthropic's default model.",
      "PDFs, Markdown, text, CSV files and pictures open in a viewer inside Kleio, wherever a file appears.",
      "`Settings → Setup` is a first-run checklist: add your keys and download the dictation model without leaving the app.",
      "Pairing is safer. A new device waits for an admin's Allow before it pairs over the link or learns where your host is, and a control credential works only on the device it was made for.",
      "Stronger guards on the agent: it stops destructive git and catastrophic shell commands, and warns when a tool's result tries to give it instructions.",
      "`/add-dir` and `/remove-dir` pick folders on your Kleio host when you're paired with one, not on this Mac.",
      "Kleio keeps your computer awake for at most `6 hours` at a time while it works.",
      "`Motion` checks a video's flash rate and gains brand-kit and video-QA skills.",
      "Security updates for bundled libraries, and the bundled Node is now `22.23.5`.",
    ],
  },
];
