import { useEffect, useRef, useState } from "react";
import type { MatchView } from "@tablio/contracts";
import {
  isWolf,
  roleInfo,
  type Action,
  type ActionKind,
  type RoleId,
} from "@tablio/contracts/werewolf";
import { target, votes, potion, seats } from "./Chronicle";
import s from "./match.module.css";

const tips: Record<RoleId, string> = {
  wolf: "和狼队沟通，选择每晚的袭击目标。白天隐藏自己。",
  wolfKing: "参与夜袭。符合条件出局时，可以开枪带走一人。",
  whiteWolfKing: "自爆时可带走一名非狼队友的存活玩家。",
  seer: "每晚可查验一名其他玩家，夜间行动结束后获知阵营。",
  witch: "解药和毒药各一瓶，每晚最多使用一瓶。",
  hunter: "符合条件出局时，可开枪带走一人。被毒杀不能开枪。",
  guard: "每晚可守护一人，不能连续两夜守护同一人。",
  idiot: "首次被放逐时翻牌存活，失去投票权。",
  knight: "白天可发动一次决斗，选中狼人则狼人出局，选错则自己出局。",
  villager: "从发言和票型判断身份，投票找出狼人。",
};
export function IdentityCard({ view: v }: { view: MatchView }) {
  const card = v.self.card;
  return (
    <div
      className={s.identity}
      data-camp={isWolf(card.role) ? "wolves" : "good"}
    >
      <div>
        <small>
          {isWolf(card.role) ? "狼人" : "好人"}阵营 · {v.self.seat} 号
        </small>
        <h2>{roleInfo[card.role].name}</h2>
      </div>
      <div>
        {tips[card.role]}
        {v.teammates.length > 0 && (
          <b>
            队友　
            {v.teammates
              .map((p) => p.seat + " 号" + roleInfo[p.role].name)
              .join("、")}
          </b>
        )}
        {card.role === "seer" &&
          [...card.inspections].reverse().map((i, n) => (
            <b key={n}>
              查验 {i.seat} 号 · {i.camp === "wolf" ? "狼人" : "好人"}
            </b>
          ))}
        {card.role === "witch" && (
          <b>
            解药 {Number(card.antidote)}　毒药 {Number(card.poison)}
          </b>
        )}
        {card.role === "guard" && (
          <b>上夜守护　{target(card.lastProtectedSeat, "无")}</b>
        )}
        {card.role === "knight" && !card.canDuel && <b>决斗已使用</b>}
      </div>
    </div>
  );
}
const targets = [
  "attack",
  "inspect",
  "protect",
  "poison",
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
  poison: "用毒药",
  vote: "投票",
  shoot: "开枪",
  badge: "传徽",
  allowMic: "批准插麦",
  duel: "决斗",
  explode: "自爆带人",
};
export function selectable(v: MatchView, seat: number, privateOpen: boolean) {
  if (v.phase === "deal" || !v.alive.includes(seat)) return [];
  const card = v.self.card;
  return targets.filter((kind) => {
    if (!v.actions.includes(kind)) return false;
    if (
      !privateOpen &&
      ["explode", "duel", "attack", "inspect", "protect", "poison"].includes(
        kind,
      )
    )
      return false;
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
function WolfChat({
  team,
  act,
  disabled,
}: {
  team: NonNullable<Extract<MatchView, { day: number }>["wolfTeam"]>;
  act: Act;
  disabled: boolean;
}) {
  const [text, write] = useState("");
  const messages = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const log = messages.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [team.chat.length]);
  return (
    <div className={s.chat}>
      <b>狼队频道</b> · {votes(team.votes, "空刀")}
      <div ref={messages}>
        {team.chat.map((line, i) => (
          <p key={i}>
            {line.seat} 号　{line.text}
          </p>
        ))}
      </div>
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
    </div>
  );
}
export function Turn({
  view: v,
  seat,
  act,
  privateOpen,
  disabled,
}: {
  view: MatchView;
  seat?: number;
  act: Act;
  privateOpen: boolean;
  disabled: boolean;
}) {
  if (v.phase === "deal" || v.phase === "result" || v.paused) return null;
  const can = (kind: ActionKind) => v.actions.includes(kind);
  const selected = seat ? selectable(v, seat, privateOpen) : [];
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
  const night = v.phase === "night" || v.phase === "witch";
  if (night && !privateOpen)
    return <p>请私下查看身份与行动，倒计时结束后统一结算。</p>;
  const hint =
    v.phase === "nomination"
      ? v.running
        ? "已报名竞选"
        : "暂不上警"
      : can("vote")
        ? v.vote === undefined
          ? "请选择座位或弃票"
          : "已投 · " + target(v.vote)
        : can("attack")
          ? "选择袭击目标或空刀"
          : can("inspect")
            ? "查验目标 · " + target(v.inspection ?? null, "未选择")
            : can("protect")
              ? "守护目标 · " + target(v.protection ?? null, "未选择")
              : v.potion
                ? "当前选择 · " + potion(v.potion)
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
                          : night && !v.actions.length
                            ? "今晚无需行动，请等待结算"
                            : !v.actions.length
                              ? "等待其他玩家行动"
                              : "请选择行动";
  return (
    <div className={s.turn}>
      <strong>
        {seat && selected.length && v.board.size >= 10
          ? seat + " 号 · " + v.players.find((p) => p.seat === seat)?.name
          : hint}
      </strong>
      {v.attackTarget !== undefined && (
        <p>今晚遇袭 · {target(v.attackTarget, "无人")}</p>
      )}
      {v.micRequests?.length ? <p>{seats(v.micRequests)} 申请插麦</p> : null}
      <div className={s.actions}>
        {selected.map((kind) =>
          button(
            labels[kind] + " " + seat + " 号",
            { kind, targetSeat: seat! },
            ["shoot", "badge", "duel", "explode"].includes(kind),
          ),
        )}
        {can("attack") && button("空刀", { kind: "attack", targetSeat: null })}
        {can("inspect") &&
          button("不查验", { kind: "inspect", targetSeat: null })}
        {can("protect") &&
          button("空守", { kind: "protect", targetSeat: null })}
        {can("save") && button("使用解药", { kind: "save" })}
        {can("skipPotion") && button("不用药", { kind: "skipPotion" })}
        {can("poison") && !seat && <span>点座位用毒药</span>}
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
        {privateOpen &&
          can("explode") &&
          button("自爆", { kind: "explode" }, true)}
        {privateOpen && !seat && can("duel") && <span>点座位决斗</span>}
        {privateOpen &&
          !seat &&
          can("explode") &&
          v.self.card.role === "whiteWolfKing" && <span>点座位自爆带人</span>}
      </div>
      {v.wolfTeam && (
        <WolfChat team={v.wolfTeam} act={act} disabled={disabled} />
      )}
    </div>
  );
}
