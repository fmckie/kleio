---
"@kleio/agent": minor
---

A run on Claude stops when its Anthropic key has been removed or set aside, instead of carrying on with the key it started with. `resolveCredentials` may also return the `baseUrl` that belongs to a key, so a key replaced mid-run goes to its own endpoint.

- **Breaking:** the `userAgent` option, which existed only for the Claude sign-in, is removed.
