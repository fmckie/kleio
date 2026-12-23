# UI-library integration: engineering limitations

Snapshot: 22 September 2026. Base revision: `ec29187fabda3767663e0ff815423307ed3420a6` plus working-tree changes.

**Engineering guidance, not legal advice. This is not a whole-product compliance review.**

## Scope

Public Bklit/Kokonut component discovery, supporting shadcn source, and Motion API guidance. No customer data or paid assets are needed for this feature. Bklit Studio and Motion+ assets are excluded.

## Feature-specific register

| ID | Concern | Evidence | Control / remaining limitation |
| --- | --- | --- | --- |
| UI-1 | Public source is not proof of production rights | CODE: registry attribution and dependency reporting | Preserve source notices; record hosted payload hashes separately from inventory revisions. Verify the applicable upstream license before distribution. |
| UI-2 | Dependency licenses can differ from component licenses | CODE: adoption flags Iconists | Nonstandard/unknown dependency terms need independent review. This feature does not implement a full transitive license scanner or certify rights. |
| UI-3 | Paid-library content | CODE: exact public registry URL allowlist | No Studio/Motion+ asset endpoints or installers are supported. Public registry contents still require review. |

## Implemented controls

The adoption plan reports provenance, dependencies, styling requirements and attribution. It preserves source text except explicit import relocation and separately recorded hash-gated compatibility patches. It never runs registry install commands or lifecycle scripts.

## Before production distribution

Review the current upstream and dependency license texts, preserve required notices, and obtain legal advice for unclear/nonstandard terms. Hosted payloads can change independently of pinned inventory revisions; equivalence is not claimed. No whole-product privacy, consumer-contract, accessibility or jurisdiction review was performed here.

## Mac 2.4.0 personal-device release review · 21 December 2026

Base `8ce2111ae74a0ad5c3f29d86bf122983214b96fc` plus private working changes and the 37-file frozen overlay. Engineering guidance, not legal advice. The September component entry above is historical and was not revalidated here. This review covers the Mac app and bundled personal host, not the website, phone distribution, public infrastructure, earlier hosts or paid upstream components. No live accounts or current-law lookups. [S] August/October 2026 reference snapshot; [U] verify applicability and terms before relying on them.

Confirmed: private host on the user's Mac, optional remote access, AI providers, local chats and memory, files, optional audio, device records, network addresses and task logs. No Kleio money movement, payout, public feed, third-party tracking pixel, regulated decision or voice-identification workflow identified in this flow. AI tooling can transmit private files and create media. Assumptions: future public download, real data, possible US/EU/UK users including minors, no verified legal entity. Personal use does not make vendor processing disappear.

| # | Checklist item | Result | Evidence / boundary |
|---|---|---|---|
| 1 | Secrets and exclusions | fail | .gitignore:10 covers .env; no key artefact identified in candidate scan. Common signing-key extensions not explicitly excluded. |
| 2 | Client database row policy | n-a | File registry and host API, no client database SDK in this path. |
| 3 | Server authorization | pass | Host denies standard dispatch, tests include known sessions and revocation. Only on updated hosts. |
| 4 | Rate limits | pass | Pair codes lock after five failures; operator challenges bounded. No open model endpoint found. |
| 4b | AI spend | fail | Admin work uses the owner's providers. No overall cost ceiling established. |
| 5 | Webhooks | n-a | No inbound payment or event webhook in reviewed journey. |
| 6 | Input | pass | Bounded reads, explicit method/path policy and role validation in host.ts; not a general parser audit. |
| 7 | Object storage | n-a | No public upload bucket here. |
| 8 | CORS | n-a | No public browser API in this release; loopback host checks request host and token. |
| 9 | Sessions | pass | Device bearer, link-key binding and revocation, not browser session cookies. |
| 10 | Headers | n-a | No public document server under review; Tauri is not a hosted site. |
| 11 | Logs | fail | Removed URL/error interpolation on host request failure and preview filenames. Device names and IDs remain. |
| 12 | Dependencies | fail | Locked offline build is not a current advisory check. |
| 13 | Admin access | pass | Device role from registry or local verified operator; historical control data cannot promote devices. |
| 14 | Browser CSRF | n-a | No ambient login cookie used for these calls. |
| 15 | Object authorization | pass | Server rejects known owner session and project paths for standard devices; owner devices share one account. |
| 16 | Transport | pass | Local loopback and key-bound Link in code. No external transport test. |
| 17 | Recovery | fail | Verified fixtures only. No approved production recovery anchor or tested live restore. |
| 18 | Deletion | fail | Device removal and memory controls are not erasure of host history, provider data and backups. |
| A1 | Personal information | fail | Pairing and About explain host and recipients, not full terms and rights at collection. |
| A2 | Public page scripts | n-a | No public page in scope. |
| A3 | Login / incident readiness | fail | Provider sign-in and paired devices; no verified incident response owner or process. |
| A4 | Public web accessibility | n-a | Native app only. Desktop checks below. |
| A5 | Outbound email | n-a | No publisher mailing flow in scope. |
| A6 | Support form | n-a | No hosted support form here. |
| A7 | Log retention and transfers | fail | No confirmed schedule for host diagnostics, relay or downstream processors. |
| A8 | Entity | fail | Publisher and applicable jurisdiction not confirmed. |
| UI1 | Image alternatives | pass | PairingOffer.tsx QR role and text code. Scoped to pairing. |
| UI2 | Labels | pass | Labelled admin checkbox and pairing input tested. |
| UI3 | Keyboard | fail | Native buttons and checkbox; full keyboard-only setup/recovery path not verified. |
| UI4 | Contrast | pass | kleio-theme.css: #ff5c69 on #0c090a 6.60:1; #d3c9ca on same 12.25:1. Samples, not every state. |
| UI5 | Focus | fail | Theme has focus-visible styling; end-to-end visibility with sheets and errors unverified. |
| UI6 | Media controls and captions | fail | Optional voice controls exist; an equivalent accessible live experience not established. |
| UI7 | Language | pass | gg-app/index.html lang=en. |
| M | Minors | fail | No verified age control. |
| US-C | US consumer billing | n-a | No Kleio sale or billing path established. |
| EU-C | EU consumer billing | n-a | Same scope; reassess before monetization. |
| UK-C | UK consumer billing | n-a | Same scope; reassess before monetization. |
| US-P | US platform | n-a | Private files, no user-to-user publishing service identified. |
| EU-P | EU platform | n-a | No public hosted content service in scope. |
| UK-P | UK platform | n-a | No public or shared-user service in scope. |

