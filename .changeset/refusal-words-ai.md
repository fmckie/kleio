---
"@kleio/ai": patch
---

Every refusal names its provider. A 403 reads "<Provider> refused this request" (and, when the provider answered with a web page, says it may not serve your region or network), a missing model "<Provider> doesn't offer this model to your account", and a request over the context "This conversation is too large for <Provider>". A refused key nothing can check (`ProviderError.keyCheckable === false`) is no longer told to check it again. New `providerName()`.
