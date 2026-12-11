/*
 * pcm-capture: the microphone's audio path (copied from an earlier study app's worklet).
 *
 * It runs off the page's main thread (an AudioWorklet) and sends the page two kinds of message:
 *
 *   { type: "level", rms }    for every 128 samples (about 8 ms at 16 kHz): that stretch's loudness from 0 to 1,
 *                             which the level meter draws.
 *   { type: "audio", buffer } 2048 samples (128 ms) as 16-bit little-endian numbers (Deepgram's "linear16"), handed over
 *                             without copying. Deepgram wants 100 to 200 ms at a time. Silence is sent too, so the socket
 *                             never sits idle (Deepgram closes a socket that sends nothing for 10 seconds).
 *
 * It is a plain file in public/ because a worklet runs outside the page's modules.
 */
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Int16Array(2048);
    this.count = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true; // no input yet: stay alive

    let sumSquares = 0;
    for (let i = 0; i < channel.length; i++) sumSquares += channel[i] * channel[i];
    this.port.postMessage({ type: "level", rms: Math.sqrt(sumSquares / channel.length) });

    for (let i = 0; i < channel.length; i++) {
      // A loud microphone can go past 1.0, so clamp before turning the number into 16 bits.
      const s = Math.max(-1, Math.min(1, channel[i]));
      this.frame[this.count++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.count === this.frame.length) {
        this.port.postMessage({ type: "audio", buffer: this.frame }, [this.frame.buffer]);
        this.frame = new Int16Array(2048);
        this.count = 0;
      }
    }
    return true;
  }
}

registerProcessor("pcm-capture", PcmCaptureProcessor);
