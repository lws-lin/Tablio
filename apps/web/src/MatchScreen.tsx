import { useEffect, useRef, useState } from "react";
import type { MatchView, Member, PersonalCode, Room } from "@tablio/contracts";
import { roleInfo, type Action } from "@tablio/contracts/werewolf";
import { MyCode, type Send } from "./Recovery";
import { Logo, Icon } from "./Pieces";
import { Avatar } from "./Avatar";
import { BoardEditor } from "./BoardEditor";
import { DevicePicker, TableHost } from "./Hosting";
import { Chronicle, seats, victory } from "./Chronicle";
import { IdentityCard, Turn, selectable } from "./Turn";
import s from "./match.module.css";
import base from "./app.module.css";

const titles: Record<MatchView["phase"], string> = {
  deal: "查收身份牌",
  night: "夜间行动",
  witch: "女巫行动",
  nomination: "竞选警长",
  campaign: "竞选发言",
  withdrawal: "退水确认",
  sheriffVote: "警长投票",
  sheriffPkSpeech: "警选 PK 发言",
  sheriffPkVote: "警选 PK 投票",
  direction: "选择发言方向",
  shot: "开枪时刻",
  resolution: "正在结算",
  badge: "移交警徽",
  lastWords: "发表遗言",
  speech: "轮流发言",
  discussion: "自由讨论",
  vote: "放逐投票",
  pkSpeech: "放逐 PK 发言",
  pkVote: "放逐 PK 投票",
  result: "本局结束",
};
type Props = {
  view: MatchView;
  room: Room;
  me: Member;
  disabled: boolean;
  error: string;
  personal: PersonalCode | null;
  send: Send;
  onBack: () => void;
};

