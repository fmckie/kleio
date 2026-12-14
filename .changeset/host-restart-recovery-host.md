---
"@kleio/host": patch
---

When the engine restarts (an update, a crash) and forgets a session, the host now sends one last `kleio_session_gone` frame to every device stream of that session and ends it, instead of keeping the stream open with pings only. The app then learns at once that its session is gone and starts it again from its conversation.
