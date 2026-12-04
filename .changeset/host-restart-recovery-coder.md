---
"@kleio/coder": patch
---

A saved conversation opens again while no provider is signed in, instead of the app sidecar refusing to create its session with "Not logged in". This is what Kleio does when the host's engine restarts before a model is connected; compaction of a conversation too large for the context waits for the first prompt.
