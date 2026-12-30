import { useEffect, useReducer, useRef, useState } from "react";
import type { MatchView, Member, PlayMode } from "@tablio/contracts";
import {
  roleId,
  roleInfo,
  type Action,
  type Board,
  type RoleId,
} from "@tablio/contracts/werewolf";
import { defaultBoard, validateBoard } from "@tablio/werewolf";
import { Simulation } from "@tablio/werewolf/simulation";
import { MatchScreen, titles } from "./MatchScreen";
import { useMatchBack } from "./useMatchBack";
import { Icon, Logo } from "./Pieces";
import { ModePicker } from "./Hosting";
import { SimulationVoice } from "./NarratorSettings";
import { prepareNightMusic } from "./nightMusic";
import { readPreferences } from "./narrator";
import { BoardEditor } from "./BoardEditor";
import { RoleBadge } from "./RoleBadge";
import { savedAvatar } from "./Avatar";
import { potion, target } from "./Chronicle";
import { nightInstruction } from "./narration";
import type { Send } from "./Recovery";
import s from "./simulation.module.css";

export default function SimulationScreen() {
  const [mode, setMode] = useState<PlayMode>(() =>
    new URLSearchParams(location.search).get("mode") === "local"
      ? "local"
      : "online",
  );
  const [board, setBoard] = useState(() => defaultBoard(6));
  const [role, setRole] = useState<RoleId>();
  const [game, setGame] = useState<Simulation>();

  function setup(next: Board) {
    setBoard(next);
    if (role && !next.counts[role]) setRole(undefined);
  }
  function start() {
    if (readPreferences().music) prepareNightMusic();
    const name =
      localStorage.getItem("tablio.nickname")?.trim().slice(0, 12) || "小猫";
    setGame(new Simulation({ board, mode, role, name }));
    window.scrollTo(0, 0);
  }
  if (game)
    return (
      <Table
        key={game.state.matchId}
        game={game}
        restart={start}
        exit={() => setGame(undefined)}
      />
    );

  return (
    <main className={s.setup}>
      <header>
        <Logo />
        <button onClick={() => location.assign("/")}>
          <Icon name="back" />
          大厅
        </button>
      </header>
      <section>
        <div className={s.art}>
          <small>狼人杀 · 开发版</small>
          <h1>单人模拟</h1>
        </div>
        <div className={s.options}>
          <div className={s.line}>
            <h2>游玩模式</h2>
            <ModePicker mode={mode} change={setMode} />
          </div>
          <SimulationVoice />
          <div className={s.line}>
            <h2>同桌人数</h2>
            <span>
              {board.sheriff ? "有警长" : "无警长"} · {board.size} 人局
            </span>
          </div>
          <div className={s.sizes} role="group" aria-label="人数预设">
            {Array.from({ length: 14 }, (_, i) => i + 5).map((n) => (
              <button
                key={n}
                aria-pressed={board.size === n}
                aria-label={n + " 人局"}
                onClick={() => {
                  if (n !== board.size) setup(defaultBoard(n));
                }}
              >
                {n}
              </button>
            ))}
          </div>
          <BoardEditor
            board={board}
            saveHint="仅用于本次模拟"
            version={1}
            host
            disabled={false}
            send={(command, done) => {
              if (command.type !== "configure") return;
              const result = validateBoard(command.board);
              if (!result.ok) return done?.("请检查板子配置");
              setup(result.board);
              done?.();
            }}
          />
          <div className={s.line}>
            <h2>我的身份</h2>
            <span>开局坐在 1 号位</span>
          </div>
          <div className={s.roles} role="group" aria-label="指定身份">
            <button aria-pressed={!role} onClick={() => setRole(undefined)}>
              <Icon name="cards" />
              随机
            </button>
            {roleId.options
              .filter((r) => board.counts[r])
              .map((r) => (
                <button
                  key={r}
                  aria-pressed={role === r}
                  onClick={() => setRole(r)}
                >
                  <RoleBadge role={r} />
                  {roleInfo[r].name}
                </button>
              ))}
          </div>
          <button className={s.start} onClick={start}>
            <Icon name="play" />
            开始模拟
          </button>
          <p>其余 {board.size - 1} 席自动入座、准备和行动，随时可接管。</p>
          <p>
            {mode === "local"
              ? "原速播放主持口令，加速时显示字幕。"
              : "本机运行，无需连接房间或开启麦克风。"}
          </p>
        </div>
      </section>
    </main>
  );
}

const speeds = [1, 2, 5, 10, 30, 60];

type TableProps = { game: Simulation; exit: () => void; restart: () => void };

