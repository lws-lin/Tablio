import { useEffect, useRef, useState } from "react";
import type { MatchView, Member, PersonalCode, Room } from "@tablio/contracts";
import { roleInfo, type Action } from "@tablio/contracts/werewolf";
import { MyCode, type Send } from "./Recovery";
import { Logo, Icon } from "./Pieces";
import { SeatTile } from "./SeatGrid";
import type { RoomVoiceUI } from "./OnlineVoice";
import { BoardEditor } from "./BoardEditor";
import { TableHost } from "./Hosting";
import { readPreferences, savePreferences } from "./narrator";
import { prepareNightMusic, useNightMusic } from "./nightMusic";
import { nightInstruction, victory } from "./narration";
import { NightCurtain } from "./NightCurtain";
import { RoomMenu } from "./RoomMenu";
import { Chronicle, seats } from "./Chronicle";
import { CardBack, IdentityCard } from "./IdentityCard";
import { Turn, WolfChat, selectable } from "./Turn";
import { witchOptions, WitchTurn } from "./WitchTurn";
import { InspectionResult } from "./InspectionResult";
import s from "./match.module.css";
import base from "./app.module.css";

export const titles: Record<MatchView["phase"], string> = {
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
  dusk: "入夜倒计时",
  result: "本局结束",
};
type Common = {
  voice: RoomVoiceUI;
  view: MatchView;
  me: Member;
  disabled: boolean;
  error: string;
  send: Send;
};
type Live = Common & {
  room: Room;
  personal: PersonalCode | null;
  onBack: () => void;
  preview?: never;
};
type Props =
  | Live
  | (Common & {
      room: Pick<Room, "members">;
      preview: {
        toolbar: (showAction: () => void) => React.ReactNode;
        prompt?: string;
        readingInspection: (reading: boolean) => void;
        musicPaused: boolean;
        nightNote: (day: number) => React.ReactNode;
        tips: React.ReactNode;
        mute: [boolean, (value: boolean) => void];
        reviewing: [boolean, (value: boolean) => void];
      };
    });

