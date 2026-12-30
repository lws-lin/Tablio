import {
  roleInfo,
  type Ballot,
  type PublicEvent,
  type NightReport,
  type PlayView,
  type Potion,
} from "@tablio/contracts/werewolf";
import s from "./match.module.css";
import { Icon, SleepingMoon } from "./Pieces";
import { victory } from "./narration";

export const seats = (list: number[]) =>
  list.length ? list.join("、") + " 号" : "无人";
export const target = (n: number | null, blank = "弃票") =>
  n === null ? blank : n + " 号";
export const votes = (rows: Ballot[], blank?: string) =>
  rows.map((b) => b.seat + " → " + target(b.targetSeat, blank)).join("　") ||
  "无人提交";
export function potion(p: Potion, attacked?: number | null) {
  const save = attacked ? "救 " + target(attacked) : "使用解药";
  if (p.kind === "skipPotion") return "不用药";
  if (p.kind === "save") return save;
  return (
    (p.kind === "saveAndPoison" ? save + " · " : "") +
    "毒 " +
    target(p.targetSeat)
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
  if (!rows.length) return <div>无人提交</div>;
  const groups = new Map<number | null, number[]>();
  for (const { seat, targetSeat } of rows) {
    const voters = groups.get(targetSeat);
    if (voters) voters.push(seat);
    else groups.set(targetSeat, [seat]);
  }
  // Count voters, not weighted votes. The sheriff's extra half vote is
  // applied by the engine, not reflected in the number of people here.
  const breakdown = (
    <dl className={s.ballots} aria-label="投票分组">
      {[...groups]
        .sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity))
        .map(([seat, voters]) => (
          <div key={seat ?? "abstain"}>
            <dt>{seat === null ? "弃票" : "投给 " + seat + " 号"}</dt>
            <dd className={s.voters} aria-label={"投票人 " + seats(voters)}>
              {voters.map((voter) => (
                <span key={voter}>{voter}</span>
              ))}
            </dd>
            <dd>{voters.length} 人</dd>
          </div>
        ))}
    </dl>
  );
  if (rows.length <= 6) return breakdown;
  return (
    <details>
      <summary>查看票型 · {rows.length} 人</summary>
      {breakdown}
    </details>
  );
}
function Night({
  night: n,
  children,
}: {
  night: NightReport;
  children?: React.ReactNode;
}) {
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
      {children}
      {n.potions.map((i) => (
        <div key={i.seat}>
          {i.seat} 号女巫 · {potion(i.choice, n.targetSeat)}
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
function groupDays(events: PublicEvent[], replay: boolean) {
  // Public events are appended in order. Keep the original index as a stable
  // key so a new event above an expanded vote never moves its open state.
  const days = new Map<number, { event: PublicEvent; index: number }[]>();
  for (let i = 0; i < events.length; i++) {
    const index = replay ? i : events.length - 1 - i;
    const event = events[index];
    const group = days.get(event.day);
    if (group) group.push({ event, index });
    else days.set(event.day, [{ event, index }]);
  }
  return Array.from(days);
}

export function Chronicle({
  view,
  nightNote,
  openDays,
  onDayToggle,
}: {
  view: Pick<PlayView, "history" | "result" | "players" | "revealed">;
  nightNote?: (day: number) => React.ReactNode;
  openDays: Record<string, boolean>;
  onDayToggle: (id: string, open: boolean) => void;
}) {
  const { history: events, result } = view;
  const nights = result?.nights;
  return (
    <div className={s.history}>
      <h3>{nights ? "全局复盘" : "对局记录"}</h3>
      {nights && (
        <>
          <details>
            <summary>座位与身份 · {view.players.length} 人</summary>
            {view.revealed.map(({ seat, role }) => (
              <div className={s.person} key={seat}>
                <span>
                  {seat} 号 · {view.players.find((p) => p.seat === seat)?.name}
                </span>
                <b>{roleInfo[role].name}</b>
              </div>
            ))}
          </details>
          <h4>夜间行动</h4>
          <ol>
            {nights.map((n) => (
              <Night key={n.day} night={n}>
                {nightNote?.(n.day)}
              </Night>
            ))}
          </ol>
          <h4>公开事件</h4>
        </>
      )}
      {!events.length ? (
        <div className={s.empty}>
          <SleepingMoon />
          <p>天亮后，这里会显示死讯和票型。</p>
        </div>
      ) : (
        groupDays(events, !!nights).map(([day, rows], i) => {
          const id = (nights ? "replay-" : "live-") + day;
          const open = openDays[id] ?? (!!nights || i === 0);
          return (
            <details
              key={id}
              className={s.day}
              open={open}
              onToggle={({ target, currentTarget }) => {
                if (target === currentTarget && currentTarget.open !== open)
                  onDayToggle(id, currentTarget.open);
              }}
            >
              <summary>
                第 {day} 天
                <Icon name="next" />
              </summary>
              <ol>
                {rows.map(({ event, index }) => (
                  <li key={index}>
                    {describe(event)}
                    {"votes" in event && <Ballots rows={event.votes} />}
                  </li>
                ))}
              </ol>
            </details>
          );
        })
      )}
    </div>
  );
}
