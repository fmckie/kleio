---
"@kleio/ai": minor
---

Anthropic requests go out as Kleio, with an API key only.

- Requests carry Kleio's own `User-Agent`. The Claude Code identity block, headers and sign-in beta flags are gone. Caching, thinking, fast mode and the other API features are unchanged.
- A Claude sign-in token or admin key given as `apiKey` is rejected before any request. New exports: `anthropicCredentialKind` and `anthropicCredentialProblem`.
- **Breaking:** the `userAgent` stream option, which existed only for the Claude sign-in, is removed.