function useServerTime(timestamp: number, virtual: boolean) {
  const [offset, setOffset] = useState(() => timestamp - Date.now());
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (virtual) return;
    setOffset(timestamp - Date.now());
    setNow(Date.now());
  }, [timestamp, virtual]);
  useEffect(() => {
    if (virtual) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [virtual]);
  return virtual ? timestamp : now + offset;
}
// LAN pages over HTTP may not have crypto.randomUUID.
function actionId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
}
export function MatchScreen(props: Props) {
  const { view, room, me, disabled, error, send } = props;
  const { matchId, phaseId, poll, phase } = view;
  const [revealedAt, reveal] = useState<number>();
  const [actionAt, openAction] = useState<number>();
  const [away, setAway] = useState(false);
  const [target, select] = useState<{ seat: number; phaseId: number }>();
  const [inspection, showInspection] = useState<{
    phaseId: number;
    day: number;
    index: number;
  }>();
  const [notice, setNotice] = useState("");
  // Keep the player's choices when the day/night scroll area remounts.
  const [openDays, setOpenDays] = useState<Record<string, boolean>>({});
  const commandRef = useRef<HTMLDivElement>(null);
  function showCommand() {
    commandRef.current?.scrollIntoView({ block: "nearest" });
  }
  const seat = target?.phaseId === phaseId ? target.seat : undefined;
  const now = useServerTime(view.serverNow, !!props.preview);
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
  const [music, setMusic] = useState(() => readPreferences().music);
  useNightMusic(
    view.mode === "online" && music && !finished,
    night && !view.paused && !poll && !props.preview?.musicPaused,
    !!props.voice?.speakers.length,
  );
  const play = phase === "deal" ? null : view;
  const step = play?.nightStep;
  const title = step ? nightInstruction(step).title : titles[phase];
  const role = view.self.card.role;
  const identityOpen = revealedAt === phaseId;
  // During daytime speeches keep hidden skills behind the same entry for all.
  const localSkills =
    view.mode === "local" &&
    ["campaign", "sheriffPkSpeech", "speech", "discussion"].includes(phase);
  const actionOpen =
    actionAt === phaseId ||
    (step?.kind === "report" && role === "seer" && actionAt === phaseId - 1);
  const acting = !away && !view.paused && !poll && !(props.preview && disabled);
  // The engine filters actions by night step, role, life and remaining skills.
  const myTurn = acting && step?.kind === "act" && view.actions.length > 0;
  const turnView =
    localSkills && !actionOpen
      ? {
          ...view,
          actions: view.actions.filter(
            (kind) => kind !== "explode" && kind !== "duel",
          ),
        }
      : view;
  const inspecting = inspection?.phaseId === phaseId;
  const blocked =
    disabled ||
    (inspecting && view.actions.includes("inspect")) ||
    view.paused ||
    (!finished && seconds === 0);
  // The final inspection can move straight to the report, witch, or daytime.
  // Read only this request's entry, never the last result from a previous night.
  const result =
    inspection &&
    acting &&
    play?.day === inspection.day &&
    (view.mode === "online" || inspecting || step?.kind === "report") &&
    view.self.card.role === "seer"
      ? view.self.card.inspections[inspection.index]
      : undefined;
  function hide() {
    showInspection(undefined);
    reveal(undefined);
    openAction(undefined);
    select(undefined);
    setNotice("");
  }
  useEffect(() => {
    function blur() {
      hide();
      setAway(true);
    }
    function focus() {
      setAway(document.hidden);
    }
    function visibility() {
      if (document.hidden) blur();
      else focus();
    }
    window.addEventListener("blur", blur);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  useEffect(() => {
    if (view.paused || poll) hide();
    setNotice("");
  }, [phaseId, view.paused, poll?.id]);
  function act(action: Action, done?: (error?: string) => void) {
    if (action.kind === "inspect") {
      if (
        inspecting ||
        !view.actions.includes("inspect") ||
        !play ||
        view.self.card.role !== "seer"
      )
        return;
      showInspection({
        phaseId,
        day: play.day,
        index: view.self.card.inspections.length,
      });
    }
    send(
      { type: "match.action", matchId, phaseId, actionId: actionId(), action },
      (message) => {
        if (action.kind === "inspect" && message)
          showInspection((current) =>
            current?.phaseId === phaseId ? undefined : current,
          );
        if (!message) {
          if (action.kind !== "wolfChat") select(undefined);
          if (action.kind === "confirm") hide();
        }
        setNotice(message ?? "");
        done?.(message);
      },
    );
  }
  const rows = Math.ceil(view.board.size / 2);
  const voice = props.voice;
  const witch = acting ? witchOptions(view) : undefined;
  const tiles = [...room.members]
    .sort((a, b) => a.seat - b.seat)
    .map(({ id, avatar, name, seat: n }) => {
      const role = play?.revealed.find((r) => r.seat === n)?.role;
      const dead = !!play && !play.alive.includes(n);
      const choices = acting ? selectable(turnView, n) : [];
      const poisonable = witch?.canPoison && !dead && n !== me.seat;
      const poisoned = witch?.poisonSeat === n;
      const saved = witch?.saving && witch.attackTarget === n;
      const mark = poisoned ? (saved ? "救＋毒" : "毒") : saved ? "救" : "";
      const speaking = play?.speaker === n && !view.paused && !poll;
      const offline = view.offline?.includes(n);
      const talking = !offline && !!voice?.speakers.includes(n);
      // During registration only the viewer's own choice is available.
      const nominated =
        play?.phase === "nomination"
          ? play.running && n === me.seat
          : play?.election?.nominees.includes(n);
      const withdrawn = play?.election?.withdrawn.includes(n);
      const hand = nominated ? (withdrawn ? "已退水" : "已上警") : "";
      const tags = [
        dead ? "出局" : "",
        offline ? "离线" : "",
        speaking ? "发言中" : "",
        role ? roleInfo[role].name : "",
        play?.sheriff === n ? "警长" : "",
        hand,
      ].filter(Boolean);
      const title = [
        n + " 号",
        name,
        n === me.seat && "我",
        ...tags,
        talking && "正在说话",
        saved && "已选解药",
        poisonable && (poisoned ? "取消毒药" : "下毒"),
      ]
        .filter(Boolean)
        .join(" · ");
      const props = {
        "data-speaking": speaking,
        "data-dead": dead,
        "data-potion": poisoned ? "poison" : saved ? "save" : undefined,
        "aria-pressed": poisoned || seat === n,
        "aria-label": title,
        title,
        disabled: blocked || (!poisonable && !choices.length),
        onClick: () => {
          if (witch && poisonable) act(witch.toggle(n));
          else select(seat === n ? undefined : { seat: n, phaseId });
          requestAnimationFrame(showCommand);
        },
      };
      return (
        <SeatTile
          key={id}
          {...props}
          seat={n}
          name={name}
          image={avatar}
          highlight={n === me.seat}
          talking={talking}
          turn={speaking && !offline}
          badge={
            <>
              {play?.sheriff === n && <span className={s.sheriff}>警</span>}
              {hand && (
                <span
                  className={s.hand}
                  data-withdrawn={withdrawn}
                  role="img"
                  aria-label={hand}
                  title={hand}
                >
                  <Icon name="hand" />
                </span>
              )}
              {mark && <span className={s.potionMark}>{mark}</span>}
              {((!speaking && !talking && dead) || offline) && (
                <span className={s.state}>{offline ? "离线" : "出局"}</span>
              )}
            </>
          }
        >
          {role && <small>{roleInfo[role].name}</small>}
        </SeatTile>
      );
    });
  const turn = witch ? (
    <WitchTurn options={witch} act={act} disabled={blocked} />
  ) : (
    acting && (
      <Turn
        key={phaseId}
        view={turnView}
        seat={seat}
        act={act}
        disabled={blocked}
        reviewInspection={() => {
          if (play?.inspection && view.self.card.role === "seer")
            showInspection({
              phaseId,
              day: play.day,
              index: view.self.card.inspections.length - 1,
            });
        }}
      />
    )
  );
  return (
    <main className={s.table} data-large={view.board.size >= 10}>
      {result && play && (
        <InspectionResult
          day={play.day}
          seat={result.seat}
          name={play.players.find((p) => p.seat === result.seat)?.name}
          camp={result.camp}
          onReading={props.preview?.readingInspection}
          dismiss={() => showInspection(undefined)}
        />
      )}
      {props.preview ? (
        props.preview.toolbar(() => {
          if (step) openAction(phaseId);
          requestAnimationFrame(showCommand);
        })
      ) : (
        <LiveHeader
          key={finished ? "result" : "match"}
          {...{ props, hide, cooldown }}
        />
      )}
      <div className={s.banner} data-day={!night && phase !== "deal"}>
        <div>
          <small>
            {!props.preview?.prompt && "狼人杀　/　"}
            {phase === "deal"
              ? view.board.size + " 人局"
              : "第 " + view.day + (night ? " 夜" : " 天")}
            {props.preview?.prompt && " · " + props.preview.prompt}
          </small>
          <h1>{poll ? "中止投票" : view.paused ? "游戏暂停" : title}</h1>
        </div>
        {!finished && (!step || step.kind === "act" || poll) && (
          <b className={s.clock} data-urgent={seconds <= 5 && !view.paused}>
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
          </b>
        )}
      </div>
      {voice?.bar}
      {(view.mode === "local" || finished) && (
        <TableHost
          {...{ view, me, send }}
          mute={props.preview?.mute}
          reviewing={props.preview?.reviewing}
          pendingInspection={!!result}
        />
      )}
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
      ) : view.paused ? (
        <div className={s.poll}>
          当前阶段 · {title}　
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
      ) : step && play && !(myTurn && actionOpen) ? (
        <NightCurtain
          view={play}
          canAct={myTurn}
          open={acting && actionOpen}
          canReview={acting && !!play.inspection}
          toggle={() => (actionOpen ? hide() : openAction(phaseId))}
        />
      ) : (
        <section className={s.panel}>
          <div className={s.mine}>
            {play?.result ? (
              <>
                <h2>{victory(play.result.outcome)}</h2>
                {host ? (
                  <button
                    disabled={disabled}
                    onClick={() => send({ type: "match.rematch", matchId })}
                  >
                    再来一局
                  </button>
                ) : (
                  <small>等待房主开局</small>
                )}
              </>
            ) : (
              <>
                <b>
                  {me.seat} 号 · {me.name}
                </b>
                {view.mode === "online" && window.AudioContext && (
                  <button
                    className={s.music}
                    role="switch"
                    aria-checked={music}
                    aria-label="夜间音乐"
                    title={music ? "关闭夜间音乐" : "开启夜间音乐"}
                    onClick={() => {
                      if (!music) prepareNightMusic();
                      savePreferences({ ...readPreferences(), music: !music });
                      setMusic(!music);
                    }}
                  >
                    <Icon name={music ? "music" : "musicOff"} />
                  </button>
                )}
                {(step || localSkills) && acting && (
                  <button
                    onClick={() => {
                      if (step) hide();
                      else {
                        openAction(actionOpen ? undefined : phaseId);
                        select(undefined);
                      }
                    }}
                  >
                    <Icon name={actionOpen ? "close" : "play"} />
                    {actionOpen ? "收起行动" : "我的行动"}
                  </button>
                )}
                <button
                  className={s.showCard}
                  onClick={() => reveal(phaseId)}
                  disabled={view.paused || !!poll}
                  aria-haspopup="dialog"
                  aria-expanded={identityOpen}
                >
                  <Icon name="cards" />
                  查看身份
                </button>
              </>
            )}
            <BoardEditor
              key={finished ? "result" : "match"}
              board={view.board}
              version={0}
              disabled={disabled}
              send={send}
              host={false}
              compact
            />
          </div>
          {identityOpen && !view.paused && !poll && (
            <IdentityCard
              view={view}
              disabled={blocked}
              onClose={() => reveal(undefined)}
              onConfirm={
                view.phase === "deal" && !view.confirmed
                  ? () => act({ kind: "confirm" })
                  : undefined
              }
            />
          )}
          <div className={s.stage}>
            <div
              role="group"
              aria-label="对局座位"
              className={base.grid + " " + s.crowd}
            >
              {[tiles.slice(0, rows), tiles.slice(rows)].map(
                (column, index) => (
                  <div
                    key={index}
                    className={s.rail}
                    style={{
                      gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
                    }}
                  >
                    {column}
                  </div>
                ),
              )}
            </div>
            <div className={s.middle}>
              {play && (
                <div className={s.stats}>
                  <span>
                    <Icon name="people" />
                    存活 {play.alive.length}/{view.board.size}
                  </span>
                  {play.sheriff && (
                    <b>
                      <Icon name="crown" />
                      警长 · {play.sheriff} 号
                    </b>
                  )}
                </div>
              )}
              <div
                role="region"
                aria-label="对局详情"
                className={s.details}
                key={
                  finished
                    ? "replay"
                    : night
                      ? "night"
                      : phase === "deal"
                        ? "deal"
                        : "day"
                }
                tabIndex={0}
              >
                <aside
                  className={s.readout}
                  data-dealing={view.phase === "deal"}
                >
                  {view.phase === "deal" ? (
                    <>
                      <div className={s.deal}>
                        {view.confirmed ? (
                          <>
                            <strong>
                              <Icon name="check" /> 已确认身份
                            </strong>
                            <p>等待其他玩家看牌</p>
                          </>
                        ) : (
                          <>
                            <div className={s.deck}>
                              <CardBack onReveal={() => reveal(phaseId)} />
                            </div>
                            <strong>请独自查看身份</strong>
                            <p>全员确认或倒计时结束后入夜</p>
                          </>
                        )}
                      </div>
                      <details className={s.tips}>
                        <summary>
                          {props.preview ? "模拟提示" : "本局提示"}
                        </summary>
                        {props.preview ? (
                          props.preview.tips
                        ) : (
                          <>
                            <p>离开页面会自动收起身份牌。</p>
                            <p>换设备前，请在对局菜单里保存个人恢复码。</p>
                          </>
                        )}
                      </details>
                    </>
                  ) : (
                    <>
                      {view.election && (
                        <div className={s.candidates}>
                          候选人 ·{" "}
                          {seats(
                            view.election.nominees.filter(
                              (n) => !view.election!.withdrawn.includes(n),
                            ),
                          )}
                        </div>
                      )}
                      {view.choices?.length &&
                      view.phase.toLowerCase().includes("pk") ? (
                        <div className={s.candidates}>
                          PK · {seats(view.choices)}
                        </div>
                      ) : null}
                      {acting && view.wolfTeam && (
                        <WolfChat
                          key={phaseId}
                          team={view.wolfTeam}
                          act={act}
                          disabled={blocked}
                        />
                      )}
                      <Chronicle
                        view={view}
                        nightNote={props.preview?.nightNote}
                        openDays={openDays}
                        onDayToggle={(id, open) =>
                          setOpenDays((days) => ({ ...days, [id]: open }))
                        }
                      />
                    </>
                  )}
                </aside>
                <div className={s.command} ref={commandRef}>
                  {localSkills &&
                    actionOpen &&
                    !view.actions.some(
                      (kind) => kind === "explode" || kind === "duel",
                    ) && <small>本轮无额外技能</small>}
                  {turn}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}

function LiveHeader({
  props,
  hide,
  cooldown,
}: {
  props: Live;
  hide: () => void;
  cooldown: number;
}) {
  const { view, room, me, disabled, personal, send, onBack } = props;
  const { matchId, poll, phase } = view;
  const menu = useRef<HTMLDialogElement>(null);
  const host = me.id === view.hostId;
  const finished = phase === "result";
  const night = phase === "night" || phase === "witch";
  return (
    <>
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
      <RoomMenu
        dialog={menu}
        {...{ room, host, send, disabled }}
        privatePhase={night || phase === "deal"}
        footer={
          <div>
            <button onClick={onBack}>
              <Icon name="back" />
              返回大厅
            </button>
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
              <Icon name="exit" />
              {finished ? "退出房间" : "暂时离席"}
            </button>
          </div>
        }
      >
        <BoardEditor
          board={view.board}
          version={0}
          disabled={disabled}
          send={send}
          host={false}
        />
        {!finished && (
          <div className={s.code}>
            <MyCode
              {...{ me, personal, send, disabled, matchId }}
              roomCode={room.code}
            />
          </div>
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
      </RoomMenu>
    </>
  );
}
