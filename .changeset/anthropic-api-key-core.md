---
"@kleio/core": minor
---

Claude models use an Anthropic API key. The Claude sign-in is removed.

- The key has its own `auth.json` entry, `anthropic-api` (`ANTHROPIC_API_KEY`), so saving one never overwrites what is under `anthropic`. An API key saved there by an older version still works. A sign-in there is never chosen, refreshed or changed, even after the key is replaced or removed.
- `AuthStorage` gains `hasRetiredSignIn()`, `removeRetiredSignIn()` and `awaitsAnthropicKey()`.
- `checkApiKey("anthropic", key, ANTHROPIC_API_KEY)` asks Anthropic's free List Models endpoint, and explains a key that isn't tied to one workspace. Sign-in tokens and admin keys are refused without being sent.
- A refused Anthropic key is set aside instead of retried. A refused key made for a gateway is never sent to Anthropic to be checked again.
- Refreshing one provider's sign-in no longer writes back a key another window removed or replaced meanwhile.
- A damaged `auth.json` is reported without quoting any of it, because the quote could hold part of a key.
- **Breaking:** `loginAnthropic`, `refreshAnthropicToken`, the Claude Code version lookup and Claude plan usage are gone.
