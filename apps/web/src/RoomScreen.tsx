import { Icon, Logo } from "./Pieces";
import { Avatar } from "./Avatar";
import {
  canStart,
  type Game,
  type Member,
  type Room,
  type PersonalCode,
} from "@tablio/contracts";
import { RoomTools } from "./RoomTools";
import { RoomVoice } from "./Hosting";
import { BoardEditor } from "./BoardEditor";
import { MyCode, type Send } from "./Recovery";
import s from "./app.module.css";

function seatColumns(count: number) {
  if (count <= 6) return 3;
  if (count <= 8) return 4;
  if (count <= 10 || (count >= 13 && count <= 15)) return 5;
  return 6;
}

function Seats({
  room,
  me,
  disabled,
  send,
}: {
  room: Room;
  me: Member;
  disabled: boolean;
  send: Send;
}) {
  return (
    <div
      className={s.grid}
      data-columns={seatColumns(room.capacity)}
      role="group"
      aria-label="房间座位"
    >
      {Array.from({ length: room.capacity }, (_, i) => {
        const seat = i + 1;
        const player = room.members.find((m) => m.seat === seat);
        const host = player?.id === room.hostId;
        const mine = player?.id === me.id;
        const status = !player?.online
          ? "离线"
          : player.ready
            ? "已准备"
            : "未准备";
        const label = player
          ? [player.name, mine && "我", host && "房主", status]
              .filter(Boolean)
              .join(" · ")
          : room.allowSeats
            ? "换座"
            : "空位";
        return (
          <button
            key={seat}
            data-mine={mine}
            data-occupied={!!player}
            disabled={disabled || !!player || !room.allowSeats}
            aria-label={seat + " 号 " + label}
            title={seat + " 号 · " + label}
            onClick={() => send({ type: "seat", seat })}
          >
            <span className={s.disc}>
              {player ? (
                <Avatar image={player.avatar} size={44} />
              ) : room.allowSeats ? (
                <Icon name="plus" />
              ) : null}
              <span className={s.number}>{seat}</span>
              {host && (
                <span className={s.crown} title="房主">
                  <Icon name="crown" />
                </span>
              )}
              {player && (
                <span
                  className={s.indicator}
                  data-ready={player.online && player.ready}
                  title={status}
                >
                  {!player.online ? (
                    "离线"
                  ) : player.ready ? (
                    <Icon name="check" />
                  ) : null}
                </span>
              )}
            </span>
            {player && (
              <b>
                {/^玩家\d{4}$/.test(player.name) ? (
                  <>
                    <span className={s.playerPrefix}>玩家</span>
                    {player.name.slice(2)}
                  </>
                ) : (
                  player.name
                )}
              </b>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function RoomScreen({
  online,
  disabled,
  game,
  room,
  me,
  personal,
  send,
  onBack,
  error,
}: {
  online: boolean;
  disabled: boolean;
  game: Game;
  room: Room;
  me: Member;
  send: Send;
  personal: PersonalCode | null;
  onBack: () => void;
  error: string;
}) {
  const id = me.id,
    host = room.hostId === id;
  return (
    <main className={s.page}>
      <header>
        <Logo />
        <small style={{ color: online ? "#afffda" : "#ffd59d" }}>
          {online ? "●  已连接" : "○  连接中…"}
        </small>
      </header>
      <section>
        <aside>
          <h1>{game.title}</h1>
          <span>
            {room.capacity} 人局 · {game.genre}
          </span>
          {room.mode && (
            <div className={s.mode}>
              <Icon name={room.mode === "local" ? "people" : "globe"} />
              {room.mode === "local" ? "线下同桌" : "线上异地"}
            </div>
          )}
        </aside>
        <article>
          <b>房间码 · 分享给好友</b>
          <h2>{room.code}</h2>
          <RoomTools room={room} host={host} disabled={disabled} send={send}>
            {room.matchId && online && (
              <MyCode
                key={room.matchId}
                matchId={room.matchId}
                roomCode={room.code}
                me={me}
                personal={personal}
                send={send}
                disabled={disabled}
              />
            )}
          </RoomTools>
          {room.mode === "local" && <RoomVoice {...{ room, me }} />}
          {room.board && (
            <BoardEditor
              key={room.configVersion}
              board={room.board}
              version={room.configVersion!}
              host={host}
              send={send}
              disabled={disabled}
            />
          )}
          {room.phase === "waiting" ? (
            <div className={s.waiting}>
              <Icon name="play" />
              <h3>等待游戏接入</h3>
              <b>
                {me.seat} 号 · {me.name}
              </b>
              <p>本局已开始，{game.title}玩法尚未开放。</p>
              {host ? (
                <button
                  disabled={disabled}
                  onClick={() => send({ type: "reset" })}
                >
                  返回准备房
                </button>
              ) : (
                <p>等待房主返回准备房</p>
              )}
            </div>
          ) : (
            <>
              <p>
                {room.allowSeats ? "点击空位换座" : "已禁止换座"}　·　已准备{" "}
                {room.members.filter((m) => m.ready).length}/{room.capacity}
              </p>
              <Seats {...{ room, me, disabled, send }} />
              {canStart(room) &&
                (host ? (
                  <button
                    disabled={disabled}
                    onClick={() =>
                      send({ type: "start", version: room.configVersion })
                    }
                  >
                    <Icon name="play" />
                    开始游戏
                  </button>
                ) : (
                  <p>全员就绪，等待房主开始</p>
                ))}
            </>
          )}
          <div className={s.controls}>
            {room.phase === "lobby" && (
              <button
                className={s.ready}
                disabled={disabled}
                onClick={() =>
                  send({
                    type: "ready",
                    ready: !me.ready,
                    version: room.configVersion,
                  })
                }
              >
                <Icon name="check" />
                {me.ready ? "取消准备" : "准备好了"}
              </button>
            )}
            <button
              className={s.leave}
              title="退出房间"
              aria-label="退出房间"
              disabled={disabled}
              onClick={() => send({ type: "leave" })}
            >
              <Icon name="exit" />
              退出
            </button>
            <button
              className={s.back}
              title="返回大厅并保留座位"
              aria-label="返回大厅并保留座位"
              onClick={() => {
                onBack();
              }}
            >
              <Icon name="back" />
              大厅
            </button>
          </div>
          {error && (
            <p role="alert" style={{ color: "#bd3838" }}>
              {error}
            </p>
          )}
          <footer>
            {room.board
              ? "全员准备后房主开局 · 修改板子需重新准备"
              : "返回大厅可保留座位 · 试玩暂未开放发牌"}
          </footer>
        </article>
      </section>
    </main>
  );
}
