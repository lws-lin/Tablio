import { useCallback, useEffect, useRef, useState } from "react";
import type { MatchView, Member, PlayMode, Room } from "@tablio/contracts";
import type { Send } from "./Recovery";
import { Icon } from "./Pieces";
import { phasePrompt, publicAnnouncement } from "./narration";
import s from "./hosting.module.css";

export function ModePicker({
  mode,
  change,
  disabled,
}: {
  mode: PlayMode;
  change: (mode: PlayMode) => void;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label="游玩模式" className={s.modes}>
      {(["online", "local"] as const).map((value) => {
        const label = value === "local" ? "线下同桌" : "线上异地";
        return (
          <button
            key={value}
            aria-label={label}
            title={label}
            aria-pressed={mode === value}
            disabled={disabled}
            onClick={() => {
              if (value !== mode) change(value);
            }}
          >
            <Icon name={value === "local" ? "people" : "globe"} />
            {value === "local" ? "线下" : "线上"}
          </button>
        );
      })}
    </div>
  );
}

export function DevicePicker({
  room,
  send,
  disabled,
  privatePhase = false,
}: {
  room: Room;
  send: Send;
  disabled: boolean;
  privatePhase?: boolean;
}) {
  const [error, report] = useState("");
  const current = room.members.find((p) => p.id === room.narratorId);
  const picker = useRef<HTMLDetailsElement>(null);
  if (room.mode !== "local") return null;
  return (
    <details className={s.devices} ref={picker}>
      <summary>
        <Icon name="voice" />
        播报设备
        <b>
          {current?.seat} 号 · {current?.name}
        </b>
      </summary>
      {privatePhase && <p>看牌和夜间仅可切回房主设备。</p>}
      <div>
        {room.members
          .filter((p) => !privatePhase || p.id === room.hostId)
          .sort((a, b) => a.seat - b.seat)
          .map((p) => (
            <button
              key={p.id}
              disabled={disabled || !p.online}
              aria-pressed={room.narratorId === p.id}
              onClick={() => {
                report("");
                send(
                  { type: "narrator", id: p.id, matchId: room.matchId },
                  (message) => {
                    if (message) report(message);
                    else if (picker.current) picker.current.open = false;
                  },
                );
              }}
            >
              <span>
                {p.seat} 号 · {p.name}
              </span>
              {room.narratorId === p.id && <Icon name="check" />}
            </button>
          ))}
      </div>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}

function useVoice() {
  const active = useRef<SpeechSynthesisUtterance | null>(null);
  const [failed, setFailed] = useState(false);
  const supported =
    !!window.speechSynthesis && !!window.SpeechSynthesisUtterance;
  const stop = useCallback(() => {
    if (!active.current) return;
    active.current = null;
    window.speechSynthesis.cancel();
  }, []);
  const speak = useCallback(
    (text: string) => {
      stop();
      if (!supported || document.hidden) return;
      setFailed(false);
      try {
        const synth = window.speechSynthesis;
        const line = new SpeechSynthesisUtterance(text);
        line.lang = "zh-CN";
        const voice = synth.getVoices().find((v) => /^zh[-_]CN/i.test(v.lang));
        if (voice) line.voice = voice;
        active.current = line;
        line.onend = () => {
          if (active.current === line) active.current = null;
        };
        line.onerror = () => {
          if (active.current !== line) return;
          active.current = null;
          setFailed(true);
        };
        synth.speak(line);
      } catch {
        active.current = null;
        setFailed(true);
      }
    },
    [stop, supported],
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
  return { speak, stop, supported, failed };
}

export function RoomVoice({ room, me }: { room: Room; me: Member }) {
  const { speak, stop, supported, failed } = useVoice();
  const player = room.members.find((p) => p.id === room.narratorId);
  const mine = player?.id === me.id;
  useEffect(() => {
    if (!mine || !me.online) stop();
  }, [mine, me.online, stop]);
  return (
    <div className={s.test}>
      <Icon name="voice" />
      <span>
        {mine
          ? !supported
            ? "本机不支持语音，请更换设备"
            : failed
              ? "请检查中文语音和音量"
              : "本机负责公共播报"
          : player?.seat +
            " 号 · " +
            player?.name +
            (player?.online ? " 负责播报" : " 已离线")}
      </span>
      {mine && supported && (
        <button onClick={() => speak("欢迎来到狼人杀。本机将播报公共提示。")}>
          试听
        </button>
      )}
    </div>
  );
}

export function TableHost({ view, me }: { view: MatchView; me: Member }) {
  const mine = view.narratorId === me.id;
  const { speak, stop, supported, failed } = useVoice();
  const [muted, setMuted] = useState(false);
  const active = mine && !muted;
  const isDeal = view.phase === "deal";
  const prompt = view.poll
    ? "请投票决定是否中止本局。"
    : view.paused
      ? "游戏暂停。"
      : phasePrompt(view.phase, isDeal ? undefined : view.speaker);
  const previous = useRef<{ key: string; length: number } | undefined>(
    undefined,
  );
  const [caption, setCaption] = useState(prompt);
  const key =
    view.phaseId + "/" + (view.poll?.id ?? (view.paused ? "paused" : "play"));
  useEffect(() => {
    const history = view.phase === "deal" ? [] : view.history;
    const last = previous.current;
    // Snapshots can change for private actions, chat and reconnects.
    // Only a new public stage may trigger the common speaker.
    if (last?.key === key) return;
    previous.current = { key, length: history.length };
    const news =
      last && !view.paused && !view.poll
        ? history.slice(last.length).map(publicAnnouncement).join("")
        : "";
    setCaption(news + prompt);
  }, [view, key, prompt]);
  const lastSpoken = useRef("");
  useEffect(() => {
    if (!active) {
      lastSpoken.current = "";
      stop();
    } else if (caption !== lastSpoken.current) {
      lastSpoken.current = caption;
      speak(caption);
    }
  }, [active, caption, speak, stop]);
  return (
    <div className={s.cue}>
      <div className={s.cueIcon}>
        <Icon name={active && !failed && supported ? "voice" : "people"} />
      </div>
      <div>
        <small>
          {mine
            ? !supported
              ? "本机不支持语音 · 文字主持"
              : muted
                ? "本机已静音"
                : failed
                  ? "语音未播放 · 点右侧重试"
                  : "线下同桌 · 本机播报"
            : "线下同桌 · 公共提示"}
        </small>
        <div role="status">{caption}</div>
      </div>
      {mine && supported && (
        <div className={s.actions}>
          <button
            title={muted ? "开启播报" : "静音"}
            aria-label={muted ? "开启播报" : "静音"}
            onClick={() => setMuted(!muted)}
          >
            <Icon name={muted ? "mute" : "voice"} />
          </button>
          {!muted && (
            <button
              title="重播提示"
              aria-label="重播提示"
              onClick={() => speak(caption)}
            >
              <Icon name="reset" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
