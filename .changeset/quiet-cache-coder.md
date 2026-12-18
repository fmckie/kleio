---
"@kleio/coder": patch
---

Trim stale tool output earlier after a cache expires, avoid small rewrites of warm history, and skip speculative cache warming when compaction is due. Cache status stays in the engine rather than interrupting the composer.