function useServerTime(timestamp: number) {
  const [offset, setOffset] = useState(() => timestamp - Date.now());
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setOffset(timestamp - Date.now());
    setNow(Date.now());
  }, [timestamp]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  return now + offset;
}
// LAN pages over HTTP may not have crypto.randomUUID.
function actionId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}
export function MatchScreen(props: Props) {
  const { view, room, me, disabled, error, personal, send, onBack } = props;
  const { matchId, phaseId, poll, phase } = view;
  const menu = useRef<HTMLDialogElement>(null);
  const [open, reveal] = useState(false);
  const [target, select] = useState<{ seat: number; phaseId: number }>();
  const [notice, setNotice] = useState("");
  const seat = target?.phaseId === phaseId ? target.seat : undefined;
  const now = useServerTime(view.serverNow);
  const deadline = poll?.deadline ?? view.deadlineAt;
  const seconds = Math.max(
    0,
    Math.ceil(
      (deadline === null ? (view.remainingMs ?? 0) : deadline - now) / 1000,
    ),
  );
  const cooldown = Math.max(
    0,
    Math.ceil(((view.cooldownUntil ?? 0) - now) / 1000),
  );
  const host = me.id === view.hostId;
  const finished = phase === "result";
  const night = phase === "night" || phase === "witch";
  const play = phase === "deal" ? null : view;
  const blocked = disabled || view.paused || (!finished && seconds === 0);
  function hide() {
    reveal(false);
    select(undefined);
    setNotice("");
  }
  useEffect(() => {
    window.addEventListener("blur", hide);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("blur", hide);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
  useEffect(() => {
    hide();
  }, [phaseId, view.paused]);
  function act(action: Action, done?: (error?: string) => void) {
    send(
      { type: "match.action", matchId, phaseId, actionId: actionId(), action },
      (message) => {
        if (!message) {
          select(undefined);
          if (action.kind === "confirm") hide();
        }
        setNotice(message ?? "");
        done?.(message);
      },
    );
  }
  return (
    <main className={s.table}>
      <header className={s.top}>
        <Logo />
        <span>房间 {room.code}</span>
        <button
          onClick={() => {
            hide();
            menu.current?.showModal();
          }}
          aria-label="对局菜单"
        >
          <Icon name="settings" />
          菜单
        </button>
      </header>
      <dialog ref={menu} className={base.panel} aria-label="对局菜单">
        <h3>对局菜单 · {room.code}</h3>
        {host && !finished && (
          <DevicePicker
            {...{ room, send, disabled }}
            privatePhase={night || phase === "deal"}
          />
        )}
        <BoardEditor
          board={view.board}
          version={0}
          disabled={disabled}
          send={send}
          host={false}
        />
        {!finished && (
          <MyCode
            {...{ me, personal, send, disabled, matchId }}
            roomCode={room.code}
          />
        )}
        {host && !finished && (
          <>
            <button
              disabled={disabled || !!poll}
              onClick={() => {
                menu.current?.close();
                send({ type: "match.pause", matchId, paused: !view.paused });
              }}
            >
              {view.paused ? "继续游戏" : "暂停游戏"}
            </button>
            <button
              disabled={disabled || !!poll || cooldown > 0}
              className={base.danger}
              onClick={() => {
                if (
                  window.confirm(
                    "发起 30 秒中止投票？超过半数存活玩家同意后结束本局，不生成复盘。",
                  )
                ) {
                  menu.current?.close();
                  send({ type: "match.abort", matchId });
                }
              }}
            >
              {cooldown ? "冷却 " + cooldown + " 秒" : "发起中止投票"}
            </button>
          </>
        )}
        <div>
          <button onClick={onBack}>返回大厅</button>
          <button
            disabled={disabled}
            onClick={() => {
              if (
                finished ||
                window.confirm("游戏将继续。座位会保留，可在大厅返回本局。")
              )
                send({ type: "leave" });
            }}
          >
            {finished ? "退出房间" : "暂时离席"}
          </button>
        </div>
        <button onClick={() => menu.current?.close()}>关闭</button>
      </dialog>
      <div className={s.banner} data-day={!night && phase !== "deal"}>
        <div>
          <small>
            狼人杀　/　
            {phase === "deal"
              ? view.board.size + " 人局"
              : "第 " + view.day + (night ? " 夜" : " 天")}
          </small>
          <h1>
            {poll ? "中止投票" : view.paused ? "游戏暂停" : titles[phase]}
          </h1>
        </div>
        {!finished && (
          <b className={s.clock} data-urgent={seconds <= 5 && !view.paused}>
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
          </b>
        )}
      </div>
      {view.mode === "local" && <TableHost {...{ view, me }} />}
      {(error || notice) && (
        <p role="alert" className={s.issue}>
          {error || notice}
        </p>
      )}
      {poll ? (
        <div className={s.poll}>
          <strong>
            同意 {poll.yes} 票 · 通过需要 {poll.required} 票
          </strong>
          <p>中止后不计胜负，不生成复盘。未通过将恢复原状态。</p>
          {poll.canVote ? (
            poll.vote === undefined ? (
              <div className={s.actions}>
                {[true, false].map((agree) => (
                  <button
                    key={String(agree)}
                    disabled={disabled || seconds === 0}
                    onClick={() =>
                      send({
                        type: "match.ballot",
                        matchId,
                        pollId: poll.id,
                        agree,
                      })
                    }
                  >
                    {agree ? "同意中止" : "继续本局"}
                  </button>
                ))}
              </div>
            ) : (
              <b>{poll.vote ? "已投同意" : "已投反对"}</b>
            )
          ) : (
            <b>仅存活玩家可以投票</b>
          )}
        </div>
      ) : (
        view.paused && (
          <div className={s.poll}>
            当前阶段 · {titles[phase]}　
            {host ? (
              <button
                disabled={disabled}
                onClick={() =>
                  send({ type: "match.pause", matchId, paused: false })
                }
              >
                继续游戏
              </button>
            ) : (
              "等待房主继续游戏"
            )}
          </div>
        )
      )}
      <div className={s.columns}>
        <section className={s.panel}>
          {play?.result ? (
            <div className={s.finish}>
              <h2>{victory(play.result.outcome)}</h2>
              {host ? (
                <button
                  disabled={disabled}
                  onClick={() => send({ type: "match.rematch", matchId })}
                >
                  再来一局
                </button>
              ) : (
                <p>等待房主开启下一局</p>
              )}
            </div>
          ) : (
            <>
              <div className={s.mine}>
                <b>
                  {me.seat} 号 · {me.name}
                </b>
                <button
                  onClick={() => (open ? hide() : reveal(true))}
                  disabled={view.paused}
                >
                  <Icon name="book" />
                  {open
                    ? "收起身份"
                    : phase === "deal"
                      ? "查看身份"
                      : "身份与行动"}
                </button>
              </div>
              {open && !view.paused && <IdentityCard view={view} />}
              {phase === "deal" && !view.paused && (
                <div className={s.deal}>
                  {!open && !view.confirmed && (
                    <button
                      className={s.card}
                      aria-label="翻开身份牌"
                      onClick={() => reveal(true)}
                    >
                      <span>✦</span>
                      <strong>?</strong>
                      <span>点击翻牌</span>
                    </button>
                  )}
                  {view.confirmed ? (
                    <p>已确认，等待其他玩家看牌。</p>
                  ) : open ? (
                    <button
                      disabled={blocked}
                      onClick={() => act({ kind: "confirm" })}
                    >
                      <Icon name="check" />
                      确认身份
                    </button>
                  ) : (
                    <p>请独自查看。全员确认或倒计时结束后入夜。</p>
                  )}
                </div>
              )}
            </>
          )}
          <div className={s.row}>
            <strong>座位</strong>
            {play && (
              <span>
                存活 {play.alive.length} / {view.board.size}
              </span>
            )}
            {play?.sheriff && <b>警长 · {play.sheriff} 号</b>}
          </div>
          {play?.election && (
            <p>
              候选人 ·{" "}
              {seats(
                play.election.nominees.filter(
                  (n) => !play.election!.withdrawn.includes(n),
                ),
              )}
            </p>
          )}
          {play?.choices?.length && play.phase.toLowerCase().includes("pk") ? (
            <p>PK · {seats(play.choices)}</p>
          ) : null}
          <div className={s.seats} data-large={view.board.size > 9}>
            {room.members.map(({ id, avatar, name, seat: n }) => {
              const role = play?.revealed.find((r) => r.seat === n)?.role;
              const dead = !!play && !play.alive.includes(n);
              const choices = selectable(view, n, open);
              const tags = [
                dead ? "出局" : "",
                view.offline?.includes(n) ? "离线" : "",
                play?.speaker === n ? "发言中" : "",
                role ? roleInfo[role].name : "",
                play?.sheriff === n ? "警长" : "",
              ].filter(Boolean);
              return (
                <button
                  key={id}
                  data-me={n === me.seat}
                  data-speaking={play?.speaker === n}
                  data-dead={dead}
                  aria-pressed={seat === n}
                  disabled={blocked || !choices.length}
                  onClick={() =>
                    select(seat === n ? undefined : { seat: n, phaseId })
                  }
                >
                  <span>{n}</span>
                  <Avatar image={avatar} size={22} />
                  <b>{name}</b>
                  <small>
                    {tags.join(" · ") ||
                      (n === me.seat ? "我" : choices.length ? "可选" : "")}
                  </small>
                </button>
              );
            })}
          </div>
          <Turn
            key={phaseId}
            view={view}
            seat={seat}
            act={act}
            privateOpen={open}
            disabled={blocked}
          />
        </section>
        <aside className={s.panel}>
          {play ? (
            <Chronicle events={play.history} nights={play.result?.nights} />
          ) : (
            <>
              <h3>本局提示</h3>
              <p>发牌后仅本人可以查看身份。离开页面会自动收起身份牌。</p>
              <p>换设备前，请在对局菜单里保存个人恢复码。</p>
            </>
          )}
          <BoardEditor
            board={view.board}
            version={0}
            disabled={disabled}
            send={send}
            host={false}
          />
        </aside>
      </div>
    </main>
  );
}