function Table({ game, exit, restart }: TableProps) {
  const [, refresh] = useReducer((n) => n + 1, 0);
  const mute = useState(false);
  // The result belongs to the match, even when the player changes seats.
  const reviewing = useState(false);
  const [panel, setPanel] = useState<"seats" | "god">();
  const [reading, setReading] = useState(false);
  const { state, paused, auto, speed, seat } = game;
  const done = state.phase === "result";
  useMatchBack(!done, "simulation", exit);
  useEffect(() => {
    if (done) setPanel(undefined);
  }, [done]);
  const [members] = useState<Member[]>(() =>
    state.players.map((p) => ({
      id: p.memberId,
      seat: p.seat,
      name: p.name,
      avatar: p.seat === 1 ? savedAvatar() : null,
      ready: true,
      online: true,
    })),
  );
  const me = members[seat - 1];
  // Freeze while picking a seat. The overview can stay open and follow play.
  const pending = game.awaitingInspection;
  const stopped =
    paused || done || panel === "seats" || ((pending || reading) && speed > 1);
  useEffect(() => {
    if (stopped) return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const before = game.state;
      const remaining = () =>
        Math.ceil(((game.state.deadlineAt ?? 0) - game.now) / 1000);
      const seconds = remaining();
      game.tick(Math.min(250, now - last));
      last = now;
      if (before !== game.state || remaining() !== seconds) refresh();
    }, 120);
    return () => window.clearInterval(timer);
  }, [game, stopped, speed]);

  const send: Send = (command, callback) => {
    switch (command.type) {
      case "match.action": {
        const issue = game.play(command);
        callback?.(issue);
        break;
      }
      case "match.narrated":
        game.narrated(command.matchId, command.phaseId);
        break;
      case "match.rematch":
        restart();
        return;
      default:
        callback?.("模拟局不支持此操作");
    }
    refresh();
  };
  const view: MatchView = {
    ...game.view,
    mode: state.mode,
    narratorId:
      state.mode === "local" && (done || (speed === 1 && !stopped))
        ? me.id
        : undefined,
    hostId: me.id,
    serverNow: game.now,
    // Pausing the simulator freezes time but still allows manual input.
    paused: false,
    remainingMs: null,
  };
  function toolbar(showAction: () => void) {
    const clock = (
      <>
        <button
          disabled={done}
          aria-pressed={paused}
          onClick={() => {
            game.paused = !paused;
            refresh();
          }}
        >
          <Icon name={paused ? "play" : "pause"} />
          {paused ? "继续" : "暂停"}
        </button>
        <button
          disabled={done}
          title="循环切换计时速度"
          aria-label={"计时速度 " + speed + " 倍"}
          onClick={() => {
            game.speed = speeds[(speeds.indexOf(speed) + 1) % speeds.length];
            refresh();
          }}
        >
          {speed}×
        </button>
        {pending ? (
          <button
            className={s.step}
            title="选择其他存活玩家的座位，确认查验"
            onClick={() => {
              setPanel(undefined);
              showAction();
            }}
          >
            <Icon name="eye" />
            去查验
          </button>
        ) : (
          <button
            disabled={done}
            className={s.step}
            title="结算当前阶段或发言位"
            onClick={() => {
              game.step();
              refresh();
            }}
          >
            <Icon name="skip" />
            下一阶段
          </button>
        )}
      </>
    );
    return (
      <>
        <div className={s.toolbar} role="group" aria-label="模拟控制">
          <div>
            <strong>{state.mode === "local" ? "线下" : "线上"}模拟</strong>
            <button onClick={() => setPanel("seats")} title="切换玩家视角">
              <Icon name="people" />
              {seat} 号视角
            </button>
            <button onClick={() => setPanel("god")}>
              <Icon name="eye" />
              上帝视角
            </button>
            <button
              title="返回配置"
              aria-label="返回配置"
              onClick={() => {
                if (
                  done ||
                  window.confirm("结束当前模拟并返回配置？本局记录会清空。")
                )
                  exit();
              }}
            >
              <Icon name="settings" />
            </button>
          </div>
          <div>
            <button
              aria-pressed={auto}
              disabled={done}
              title="让所有玩家自动行动"
              onClick={() => {
                game.auto = !auto;
                refresh();
              }}
            >
              {auto ? "取消托管" : "全员托管"}
            </button>
            {clock}
          </div>
        </div>
        {panel && (
          <Inspector
            game={game}
            speaker={view.phase === "deal" ? undefined : view.speaker}
            god={panel === "god"}
            close={() => setPanel(undefined)}
            clock={clock}
          />
        )}
      </>
    );
  }
  let prompt: string | undefined;
  if (
    !auto &&
    view.phase === "night" &&
    view.inspection !== undefined &&
    view.nightStep?.kind !== "report"
  ) {
    if (pending) prompt = speed > 1 ? "等你查验" : "轮到你查验";
    else if (view.inspection) prompt = "本夜已查验";
  } else if (
    !auto &&
    view.mode === "online" &&
    view.phase === "witch" &&
    view.self.card.role === "seer" &&
    view.alive.includes(seat)
  ) {
    const missed = game.missedInspections.some(
      (m) => m.day === view.day && m.seat === seat,
    );
    prompt = missed ? "超时未查验" : "查验已结算";
  }
  return (
    <MatchScreen
      key={seat}
      room={{ members }}
      me={me}
      view={view}
      send={send}
      disabled={auto && !done}
      error=""
      voice={null}
      preview={{
        toolbar,
        prompt,
        readingInspection: setReading,
        musicPaused: stopped || speed !== 1,
        nightNote: (day) =>
          game.missedInspections
            .filter((m) => m.day === day)
            .map((m) => <div key={m.seat}>{m.seat} 号预言家 · 超时未查验</div>),
        mute,
        reviewing,
        tips: (
          <>
            <p>点「{seat} 号视角」换人，点「上帝视角」查看全部身份和操作。</p>
            <p>其他玩家自动行动。暂停计时后，你仍可手动操作。</p>
          </>
        ),
      }}
    />
  );
}

