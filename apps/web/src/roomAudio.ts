import type { Socket } from "socket.io-client";
import {
  maxOpenMics,
  voiceRate,
  voiceSamples,
  type VoiceGrant,
  type MicSlot,
  type Events,
  type Requests,
} from "@tablio/contracts";

export type RoomSocket = Socket<Events, Requests>;
export type AudioState = {
  mic: "asking" | "on" | "muted" | "denied" | "missing" | "unavailable";
  suspended: boolean;
  slot?: MicSlot;
  activity?: { id: string; seats: number[] };
};

// Keep requests distinct even when returning from the lobby in the same phase.
let nextRequest = 0;

// One device session per open online room, including the transition into play.
// Only the server can issue a grant. The mic and playback queues are cut together.
export class RoomAudio {
  private grant?: VoiceGrant;
  private receiving?: string;
  private sending?: string;
  private requested?: number;
  private slot?: MicSlot;
  private closed = false;
  private mic: AudioState["mic"];
  private stream?: MediaStream;
  private capture?: AudioWorkletNode;
  private output: DynamicsCompressorNode;
  private active = new Set<AudioBufferSourceNode>();
  private next = new Map<number, number>();
  private seat?: number;
  private speakers = new Map<number, number>();
  private ctx = new AudioContext({ latencyHint: "interactive" });

  constructor(
    private socket: RoomSocket,
    private key: string,
    private report: (state: AudioState) => void,
  ) {
    this.output = this.ctx.createDynamicsCompressor();
    this.output.connect(this.ctx.destination);
    this.mic = sessionStorage.getItem(key) === "muted" ? "muted" : "asking";
    socket.on("voice.down", this.play);
    socket.on("voice.slot", this.onSlot);
    this.ctx.onstatechange = this.sync;
    document.addEventListener("visibilitychange", this.visibility);
    window.addEventListener("pagehide", this.hide);
    window.addEventListener("pageshow", this.visibility);
    window.addEventListener("click", this.resume);
    this.resume();
    this.sync();
    if (this.mic === "asking") void this.request();
  }

