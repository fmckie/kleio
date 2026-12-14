---
"gg-app": patch
---

Kleio recovers by itself when the host's engine restarts. Any call that meets the forgotten session makes the app check the host and start the window's session again from its conversation (one check per window at a time), and the window then reads its history again, ends a reply that was cut off (the engine's "A run was interrupted" row shows), and re-enables the composer. Chat, Motion, Code, Goals, AI Providers and Overview say "Reconnecting to <host>…" meanwhile and read again once it is back, instead of "Choose a projects folder", "No projects yet", a Try again that can't work, or the raw words "unknown session". A send or Stop that meets the restart says "Kleio restarted on <host>. Send it again." and puts the message back in the composer, and a sign-in cut off by the restart offers Try again once the session is back instead of asking to reopen Kleio.
