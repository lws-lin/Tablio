import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Pieces";
import { prepareNightMusic, useNightMusic } from "./nightMusic";
import {
  mandarinVoices,
  pickVoice,
  rates,
  readPreferences,
  savePreferences,
  spokenText,
  voiceId,
  type Preferences,
} from "./narrator";
import s from "./narrator.module.css";

function availableVoices() {
  try {
    return mandarinVoices(window.speechSynthesis.getVoices());
  } catch {
    return [];
  }
}

export function useVoice() {
  const [preferences, setPreferences] = useState(readPreferences);
  function change(patch: Partial<Preferences>) {
    const next = { ...preferences, ...patch };
    setPreferences(next);
    savePreferences(next);
  }
  const active = useRef<SpeechSynthesisUtterance | null>(null);
  const [speaking, setSpeaking] = useState(false);
  // Keep only the latest prompt while an important announcement is playing.
  const followUp = useRef<{ play: () => void; timer: number } | null>(null);
  const clearFollowUp = useCallback(() => {
    if (followUp.current) window.clearTimeout(followUp.current.timer);
    followUp.current = null;
  }, []);
  const [failed, setFailed] = useState(false);
  const supported =
    !!window.speechSynthesis && !!window.SpeechSynthesisUtterance;
  const stop = useCallback(() => {
    clearFollowUp();
    if (!active.current) return;
    active.current = null;
    setSpeaking(false);
    window.speechSynthesis.cancel();
  }, [clearFollowUp]);
  const speak = useCallback(
    (text: string, ended?: () => void, bulletin = "") => {
      if (!supported || document.hidden) return;
      const synth = window.speechSynthesis;
      function fail() {
        active.current = null;
        setSpeaking(false);
        clearFollowUp();
        setFailed(true);
      }
      function play(message: string, done?: () => void, fallback = false) {
        try {
          const voice = fallback
            ? undefined
            : pickVoice(availableVoices(), preferences.voice);
          const line = new SpeechSynthesisUtterance(spokenText(message));
          line.rate = preferences.rate;
          line.lang = voice?.lang.replaceAll("_", "-") || "zh-CN";
          if (voice) line.voice = voice;
          active.current = line;
          setSpeaking(true);
          line.onend = () => {
            if (active.current !== line) return;
            active.current = null;
            setSpeaking(false);
            if (!document.hidden) done?.();
          };
          line.onerror = (event) => {
            if (active.current !== line) return;
            active.current = null;
            if (
              voice &&
              !document.hidden &&
              (event?.error === "voice-unavailable" ||
                event?.error === "network")
            ) {
              play(message, done, true);
              return;
            }
            fail();
          };
          synth.speak(line);
        } catch {
          fail();
        }
      }
      const prompt = () => {
        if (text) play(text, ended);
      };
      if (!bulletin && followUp.current) {
        followUp.current.play = prompt;
        return;
      }
      stop();
      if (text || bulletin) setFailed(false);
      if (!bulletin) return prompt();
      // A broken speech engine must not block subsequent cues indefinitely.
      const finish = () => {
        const next = followUp.current?.play;
        stop();
        if (!document.hidden) next?.();
      };
      followUp.current = {
        play: prompt,
        timer: window.setTimeout(finish, 12000),
      };
      play(bulletin, finish);
    },
    [stop, clearFollowUp, supported, preferences],
  );
  useEffect(() => {
    const hide = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      stop();
    };
  }, [stop]);
  const preview = () => speak("欢迎来到狼人杀，请查看并确认身份。");
  return {
    speak,
    stop,
    speaking,
    supported,
    failed,
    preferences,
    change,
    preview,
  };
}

type Voice = ReturnType<typeof useVoice>;

function SettingsDialog({
  voice,
  preview,
  music,
  dismiss,
}: {
  voice: Voice;
  preview: boolean;
  music: boolean;
  dismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [voices, setVoices] = useState(availableVoices);
  const { preferences, change } = voice;
  const [listening, listen] = useState(false);
  useNightMusic(listening, listening, voice.speaking);
  const auto = !voices.some((v) => voiceId(v) === preferences.voice);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const synth = window.speechSynthesis;
    const load = () => setVoices(availableVoices());
    synth.addEventListener?.("voiceschanged", load);
    return () => {
      synth.removeEventListener?.("voiceschanged", load);
      el.close();
    };
  }, []);
  return (
    <dialog
      className={s.dialog}
      ref={dialog}
      aria-label="播报设置"
      onClose={() => {
        if (preview) voice.stop();
        dismiss();
      }}
    >
      <header>
        <Icon name="voice" />
        <strong>播报设置</strong>
        <small>{preview ? "仅在本机生效" : "下一句生效"}</small>
      </header>
      <div className={s.rate}>
        <b>语速</b>
        <div role="group" aria-label="播报语速">
          {rates.map((rate) => (
            <button
              key={rate}
              aria-pressed={preferences.rate === rate}
              onClick={() => change({ rate })}
            >
              {rate}×
            </button>
          ))}
        </div>
      </div>
      {music && window.AudioContext && (
        <div className={s.music}>
          <b>夜间音乐</b>
          {preview && (
            <button
              aria-label={listening ? "停止试听音乐" : "试听音乐"}
              aria-pressed={listening}
              onClick={() => {
                if (!listening) prepareNightMusic();
                listen(!listening);
              }}
            >
              <Icon name={listening ? "pause" : "play"} />
              月下密林
            </button>
          )}
          <button
            role="switch"
            aria-label="夜间音乐"
            aria-checked={preferences.music}
            onClick={() => {
              if (!preferences.music) prepareNightMusic();
              listen(false);
              change({ music: !preferences.music });
            }}
          >
            {preferences.music ? "开" : "关"}
          </button>
        </div>
      )}
      <b>中文音色</b>
      <div className={s.voices} role="group" aria-label="中文音色">
        <button aria-pressed={auto} onClick={() => change({ voice: "" })}>
          <span>自动选择</span>
          <small>{voices[0]?.name || "系统默认"}</small>
          {auto && <Icon name="check" />}
        </button>
        {voices.map((v) => {
          const id = voiceId(v);
          const selected = preferences.voice === id;
          return (
            <button
              key={id}
              aria-pressed={selected}
              onClick={() => change({ voice: id })}
              title={v.name}
            >
              <span>{v.name}</span>
              <small>{v.localService ? "本机" : "联网"}</small>
              {selected && <Icon name="check" />}
            </button>
          );
        })}
      </div>
      <footer>
        {preview ? (
          <button onClick={voice.preview}>
            <Icon name="voice" />
            试听
          </button>
        ) : (
          <small>对局计时不变</small>
        )}
        {preview && voice.failed && <small role="alert">请检查语音</small>}
        <button onClick={() => dialog.current?.close()}>完成</button>
      </footer>
    </dialog>
  );
}

export function NarratorSettings({
  voice,
  preview = false,
  music = true,
  className,
  label,
}: {
  voice: Voice;
  preview?: boolean;
  music?: boolean;
  className?: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className}
        title="播报设置"
        aria-label="播报设置"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Icon name="settings" />
        {label}
      </button>
      {open &&
        createPortal(
          <SettingsDialog
            voice={voice}
            preview={preview}
            music={music}
            dismiss={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  );
}

export function SimulationVoice() {
  const voice = useVoice();
  if (!voice.supported) return null;
  return (
    <NarratorSettings
      voice={voice}
      preview
      className={s.simulation}
      label={"播报设置 · " + voice.preferences.rate + "×"}
    />
  );
}
