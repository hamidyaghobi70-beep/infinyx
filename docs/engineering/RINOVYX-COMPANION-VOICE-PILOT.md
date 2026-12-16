# RINOVYX companion voice controls — browser pilot

## Current implementation

The private companion page now has two optional browser-native voice paths:

- Speech input: the user presses the microphone button, grants microphone permission, and the browser's `SpeechRecognition` implementation transcribes Persian (`fa-IR`) into the message field. The user reviews and submits the text; recognition never submits a turn automatically.
- Speech output: the user explicitly enables "پاسخ صوتی". Assistant replies are read with `speechSynthesis`, preferring an installed Persian voice when available.

Both paths are progressive enhancements. Text chat remains usable when either browser capability is missing. The microphone control is disabled when speech recognition is unsupported. No audio recording or transcript is persisted by this page.

## Privacy and provider boundary

This is a browser capability, not a RINOVYX-hosted speech model. Browser speech recognition behavior is implementation-specific and may send audio to a browser vendor's speech service. Do not describe it as on-device, private, or fully self-hosted. Before enabling it for a customer pilot, provide a clear notice and verify the target browser's processing terms. Users must initiate recognition with a button press and can stop it.

Speech synthesis uses voices installed or exposed by the user's device/browser. Voice availability, pronunciation quality, and playback behavior vary by platform. No guarantee of a natural Persian voice is made.

## Next production-grade voice stage

Keep the UI contract stable while replacing browser-native recognition and synthesis with independently configurable adapters:

1. Self-hosted speech-to-text runtime, tested on the target hardware.
2. Self-hosted Persian text-to-speech runtime with licensed voice assets.
3. Explicit audio retention policy (default: no retention), transport encryption, size/duration limits, abuse controls, and consent.
4. Real-device tests on Android Chrome, desktop Chrome, Firefox, and Safari; unsupported combinations must fall back to text.
5. Latency, transcription accuracy, Persian pronunciation, CPU/RAM, and per-minute operating cost benchmarks.

Do not send raw audio to an external provider or enable a paid speech service without a separate product/privacy review and explicit approval.
