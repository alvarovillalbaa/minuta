# Transcription worker integration

Minuta checks WAV data and silence before loading Whisper. A missing transcript uses the same transcript error as blank, malformed, or oversized text. The worker keeps the initialized model for subsequent requests.

Two worker fixtures failed on the published base. They reproduced model loading for rejected audio and a generic error for a missing transcript. With the local worker fix and its regression fixtures applied to that base, all 47 unit tests passed on Node 22.23.5 and 26.8.2. [Published base](https://github.com/alvarovillalbaa/minuta/commit/aa70fe0ae2bbdf442889dd23d1cad660ecd7b226).

The worker tests use authored WAVs and a fixture model. The fixture loader uses the hook API available in Node 22.12, the package minimum. Node 26 issued a test-only deprecation warning for that API. Browser microphone permissions, WASM execution, and transcription quality were outside this run. [Node 22.12 module hooks](https://nodejs.org/download/release/v22.12.0/docs/api/module.html#customization-hooks).
