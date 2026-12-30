import { useLayoutEffect, useRef, useState } from "react";
import {
  maxOpenMics,
  type MatchView,
  type VoiceGrant,
} from "@tablio/contracts";
import { Icon } from "./Pieces";
import { RoomAudio, type AudioState, type RoomSocket } from "./roomAudio";
import s from "./voice.module.css";

export type RoomVoiceUI = { bar: React.ReactNode; speakers: number[] } | null;

function channel(grant?: VoiceGrant, view?: MatchView | null) {
  if (!grant) return "本阶段自动闭麦";
  if (grant.channel === "wolves") return "狼队私聊";
  if (view && view.phase !== "deal" && view.phase !== "result") {
    if (grant.talk)
      return view.phase === "discussion" ? "自由讨论" : "轮到你发言";
    if (!view.alive.includes(view.self.seat)) return "已出局 · 仅收听";
    if (view.speaker) return "收听 " + view.speaker + " 号";
  }
  return "全房语音";
}

function controls(
  state: AudioState,
  grant?: VoiceGrant,
  view?: MatchView | null,
) {
  if (!window.isSecureContext) return { message: "语音需使用 HTTPS 链接" };
  if (state.mic === "unavailable") return { message: "此浏览器不支持语音" };
  if (state.mic === "asking") return { message: "请允许使用麦克风" };
  if (state.suspended) return { message: "语音待开启", action: "启用语音" };
  if (state.mic === "denied" || state.mic === "missing") {
    const hint = state.mic === "denied" ? "请允许麦克风" : "请检查麦克风";
    return {
      message: grant ? "仅收听 · " + hint : hint,
      action: "重试",
      label: "重试麦克风",
    };
  }
  const muted = state.mic === "muted";
  const name = channel(grant, view);
  if (!grant?.talk)
    return { message: name, action: muted ? "恢复自动" : "保持闭麦" };
  if (!muted && state.slot?.id !== grant.id)
    return { message: name + " · 正在申请", action: "取消", label: "取消开麦" };
  if (state.slot?.position) {
    const channelName = grant.channel === "wolves" ? "狼队" : "麦位";
    return {
      message:
        channelName +
        " " +
        maxOpenMics +
        "/" +
        maxOpenMics +
        " · 排队第 " +
        state.slot.position,
      action: "取消排队",
      label: "取消排队",
    };
  }
  return {
    message: name + (muted ? " · 已闭麦" : " · 已开麦"),
    action: muted ? "开麦" : "闭麦",
    label: muted ? "开启麦克风" : "手动闭麦",
  };
}

export function useRoomVoice(
  socket: RoomSocket,
  room?: string,
  grant?: VoiceGrant,
  view?: MatchView | null,
  seat?: number,
): RoomVoiceUI {
  const audio = useRef<RoomAudio | null>(null);
  const [state, setState] = useState<AudioState>({
    mic: "asking",
    suspended: false,
  });
  const secure = window.isSecureContext;
  useLayoutEffect(() => {
    if (!room || !secure) return;
    try {
      audio.current = new RoomAudio(socket, "tablio.mute." + room, setState);
    } catch {
      setState({ mic: "unavailable", suspended: false });
    }
    return () => {
      audio.current?.close();
      audio.current = null;
    };
  }, [socket, room, secure]);
  useLayoutEffect(
    () => audio.current?.update(grant, seat),
    [room, grant, seat],
  );
  if (!room) return null;

  const { message, action, label } = controls(state, grant, view);
  const live =
    !!grant?.talk && state.slot?.id === grant.id && state.slot.position === 0;

  const bar = (
    <div
      role="group"
      aria-label="房间语音"
      className={s.bar}
      data-game={!!view}
      data-live={live}
      data-queued={!!state.slot?.position}
    >
      <Icon name={live ? "mic" : "micOff"} />
      <span aria-live="polite">{message}</span>
      {action && (
        <button
          title={label ?? action}
          aria-label={label ?? action}
          onClick={() =>
            state.suspended ? audio.current?.resume() : audio.current?.toggle()
          }
        >
          {action}
        </button>
      )}
    </div>
  );
  return {
    bar,
    speakers:
      state.activity && state.activity.id === grant?.id
        ? state.activity.seats
        : [],
  };
}
