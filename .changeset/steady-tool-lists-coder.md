---
"@kleio/coder": patch
---

Keep the prompt's tool lists steady when a tool loads mid-chat, so the next message no longer changes the text ahead of the whole conversation. Searching for a tool that is already loaded now finds it, instead of saying nothing matched, loading an unrelated tool or adding the same tool twice.
