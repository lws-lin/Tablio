import {
  roleInfo,
  type Ballot,
  type PublicEvent,
  type NightReport,
  type Potion,
  type Outcome,
} from "@tablio/contracts/werewolf";
import s from "./match.module.css";

export const seats = (list: number[]) =>
  list.length ? list.join("、") + " 号" : "无人";
export const target = (n: number | null, blank = "弃票") =>
  n === null ? blank : n + " 号";
export const votes = (rows: Ballot[], blank?: string) =>
  rows.map((b) => b.seat + " → " + target(b.targetSeat, blank)).join("　") ||
  "无人提交";
export function potion(p: Potion) {
  return p.kind === "save"
    ? "使用解药"
    : p.kind === "poison"
      ? "毒 " + p.targetSeat + " 号"
      : "不用药";
}
const reasons: Record<Outcome["reason"], string> = {
  wolvesEliminated: "所有狼人已出局",
  parity: "狼人数量已达到或超过其他存活玩家",
  eliminateGroup: "神职或平民已全部出局",
  eliminateAll: "所有好人已出局",
  simultaneous: "双方同时达成胜利条件",
  peacefulCycles: "无人出局轮数达到上限",
};
export function victory(outcome: Outcome) {
  return (
    { good: "好人阵营获胜", wolves: "狼人阵营获胜", draw: "本局平局" }[
      outcome.winner
    ] +
    " · " +
    reasons[outcome.reason]
  );
}
function describe(e: PublicEvent) {
  switch (e.type) {
    case "dawn":
      return e.deaths.length ? seats(e.deaths) + " 昨夜出局" : "昨夜平安";
    case "ballot":
      return (
        (e.round === 2 ? "放逐 PK" : "放逐投票") +
        " · " +
        (e.exiled
          ? e.exiled + " 号被放逐"
          : e.tied.length
            ? "平票 " + seats(e.tied)
            : "无人被放逐")
      );
    case "sheriffBallot":
      return (
        (e.round === 2 ? "警选 PK" : "警长投票") +
        " · " +
        (e.elected
          ? e.elected + " 号当选"
          : e.tied.length
            ? "平票 " + seats(e.tied)
            : "无人当选")
      );
    case "explosion":
      return (
        e.seat +
        " 号" +
        roleInfo[e.role].name +
        "自爆" +
        (e.targetSeat ? "，带走 " + e.targetSeat + " 号" : "")
      );
    case "shot":
      return e.seat + " 号开枪带走 " + e.targetSeat + " 号";
    case "duel":
      return e.seat + " 号决斗 " + e.targetSeat + " 号，" + e.died + " 号出局";
    case "idiot":
      return e.seat + " 号白痴翻牌，失去投票权";
    case "nominations":
      return seats(e.seats) + " 上警";
    case "withdrawal":
      return e.seat + " 号退水";
    case "sheriff":
      return e.seat ? e.seat + " 号当选警长" : "本局无警长";
    case "badge":
      return (
        e.seat +
        " 号" +
        (e.targetSeat ? "传徽给 " + e.targetSeat + " 号" : "撕毁警徽")
      );
    case "direction":
      return (
        e.seat + " 号选择从" + (e.direction === "left" ? "左" : "右") + "侧发言"
      );
    case "finished":
      return victory(e.outcome);
  }
}
function Ballots({ rows }: { rows: Ballot[] }) {
  if (rows.length <= 6) return <div>{votes(rows)}</div>;
  return (
    <details>
      <summary>查看票型 · {rows.length} 人</summary>
      <div className={s.ballots}>
        {rows.map((row) => (
          <span key={row.seat}>
            {row.seat} → {row.targetSeat ?? "弃票"}
          </span>
        ))}
      </div>
    </details>
  );
}
function Night({ night: n }: { night: NightReport }) {
  return (
    <li>
      <b>
        第 {n.day} 夜 · {target(n.targetSeat, "空刀")}
        {n.targetSeat ? " 遇袭" : ""}
      </b>
      <div>狼票　{votes(n.attacks, "空刀")}</div>
      {n.protections && <div>守护　{votes(n.protections, "空守")}</div>}
      {n.inspections.map((i) => (
        <div key={i.seat}>
          {i.seat} 号查验 {i.targetSeat} 号 ·{" "}
          {i.camp === "wolf" ? "狼人" : "好人"}
        </div>
      ))}
      {n.potions.map((i) => (
        <div key={i.seat}>
          {i.seat} 号女巫 · {potion(i.choice)}
        </div>
      ))}
      {n.deaths.map((d) => (
        <div key={d.seat}>
          {d.seat} 号出局 ·{" "}
          {d.causes.map((c) => (c === "attack" ? "遇袭" : "中毒")).join("、")}
        </div>
      ))}
      {!!n.chat?.length && (
        <details>
          <summary>狼队聊天 · {n.chat.length} 条</summary>
          {n.chat.map((m, i) => (
            <div key={i}>
              {m.seat} 号　{m.text}
            </div>
          ))}
        </details>
      )}
    </li>
  );
}
export function Chronicle({
  events,
  nights,
}: {
  events: PublicEvent[];
  nights?: NightReport[];
}) {
  return (
    <div className={s.history}>
      <h3>{nights ? "全局复盘" : "对局记录"}</h3>
      {nights && (
        <>
          <h4>夜间行动</h4>
          <ol>
            {nights.map((n) => (
              <Night key={n.day} night={n} />
            ))}
          </ol>
          <h4>公开事件</h4>
        </>
      )}
      {!events.length ? (
        <p>天亮后，死讯和票型会出现在这里。</p>
      ) : (
        <ol>
          {(nights ? events : [...events].reverse()).map((e, i) => (
            <li key={nights ? i : events.length - 1 - i}>
              <b>第 {e.day} 天</b>　{describe(e)}
              {"votes" in e && <Ballots rows={e.votes} />}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
