// Where the audio goes: Deepgram's streaming speech-to-text, model Nova-3 (M20.3).

/**
 * The language spoken. English only for now: Nova-3 has a "multi" mode and other languages, but a choice of language is not built
 * (docs/later.md).
 */
export const DICTATION_LANGUAGE = "en";

/**
 * The stream's settings, an earlier study app's tuned values: 16 kHz, one channel, 16-bit sound; punctuation and formatting on; a
 * phrase is finished 300 ms after a pause; no half-finished phrases are sent (they are not shown, so they would only be noise).
 */
export const LISTEN_URL =
  "wss://api.deepgram.com/v1/listen?model=nova-3&encoding=linear16&sample_rate=16000&channels=1&smart_format=true&punctuate=true&endpointing=300&language=" +
  encodeURIComponent(DICTATION_LANGUAGE);
