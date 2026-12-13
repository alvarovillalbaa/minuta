# Transcription worker integration

Minuta checks WAV data and silence before loading Whisper. A missing transcript uses the same transcript error as blank, malformed, or oversized text. The worker keeps the initialized model for subsequent requests.

On [the published base](https://github.com/alvarovillalbaa/minuta/commit/aa70fe0ae2bbdf442889dd23d1cad660ecd7b226), two worker fixtures failed. They reproduced model loading for rejected audio and a generic error for a missing transcript. With the local worker fix and its existing regression fixtures applied to that base, all 47 unit tests passed on Node 26.8.2.

The worker tests use authored WAVs and a fixture model. Browser microphone permissions, WASM execution, and transcription quality were outside this run.
