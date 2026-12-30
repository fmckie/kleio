# Using Claude with an Anthropic API key

Kleio connects to Claude with your own Anthropic API key. It no longer uses Claude sign-ins
(Free, Pro, Max, Team or Enterprise plans).

Anthropic says developers building products that interact with Claude should use API keys, and
does not permit third-party developers to offer Claude.ai login or to route requests through
plan credentials on behalf of their users. See
[Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance). This page describes
what Kleio does. It is not legal advice, and Anthropic has not reviewed or approved Kleio.

## If you signed in with Claude before

Your chats, projects and settings stay as they are. New messages to Claude need a key:

1. Create an API key for one workspace in the
   [Claude Console](https://platform.claude.com/keys/api-keys).
2. Add it in **Settings → AI providers → Anthropic**, or run `kleio-coder login` and choose
   Anthropic. `ggeditor login` works too: all three share `~/.gg/auth.json`.
3. Carry on with the same chats.

**Anthropic bills the key per token on your Console account, separately from any Claude plan.**
A Claude plan does not cover it. You can set a spend limit in the Console.

Prefer not to? Choose another provider with `/model` or in **AI providers**. Kleio never changes a
chat from Claude to another provider by itself. That includes a project where you picked a Claude
model and later removed the key. The `kleio-coder` terminal app can start with another connected
provider, and says so when it does.

Two exceptions apply once nothing of Claude's is on file. If you never chose a Claude model, or how
hard it thinks, new chats use another connected provider, as they do for any provider you disconnect.
`ggeditor` doesn't remember a model, so it does the same. While an old sign-in or a refused key is
still on file, it says so first.

## Which keys work

| You paste                                 | What happens                                                    |
| ----------------------------------------- | --------------------------------------------------------------- |
| An API key made for one workspace         | Works                                                           |
| An API key that isn't tied to a workspace | Refused with the reason. Create one for a single workspace      |
| An admin key                              | Refused. Admin keys manage an organization and can't run Claude |
| A Claude sign-in token                    | Refused before anything is sent                                 |
| A short-lived workload identity token     | Refused. It looks the same as a sign-in token. Use an API key   |

Kleio checks a key with Anthropic's free model list before saving it. If Anthropic can't be reached,
the key is saved anyway, and the first chat that gets a reply confirms it.

## What happens to the old sign-in

- It stays in `~/.gg/auth.json` with every value unchanged, because other apps can share that file.
  Kleio never sends, checks, refreshes or changes it.
- The key is saved beside it, under `anthropic-api`. Replacing, removing or losing the key never
  brings the old sign-in back into use.
- To delete it, open **AI providers → Anthropic** and choose **Remove old sign-in**. That removes
  only the sign-in. `kleio-coder logout`, and logging out of everything in `ggeditor`, remove it too,
  along with your other saved accounts and keys.
- An API key an older version saved under `anthropic` keeps working.

If Anthropic refuses a key during a chat, Kleio sets the key aside, says so, and stops. It does not
try another key, account or provider.

## Going back to an older version

Nothing here changes or deletes the old sign-in, so an older Kleio reads the same file. It ignores
the `anthropic-api` entry and may start using the sign-in again. Anthropic's terms still apply.

## For developers

- `loginAnthropic` and `refreshAnthropicToken` are gone from `@kleio/core`, `@kleio/coder/auth` and
  the editor. Use `checkApiKey("anthropic", key, ANTHROPIC_API_KEY)` and
  `AuthStorage.setCredentials(ANTHROPIC_API_KEY, …)`.
- `@kleio/ai` rejects a Claude sign-in token given as an Anthropic `apiKey` before any request. The
  `userAgent` stream option, which existed only for sign-ins, is gone.
- Anthropic requests carry Kleio's own `User-Agent`, which starts with `KleioCoder/`.
