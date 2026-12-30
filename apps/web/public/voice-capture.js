// The source uses the device sample rate. Emit short mono PCM16 frames
// and leave the node's output silent so the player never hears themselves.
class Mic extends AudioWorkletProcessor {
  constructor({ processorOptions: { rate, samples } }) {
    super();
    this.rate = rate;
    this.samples = samples;
    this.port.onmessage = ({ data }) => {
      this.id = data;
      this.phase = this.sum = this.count = this.hang = 0;
      this.reset();
    };
  }
  reset() {
    this.frame = new Int16Array(this.samples);
    this.offset = this.peak = 0;
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input || !this.id) return true;
    for (let i = 0; i < input.length; i++) {
      this.sum += input[i];
      this.count++;
      this.phase += this.rate;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      const value = Math.max(-1, Math.min(1, this.sum / this.count));
      this.count = this.sum = 0;
      this.peak = Math.max(this.peak, Math.abs(value));
      this.frame[this.offset++] = value * 32767;
      if (this.offset === this.samples) {
        // Keep the tail of quiet syllables, suppress continuous silence.
        if (this.peak > 0.002) this.hang = 6;
        if (this.hang > 0) {
          this.hang--;
          const pcm = this.frame.buffer;
          this.port.postMessage({ id: this.id, pcm }, [pcm]);
        }
        this.reset();
      }
    }
    return true;
  }
}
registerProcessor("tablio-mic", Mic);
