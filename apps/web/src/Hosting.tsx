import { useCallback, useEffect, useRef, useState } from "react";
import type { MatchView, Member, PlayMode, Room } from "@tablio/contracts";
import { Icon } from "./Pieces";
import { nightInstruction, phasePrompt, publicAnnouncement } from "./narration";
import type { Send } from "./Recovery";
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
    (text: string, ended?: () => void) => {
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
          if (active.current !== line) return;
          active.current = null;
          if (!document.hidden) ended?.();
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

export function TableHost({
  view,
  me,
  send,
}: {
  view: MatchView;
  me: Member;
  send: Send;
}) {
  const mine = view.narratorId === me.id;
  const { speak, stop, supported, failed } = useVoice();
  const [muted, setMuted] = useState(false);
  const active = mine && !muted;
  const step = view.phase === "deal" ? undefined : view.nightStep;
  const prompt = view.poll
    ? "请投票决定是否中止本局。"
    : view.paused
      ? "游戏暂停。"
      : step
        ? nightInstruction(step).prompt
        : phasePrompt(
            view.phase,
            view.phase === "deal" ? undefined : view.speaker,
          );
  const previous = useRef<
    { key: string; length: number; interrupted: boolean } | undefined
  >(undefined);
  const key =
    view.matchId +
    "/" +
    view.phaseId +
    "/" +
    (view.poll?.id ?? (view.paused ? "paused" : "play"));
  const acting = step?.kind === "act" && !view.paused && !view.poll;
  const [cue, setCue] = useState({ key, caption: prompt, silent: acting });
  useEffect(() => {
    const history = view.phase === "deal" ? [] : view.history;
    const last = previous.current;
    // Snapshots can change for private actions, chat and reconnects.
    // Only a new public stage may trigger the common speaker.
    if (last?.key === key) return;
    previous.current = {
      key,
      length: history.length,
      interrupted: view.paused || !!view.poll,
    };
    const news =
      last && !view.paused && !view.poll
        ? history.slice(last.length).map(publicAnnouncement).join("")
        : "";
    // An opening already includes the action instructions. After a pause
    // or an unsuccessful abort vote the table needs a fresh audible cue.
    const resuming = acting && last?.interrupted;
    const line = resuming ? nightInstruction(step, true).prompt : prompt;
    setCue({ key, caption: news + line, silent: acting && !resuming });
  }, [view, key, prompt, acting, step]);
  const caption = cue.key === key ? cue.caption : prompt;
  const receipt = !!step && !acting && !view.paused && !view.poll;
  const { matchId, phaseId } = view;
  const replay = useCallback(() => {
    speak(
      caption,
      receipt
        ? () => send({ type: "match.narrated", matchId, phaseId })
        : undefined,
    );
  }, [speak, caption, receipt, send, matchId, phaseId]);
  const lastSpoken = useRef("");
  useEffect(() => {
    if (!active) {
      lastSpoken.current = "";
      stop();
    } else if (key !== lastSpoken.current) {
      stop();
      if (cue.key !== key) return;
      lastSpoken.current = key;
      if (!cue.silent) replay();
    }
  }, [active, key, cue, replay, stop]);
  return (
    <div className={s.cue} data-night={!!step}>
      <div className={s.cueIcon}>
        <Icon name={active && !failed && supported ? "voice" : "people"} />
      </div>
      <div>
        <small data-optional={!mine || (supported && !failed && !muted)}>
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
            <button title="重播提示" aria-label="重播提示" onClick={replay}>
              <Icon name="reset" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