function Inspector({
  game,
  speaker,
  god,
  close,
  clock,
}: {
  game: Simulation;
  speaker?: number;
  god: boolean;
  close: () => void;
  clock: React.ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const { state } = game;
  const stage = state.night.step
    ? nightInstruction(state.night.step).title
    : titles[state.phase];
  return (
    <dialog
      className={s.inspector}
      ref={dialog}
      onClose={close}
      aria-labelledby="inspector-title"
    >
      <header>
        <h2 id="inspector-title">{god ? "上帝视角" : "切换视角"}</h2>
        <button
          title="关闭"
          aria-label="关闭"
          onClick={() => dialog.current?.close()}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className={s.inspectBody}>
        <p>
          {state.phase === "result"
            ? "点座位查看该玩家的复盘"
            : "点座位接管玩家，原座位交给程序"}
        </p>
        <div className={s.players} data-large={state.players.length > 9}>
          {state.players.map((p) => (
            <button
              key={p.seat}
              aria-pressed={game.seat === p.seat}
              data-dead={!p.alive}
              aria-label={
                "切换至 " +
                p.seat +
                " 号 · " +
                (god ? roleInfo[p.card.role].name : p.name) +
                (p.alive ? "" : " · 出局")
              }
              onClick={() => {
                game.control(p.seat);
                dialog.current?.close();
              }}
            >
              <b>
                {p.seat} 号{!p.alive && " · 出局"}
              </b>
              {god && <RoleBadge role={p.card.role} />}
              <span>{god ? roleInfo[p.card.role].name : p.name}</span>
            </button>
          ))}
        </div>
        {god && (
          <>
            <div className={s.line}>
              <h3>操作记录</h3>
              <span>
                第 {state.day} 轮 · {stage}
                {speaker && " · " + speaker + " 号"}
              </span>
            </div>
            <ol className={s.log} aria-label="操作记录">
              {!game.moves.length && <li>等待玩家行动</li>}
              {game.moves
                .map(({ seat, day, phase, automatic, action }, i) => (
                  <li key={i}>
                    <small>
                      {day} · {titles[phase]}
                    </small>
                    <b>{seat} 号</b>
                    <span>{describe(action)}</span>
                    {!automatic && <em>手动</em>}
                  </li>
                ))
                .reverse()}
            </ol>
          </>
        )}
      </div>
      {god && state.phase !== "result" && <footer>{clock}</footer>}
    </dialog>
  );
}

function describe(a: Action) {
  switch (a.kind) {
    case "confirm":
      return "确认身份";
    case "attack":
      return a.targetSeat ? "袭击 " + target(a.targetSeat) : "空刀";
    case "protect":
      return a.targetSeat ? "守护 " + target(a.targetSeat) : "空守";
    case "inspect":
      return "查验 " + target(a.targetSeat);
    case "wolfChat":
      return "狼聊 · " + a.text;
    case "save":
    case "saveAndPoison":
    case "poison":
    case "skipPotion":
      return potion(a);
    case "finishPotion":
      return "完成用药选择";
    case "endSpeech":
      return "结束发言";
    case "extendSpeech":
      return "延长发言";
    case "requestMic":
      return "申请插麦";
    case "allowMic":
      return "批准 " + target(a.targetSeat) + " 插麦";
    case "nominate":
      return a.running ? "上警" : "不上警";
    case "withdraw":
      return "退水";
    case "direction":
      return a.direction === "left" ? "向左发言" : "向右发言";
    case "vote":
      return a.targetSeat ? "投给 " + target(a.targetSeat) : "弃票";
    case "explode":
      return a.targetSeat ? "自爆带走 " + target(a.targetSeat) : "自爆";
    case "duel":
      return "决斗 " + target(a.targetSeat);
    case "shoot":
      return a.targetSeat ? "开枪带走 " + target(a.targetSeat) : "放弃开枪";
    case "badge":
      return a.targetSeat ? "传徽给 " + target(a.targetSeat) : "撕毁警徽";
  }
}
