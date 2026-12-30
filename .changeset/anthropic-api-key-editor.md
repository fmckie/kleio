---
"@kenkaiiii/gg-editor": minor
---

`ggeditor login` asks for an Anthropic API key instead of a Claude sign-in, says how it is billed and checks it before saving. An old Claude sign-in is left on file and never used. A key Anthropic refuses is set aside instead of retried, and a key made for a gateway goes to that gateway.

- **Breaking:** `loginAnthropic` and `refreshAnthropicToken` are no longer exported.
