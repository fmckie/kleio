---
"@kleio/coder": patch
---

Chats, coding sessions and goals can be given a name of their own (`POST /sessions/rename`, `POST /goals/rename`), and `GET /sessions/peek` reads a conversation's last words. Names are kept beside the saved conversations, which are never rewritten. A project now lists its newest 20 sessions instead of 5.
