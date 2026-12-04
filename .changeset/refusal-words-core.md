---
"@kleio/core": patch
---

A set-aside key says whether anything can check it: `RefusedKeyInfo.checkable` and new `canCheckKey(storageKey, key)`. False for Sakana and for MiniMax pay-as-you-go keys (`sk-api-`), whose balance endpoint answers a good key and a bad one alike; `recheckRefusedKey` answers `no_check` for those without a request.
