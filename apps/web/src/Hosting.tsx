import { useCallback, useEffect, useRef, useState } from "react";
import type { MatchView, Member, PlayMode, Room } from "@tablio/contracts";
import { Icon } from "./Pieces";
import {
  nightInstruction,
  phasePrompt,
  publicAnnouncement,
  resultAnnouncement,
} from "./narration";
import { NarratorSettings, useVoice } from "./NarratorSettings";
import { useNightMusic } from "./nightMusic";
import { MatchResult } from "./MatchResult";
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

export function RoomVoice({ room, me }: { room: Room; me: Member }) {
  const voice = useVoice();
  const { stop, supported, failed } = voice;
  const player = room.members.find((p) => p.id === room.narratorId);
  const mine = player?.id === me.id;
  useNightMusic(mine && me.online && voice.preferences.music);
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
        <>
          <button onClick={voice.preview}>试听</button>
          <NarratorSettings voice={voice} preview className={s.adjust} />
        </>
      )}
    </div>
  );
}

export function TableHost({
  view,
  me,
  send,
  mute,
  reviewing,
  pendingInspection,
}: {
  view: MatchView;
  me: Member;
  send: Send;
  mute?: [boolean, (value: boolean) => void];
  reviewing?: [boolean, (value: boolean) => void];
  pendingInspection: boolean;
}) {
  const outcome = view.phase === "result" && view.result?.outcome;
  const mine = view.mode === "local" ? view.narratorId === me.id : !!outcome;
  const voice = useVoice();
  const { speak, stop, supported, failed } = voice;
  const localMute = useState(false);
  const [muted, setMuted] = mute ?? localMute;
  const localReview = useState(false);
  const [reviewed, setReviewed] = reviewing ?? localReview;
  const active = mine && !muted;
  const step = view.phase === "deal" ? undefined : view.nightStep;
  useNightMusic(
    view.mode === "local" && active && voice.preferences.music,
    !!step && step.kind !== "wake" && !view.paused && !view.poll,
    voice.speaking,
  );
  const prompt = outcome
    ? resultAnnouncement(outcome)
    : view.poll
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
  const [cue, setCue] = useState({
    key,
    bulletin: "",
    line: prompt,
    silent: acting,
  });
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
    const events =
      last && !view.paused && !view.poll ? history.slice(last.length) : [];
    const news = events.map(publicAnnouncement).join("");
    // The first election may postpone dawn until the sheriff is elected.
    // Read the published events in order, independently of short speaking turns.
    const dawn = !outcome && events.some((event) => event.type === "dawn");
    // An opening already includes the action instructions. After a pause
    // or an unsuccessful abort vote the table needs a fresh audible cue.
    const resuming = acting && last?.interrupted;
    const line = resuming ? nightInstruction(step, true).prompt : prompt;
    setCue({
      key,
      bulletin: dawn ? news : "",
      line: dawn ? line : news + line,
      silent: acting && !resuming,
    });
  }, [view, key, prompt, acting, step, outcome]);
  const caption = cue.key === key ? cue.bulletin + cue.line : prompt;
  const receipt = !!step && !acting && !view.paused && !view.poll;
  const { matchId, phaseId } = view;
  const announceCue = useCallback(
    (manual = false) => {
      if (manual || view.paused || view.poll) stop();
      speak(
        cue.silent && !manual ? "" : cue.line,
        receipt
          ? () => send({ type: "match.narrated", matchId, phaseId })
          : undefined,
        cue.bulletin,
      );
    },
    [stop, speak, cue, view.paused, view.poll, receipt, send, matchId, phaseId],
  );
  const lastSpoken = useRef("");
  useEffect(() => {
    if (!active) {
      lastSpoken.current = "";
      stop();
    } else if (key !== lastSpoken.current) {
      if (cue.key !== key || reviewed) return;
      const announce = () => {
        if (document.hidden || lastSpoken.current === key) return;
        lastSpoken.current = key;
        announceCue();
      };
      // A hidden tab must not speak over the table. A pending result can
      // still be heard when the player returns to see it.
      if (outcome && document.hidden) {
        document.addEventListener("visibilitychange", announce);
        return () => document.removeEventListener("visibilitychange", announce);
      }
      announce();
    }
  }, [active, key, cue, announceCue, stop, outcome, reviewed]);
  if (outcome && !reviewed && !pendingInspection)
    return (
      <MatchResult
        outcome={outcome}
        day={view.day}
        dismiss={() => setReviewed(true)}
        replay={active && supported ? () => speak(prompt) : undefined}
        failed={active && failed}
        settings={
          active &&
          supported && (
            <NarratorSettings voice={voice} music={view.mode === "local"} />
          )
        }
      />
    );
  if (view.mode === "online") return null;
  return (
    <div className={s.cue} data-night={!!step}>
      {mine && supported ? (
        <NarratorSettings voice={voice} className={s.cueIcon} />
      ) : (
        <div className={s.cueIcon}>
          <Icon name="people" />
        </div>
      )}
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
            <button
              title="重播提示"
              aria-label="重播提示"
              onClick={() => announceCue(true)}
            >
              <Icon name="reset" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
