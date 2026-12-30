import { useEffect, useRef } from "react";

// Keep one unlocked playback context across setup, dealing and the night.
// It is independent of the online microphone and never requests input.
let context: AudioContext | undefined;
let track: Promise<AudioBuffer> | undefined;

export function prepareNightMusic() {
  if (!window.AudioContext || document.hidden) return;
  try {
    context ??= new AudioContext();
    if (context.state !== "running") void context.resume().catch(() => {});
    return context;
  } catch {
    // Music is optional. A blocked audio device must not stop the moderator.
  }
}

function loadTrack(ctx: AudioContext) {
  track ??= fetch("/audio/night.mp3")
    .then((response) => {
      if (!response.ok) throw new Error("夜间音乐加载失败");
      return response.arrayBuffer();
    })
    .then((data) => ctx.decodeAudioData(data))
    .catch((error) => {
      track = undefined;
      throw error;
    });
  return track;
}

function volume(gain: GainNode, speaking: boolean) {
  gain.gain.setTargetAtTime(
    speaking ? 0.075 : 0.32,
    gain.context.currentTime,
    speaking ? 0.04 : 0.35,
  );
}

export function useNightMusic(
  enabled: boolean,
  night = false,
  speaking = false,
) {
  const mix = useRef<GainNode | undefined>(undefined);
  const duck = useRef(speaking);
  useEffect(() => {
    duck.current = speaking;
    if (mix.current) volume(mix.current, speaking);
  }, [speaking]);

  useEffect(() => {
    if (!enabled) return;
    // Ready, confirm-card or the next tap can unlock playback on mobile.
    window.addEventListener("click", prepareNightMusic, true);
    return () => window.removeEventListener("click", prepareNightMusic, true);
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !night) return;
    let source: AudioBufferSourceNode | undefined;
    let generation = 0;
    function stop() {
      generation++;
      const gain = mix.current;
      if (source && gain) {
        const now = gain.context.currentTime;
        gain.gain.setTargetAtTime(0, now, 0.035);
        source.stop(now + 0.16);
        source = undefined;
        mix.current = undefined;
      }
    }
    async function start() {
      const ctx = prepareNightMusic();
      if (!ctx || source) return;
      const request = ++generation;
      try {
        const buffer = await loadTrack(ctx);
        if (generation !== request || document.hidden) return;
        const player = ctx.createBufferSource();
        const gain = ctx.createGain();
        player.buffer = buffer;
        player.loop = true;
        gain.gain.value = 0;
        player.connect(gain).connect(ctx.destination);
        player.onended = () => gain.disconnect();
        player.start();
        source = player;
        mix.current = gain;
        volume(gain, duck.current);
      } catch {
        // A failed fetch or decode can be retried on the next night.
      }
    }
    function visibility() {
      if (document.hidden) stop();
      else void start();
    }
    void start();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", stop);
    window.addEventListener("pageshow", visibility);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("pageshow", visibility);
      stop();
    };
  }, [enabled, night]);
}
