---
"@kleio/coder": patch
---

Start faster and use less memory by loading TypeScript only when it is needed: for the first edit in a nested TypeScript project, or the first time a UI component is added. That first use takes slightly longer.
