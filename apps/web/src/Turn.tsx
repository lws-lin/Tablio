import { useState } from "react";
import type { MatchView } from "@tablio/contracts";
import {
  type Action,
  type ActionKind,
  type PlayView,
} from "@tablio/contracts/werewolf";
import { target, votes, seats } from "./Chronicle";
import s from "./match.module.css";

const targets = [
  "attack",
  "inspect",
  "protect",
  "vote",
  "shoot",
  "badge",
  "allowMic",
  "duel",
  "explode",
] as const;
type TargetKind = (typeof targets)[number];
const labels: Record<TargetKind, string> = {
  attack: "袭击",
  inspect: "查验",
  protect: "守护",
  vote: "投票",
  shoot: "开枪",
  badge: "传徽",
  allowMic: "批准插麦",
  duel: "决斗",
  explode: "自爆带人",
};
export function selectable(v: MatchView, seat: number) {
  if (v.phase === "deal" || !v.alive.includes(seat)) return [];
  const card = v.self.card;
  return targets.filter((kind) => {
    if (!v.actions.includes(kind)) return false;
    if (kind === "protect")
      return card.role === "guard" && card.lastProtectedSeat !== seat;
    if (kind === "attack")
      return v.board.wolfSelfTarget || v.self.seat !== seat;
    if (seat === v.self.seat) return false;
    if (kind === "vote") return v.choices?.includes(seat);
    if (kind === "explode")
      return (
        card.role === "whiteWolfKing" &&
        !v.teammates.some((p) => p.seat === seat)
      );
    if (kind === "allowMic") return v.micRequests?.includes(seat);
    return true;
  });
}
type Act = (action: Action, done?: (error?: string) => void) => void;
export function WolfChat({
  team,
  act,
  disabled,
}: {
  team: NonNullable<PlayView["wolfTeam"]>;
  act: Act;
  disabled: boolean;
}) {
  const [text, write] = useState("");
  return (
    <div className={s.chat} role="group" aria-label="狼队频道">
      <b>狼队频道</b> · {votes(team.votes, "空刀")}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() && !disabled)
            act({ kind: "wolfChat", text }, (error) => {
              if (!error) write("");
            });
        }}
      >
        <input
          aria-label="狼队消息"
          placeholder="仅狼队可见"
          maxLength={200}
          value={text}
          onChange={(e) => write(e.target.value)}
        />
        <button disabled={disabled || !text.trim()}>发送</button>
      </form>
      {["跟我投", "换目标", "今晚空刀"].map((text) => (
        <button
          key={text}
          disabled={disabled}
          onClick={() => act({ kind: "wolfChat", text })}
        >
          {text}
        </button>
      ))}
      {/* Keep the composer in place as new messages arrive in the shared scroll area. */}
      {[...team.chat].reverse().map((line, i) => (
        <p key={team.chat.length - i}>
          {line.seat} 号　{line.text}
        </p>
      ))}
    </div>
  );
}
function nightHint(v: PlayView, seat?: number) {
  if (seat)
    return v.board.size >= 10
      ? seat + " 号 · " + v.players.find((p) => p.seat === seat)?.name
      : "已选 " + seat + " 号";
  if (v.wolfTeam) {
    const vote = v.wolfTeam.votes.find((vote) => vote.seat === v.self.seat);
    if (vote) return "已选 · " + target(vote.targetSeat, "空刀");
    return "点座位选人";
  }
  if (v.inspection !== undefined) {
    if (v.actions.includes("inspect")) return "点座位选择查验目标";
    return v.inspection ? "已查验 " + v.inspection + " 号" : "等待结算";
  }
  if (v.protection !== undefined) {
    if (v.protection) return "守护目标 · " + target(v.protection);
    const card = v.self.card;
    return card.role === "guard" && card.lastProtectedSeat
      ? "不能连守 " + card.lastProtectedSeat + " 号"
      : "点座位选人";
  }
  return "本阶段无需行动";
}