  private async request() {
    this.mic = "asking";
    this.sync();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });
      const track = stream.getAudioTracks()[0];
      track.enabled = false;
      if (this.closed) {
        track.stop();
        return;
      }
      this.stream = stream;
      this.resume();
      if (!this.capture) {
        await this.ctx.audioWorklet.addModule("/voice-capture.js");
        if (this.closed) return;
        this.capture = new AudioWorkletNode(this.ctx, "tablio-mic", {
          processorOptions: { rate: voiceRate, samples: voiceSamples },
        });
        this.capture.port.onmessage = ({ data: { id, pcm } }) => {
          if (
            this.sending === id &&
            this.socket.connected &&
            !document.hidden
          ) {
            if (this.seat) this.detect(this.seat, new Int16Array(pcm));
            this.socket.volatile.emit("voice.up", id, pcm);
          }
        };
        this.capture.connect(this.ctx.destination);
      }
      if (track.readyState === "ended")
        throw new Error("microphone disconnected");
      this.ctx.createMediaStreamSource(stream).connect(this.capture);
      track.onended = () => {
        this.mic = "missing";
        this.sync();
      };
      this.mic = "on";
    } catch (error) {
      if (this.closed) return;
      this.stream?.getTracks().forEach((t) => t.stop());
      this.stream = undefined;
      this.mic =
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "denied"
          : "missing";
    }
    this.sync();
  }

  toggle() {
    this.resume();
    if (this.mic === "on") {
      sessionStorage.setItem(this.key, "muted");
      this.mic = "muted";
    } else if (this.mic !== "asking") {
      sessionStorage.removeItem(this.key);
      if (this.stream?.getAudioTracks()[0]?.readyState !== "live") {
        void this.request();
        return;
      }
      this.mic = "on";
    }
    this.sync();
  }

  update(grant?: VoiceGrant, seat?: number) {
    this.seat = seat;
    this.grant = grant;
    this.sync();
  }

  resume = () => {
    if (!this.closed && !document.hidden && this.ctx.state !== "running")
      void this.ctx.resume().catch(() => {});
  };
  private visibility = () => {
    this.resume();
    this.sync();
  };
  private hide = () => this.route(undefined);

  private sync = () => {
    if (this.closed) return;
    const suspended = this.ctx.state !== "running";
    this.route(!document.hidden && !suspended ? this.grant : undefined);
    this.publish();
  };

  private publish() {
    this.report({
      mic: this.mic,
      suspended: this.ctx.state !== "running",
      slot: this.slot,
      activity:
        this.receiving && this.speakers.size
          ? { id: this.receiving, seats: [...this.speakers.keys()] }
          : undefined,
    });
  }

  private forget(seat: number) {
    window.clearTimeout(this.speakers.get(seat));
    this.speakers.delete(seat);
  }

  // Only sample audio this device is sending or playing. No public
  // activity broadcast, especially during the private wolf channel.
  private detect(seat: number, samples: Int16Array) {
    let energy = 0;
    for (const sample of samples) energy += sample * sample;
    // Ignore low background noise and bridge short pauses between words.
    if (energy < samples.length * 260 ** 2) return;
    const started = !this.speakers.has(seat);
    this.forget(seat);
    if (this.speakers.size >= maxOpenMics)
      this.forget(this.speakers.keys().next().value!);
    this.speakers.set(
      seat,
      window.setTimeout(() => {
        this.speakers.delete(seat);
        this.publish();
      }, 350),
    );
    if (started) this.publish();
  }

  private onSlot = (slot: MicSlot) => {
    if (
      this.closed ||
      slot.id !== this.receiving ||
      slot.request !== this.requested
    )
      return;
    this.slot = slot;
    this.sync();
  };

  private route(grant?: VoiceGrant) {
    const changed = this.receiving !== grant?.id;
    if (changed) {
      if (this.receiving && this.socket.connected)
        this.socket.emit("voice.listen", this.receiving, false);
      this.receiving = grant?.id;
      for (const source of this.active) source.stop();
      this.active.clear();
      this.next.clear();
      for (const seat of this.speakers.keys()) this.forget(seat);
    }
    const wantsMic = !!grant?.talk && this.mic === "on";
    const update = changed || wantsMic !== (this.requested !== undefined);
    if (update) {
      this.requested = wantsMic ? ++nextRequest : undefined;
      this.slot = undefined;
    }
    const id = this.slot?.position === 0 ? this.slot.id : undefined;
    if (this.sending !== id) {
      if (this.seat) this.forget(this.seat);
      this.sending = id;
      const track = this.stream?.getAudioTracks()[0];
      if (track) track.enabled = !!id;
      this.capture?.port.postMessage(id);
    }
    if (update && grant && this.socket.connected)
      this.socket.emit("voice.listen", grant.id, true, this.requested);
  }

  private play: Events["voice.down"] = (id, seat, pcm) => {
    if (
      id !== this.receiving ||
      pcm.byteLength !== voiceSamples * 2 ||
      document.hidden ||
      this.ctx.state !== "running"
    )
      return;
    const now = this.ctx.currentTime;
    // Per-seat queues let simultaneous voices overlap. Bound the playout
    // delay even if a stalled connection releases a burst of late packets.
    const next = this.next.get(seat) ?? 0;
    if (next > now + 0.2) return;
    const start = next > now ? next : now + 0.06;
    const samples =
      pcm instanceof ArrayBuffer
        ? new Int16Array(pcm)
        : new Int16Array(pcm.buffer, pcm.byteOffset, voiceSamples);
    this.detect(seat, samples);
    const buffer = this.ctx.createBuffer(1, voiceSamples, voiceRate);
    const output = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) output[i] = samples[i] / 32768;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.output);
    source.onended = () => this.active.delete(source);
    this.active.add(source);
    source.start(start);
    this.next.set(seat, start + buffer.duration);
  };

  close() {
    this.closed = true;
    this.route(undefined);
    this.socket.off("voice.down", this.play);
    this.socket.off("voice.slot", this.onSlot);
    this.ctx.onstatechange = null;
    document.removeEventListener("visibilitychange", this.visibility);
    window.removeEventListener("pagehide", this.hide);
    window.removeEventListener("pageshow", this.visibility);
    window.removeEventListener("click", this.resume);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.capture?.port.close();
    this.capture?.disconnect();
    void this.ctx.close();
  }
}
