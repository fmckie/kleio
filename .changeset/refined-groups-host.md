---
"@kleio/host": minor
---

Groups can say what they are for (`aim`) and who answers a message that names nobody (`answers`), and report when they need you (`waiting`); all three are optional, and a groups file the host can't read is now left alone instead of written over. A busy group saves its file once instead of queuing a save for every turn.
