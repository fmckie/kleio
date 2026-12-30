---
"@kleio/coder": minor
---

Use Claude with your own Anthropic API key. Claude sign-ins are retired. See `docs/claude-api-key.md` to move over.

- `kleio-coder login` asks for an Anthropic API key, says how it is billed and checks it before saving. A sign-in token or admin key is refused without being sent.
- An old Claude sign-in is never sent, checked, refreshed or changed. `kleio-coder doctor` leaves other apps' entries in `auth.json` alone.
- When Claude has no key, new chats stay on it and say what is needed if you had picked a Claude model, or if an old sign-in or a refused key is on file. So does Ken when he is pinned to Claude. Only the terminal app starts with another connected provider, and says so. Scheduled and background work stops with the reason.
- A key Anthropic refuses is set aside and the error is shown, in the app and the terminal. Nothing else is tried in its place.
- A key removed or replaced during a run is not used again, for the next reply or for summarising a long chat.
- Changing to another provider's model while a reply is running is refused in Telegram, ACP and agent-home, as the app already did. Before, the reply could carry on with one provider's key sent to the other. In Telegram, a switch that can't be made is answered in the chat instead of stopping the bot.
- The system prompt introduces the agent as Kleio Coder on Claude too. Existing Claude chats rebuild their prompt cache once.
- **Breaking:** `@kleio/coder/auth` no longer exports `loginAnthropic` and `refreshAnthropicToken`. It adds `askAnthropicKey`, `setAsideRefusedAnthropicKey` and `isRetiredSignIn`.
