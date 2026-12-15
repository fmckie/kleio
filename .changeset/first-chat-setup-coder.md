---
"@kleio/coder": patch
---

The app sidecar's Hugging Face search returns chat models whose templates advertise tool support, along with the selected file size and quantization. When the app confirms those details, the sidecar checks them again before downloading and asks for another review if they changed.