### Risk register and actions

Evidence labels describe the reviewed control, not a legal determination. Unverified items below are open, not proof of a violation.

| ID | Severity | Evidence | Risk if left open → guard / action |
|---|---|---|---|
| 1 | HIGH | CODE | Signing files could enter source. Release engineer: keep keys outside the repository and enforce exclusions and a clean scan before signing. |
| 4b | HIGH | DEDUCED | Owner tools can run up a bill. Require bounded provider accounts for acceptance and verify caps before rollout. |
| 11 | HIGH | CODE | Device labels can identify users in support exports. Support: minimize and redact logs before sharing. |
| 12 | HIGH | DEDUCED | Newly disclosed dependency flaws may be missed. CI: review current advisories before signing. |
| 17 | BLOCKER | RUNTIME | Failed restoration can lose chats or revive credentials. Preserve earlier installation and disable rollout until independent ownership, checkpoint and physical restore are proved. |
| 18 | HIGH | DEDUCED | A removed device may leave copies behind. Document and test how owners remove each data class, including backups. |
| A1 | HIGH | CODE | Files, memory or speech may leave the Mac without enough notice. About and setup explain important flows; complete the notice below and link it before collection. |
| A3 | HIGH | DEDUCED | Lost devices may remain authorized. Assign response owner and rehearse revocation, provider invalidation and notification. |
| A7 | HIGH | DEDUCED | Logs may outlive intended use. Confirm processors, retention, transfer safeguards and deletion with each vendor. |
| A8 | LAWYER | DEDUCED | Users need a responsible publisher and contact. Confirm legal party, terms and applicable regions before distribution. |
| UI3 | MEDIUM | DEDUCED | A keyboard user could be stranded. QA: test Tab, Shift-Tab, Space, Escape and return focus at both sizes. |
| UI5 | MEDIUM | CODE | Focus can be lost under a sheet. QA: verify every interactive focus ring with keyboard and VoiceOver. |
| UI6 | MEDIUM | DEDUCED | Users may miss audio-only information. QA: verify equivalent text, mute and stop; check captions where applicable. |
| M | LAWYER | DEDUCED | Minors may send personal data to AI services. Determine audience, age safeguards and parental processes for each market before launch. |
| IP | LAWYER | CODE | About now includes font texts, credit and QR MIT notice. Verify rights to redistribute Alagard, QR adaptation, dependencies and assets in both signed outputs; retain proof. |
| AI1 | HIGH | DEDUCED | User-supplied recordings or images can involve others. Confirm authorization and acceptable-use controls before processing. |
| AI2 | LAWYER | DEDUCED | Synthetic output might be mistaken for human work. Review US disclosure rules and EU/UK disclosure and provenance requirements separately from content permission. |

### Private notice draft — not approved for publication

[Publisher and address] provides Kleio for your own devices. Your Mac holds your chats, memory, device records, files and task history. Owner devices can act as you, including through GitHub. Disconnection does not undo work or erase copies. The relay sees network addresses and times, not encrypted chat content. Your selected AI receives prompts and relevant context, potentially including files and memories. Optional voice can send audio to OpenAI. Connected services process the information required for your actions. Review access in Devices. [Describe host removal, backup expiry and provider deletion.] [Identify vendors, legal reasons for each purpose, destinations, safeguards and retention periods.] Contact [verified support and privacy contact] for [access, correction, objection, export, deletion and complaint procedures]. [State intended ages and supported territories.]

Next: verify publisher and vendor facts; finish independent upgrade and accessibility tests; obtain privacy, audience, AI and distribution-rights review before public distribution. Recheck date-sensitive US, EU and UK obligations with current primary sources. Earlier component register is not a clearance for the app.

## Brain profile and feature habits · 23 December 2026

Base `c37133f1` plus working-tree changes. Engineering guidance, not legal advice. Covers this change only; nothing above was re-checked.

| ID | Severity | Concern | Evidence | Control / remaining limitation |
| --- | --- | --- | --- | --- |
| BR-1 | MEDIUM | Memories now reach the AI provider used in Code, Motion and Goals, not only in chat | CODE: `chat-agents/profile.ts` | Only identity, preference and project memories, at most 600 characters. Health, relationship and uncategorised ones are excluded, and an edit or deletion applies on the next message. Categories are chosen by the model, so a sensitive fact filed under identity would be sent. Settings → Kleio says this. No separate off switch. |
| BR-2 | BACKLOG | A record of which features someone uses or ignores | CODE: `chat-agents/habits.ts` | Kept on the host in `kleio-habits.json`: feature names and a count up to 3, no content or times. Shown in Brain with a Forget button. It is part of the chat and voice prompts, so those providers see it. |
