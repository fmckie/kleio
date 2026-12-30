---
"@kleio/agent": patch
---

A large file write no longer fails because the provider sent it in very small pieces. Before, Kleio could stop a healthy one after 20,000 pieces, ask for it twice more and then give up.