export function Turn({
  view: v,
  reviewInspection,
  seat,
  act,
  disabled,
}: {
  view: MatchView;
  reviewInspection: () => void;
  seat?: number;
  act: Act;
  disabled: boolean;
}) {
  if (v.phase === "deal" || v.phase === "result" || v.paused) return null;
  if (v.phase === "dusk")
    return (
      <div className={s.turn}>
        <strong>可回看票型，倒计时结束后入夜</strong>
      </div>
    );
  const can = (kind: ActionKind) => v.actions.includes(kind);
  const selected = seat ? selectable(v, seat) : [];
  function button(label: string, action: Action, confirm = false) {
    return (
      <button
        key={label}
        disabled={disabled}
        onClick={() => {
          if (!confirm || window.confirm("确认" + label + "？此操作不可撤销。"))
            act(action);
        }}
      >
        {label}
      </button>
    );
  }
  const targetButtons = selected.map((kind) =>
    button(
      labels[kind] + " " + seat + " 号",
      { kind, targetSeat: seat! },
      ["shoot", "badge", "duel", "explode"].includes(kind),
    ),
  );
  if (v.phase === "night" || v.phase === "witch") {
    const skill = (["attack", "inspect", "protect"] as const).find(can);
    return (
      <div className={s.nightTurn} role="group" aria-label="本轮行动">
        <div className={s.nightInfo}>
          <strong aria-live="polite">{nightHint(v, seat)}</strong>
          {v.wolfTeam && v.teammates.length > 0 && (
            <small>队友 · {seats(v.teammates.map((p) => p.seat))}</small>
          )}
        </div>
        {(v.actions.length > 0 || v.inspection) && (
          <div className={s.actions}>
            {skill && !selected.length && (
              <button disabled>{labels[skill]}</button>
            )}
            {targetButtons}
            {can("attack") &&
              button("空刀", { kind: "attack", targetSeat: null })}
            {can("protect") &&
              button("空守", { kind: "protect", targetSeat: null })}
            {v.inspection && (
              <button onClick={reviewInspection}>查看结果</button>
            )}
          </div>
        )}
      </div>
    );
  }
  const hint =
    v.phase === "nomination"
      ? v.running
        ? "已报名竞选"
        : "暂不上警"
      : can("vote")
        ? v.vote === undefined
          ? "请选择座位或弃票"
          : "已投 · " + target(v.vote)
        : can("shoot")
          ? "请选择开枪目标或放弃"
          : can("badge")
            ? "请选择警徽继承人或撕徽"
            : can("direction")
              ? "选择发言方向，你将最后发言"
              : v.phase === "discussion"
                ? "请自由讨论，到时进入投票"
                : v.speaker
                  ? v.speaker + " 号正在发言"
                  : !v.actions.length
                    ? "等待其他玩家行动"
                    : "请选择行动";
  return (
    <div className={s.turn} role="group" aria-label="本轮行动">
      <strong>
        {seat && selected.length && v.board.size >= 10
          ? seat + " 号 · " + v.players.find((p) => p.seat === seat)?.name
          : hint}
      </strong>
      {v.micRequests?.length ? <p>{seats(v.micRequests)} 申请插麦</p> : null}
      <div className={s.actions}>
        {targetButtons}
        {can("vote") && button("弃票", { kind: "vote", targetSeat: null })}
        {can("shoot") &&
          button("放弃开枪", { kind: "shoot", targetSeat: null }, true)}
        {can("badge") &&
          button("撕毁警徽", { kind: "badge", targetSeat: null }, true)}
        {can("endSpeech") && button("结束发言", { kind: "endSpeech" })}
        {can("extendSpeech") && button("延时 30 秒", { kind: "extendSpeech" })}
        {can("requestMic") && button("申请插麦", { kind: "requestMic" })}
        {can("nominate") && button("上警", { kind: "nominate", running: true })}
        {can("nominate") &&
          button("不上警", { kind: "nominate", running: false })}
        {can("withdraw") && button("退水", { kind: "withdraw" }, true)}
        {can("direction") &&
          (["left", "right"] as const).map((direction) =>
            button(direction === "left" ? "从左开始" : "从右开始", {
              kind: "direction",
              direction,
            }),
          )}
        {can("explode") && button("自爆", { kind: "explode" }, true)}
        {!seat && can("duel") && <span>点座位决斗</span>}
        {!seat && can("explode") && v.self.card.role === "whiteWolfKing" && (
          <span>点座位自爆带人</span>
        )}
      </div>
    </div>
  );
}
