import { Icon, Logo } from "./Pieces";
import { SeatGrid, SeatTile } from "./SeatGrid";
import {
  canStart,
  type Game,
  type Member,
  type Room,
  type PersonalCode,
} from "@tablio/contracts";
import { RoomTools } from "./RoomTools";
import { RoomVoice } from "./Hosting";
import type { RoomVoiceUI } from "./OnlineVoice";
import { BoardEditor } from "./BoardEditor";
import { MyCode, type Send } from "./Recovery";
import s from "./app.module.css";

function Seats({
  room,
  me,
  speakers,
  disabled,
  send,
}: {
  room: Room;
  me: Member;
  speakers: number[];
  disabled: boolean;
  send: Send;
}) {
  return (
    <SeatGrid count={room.capacity} label="房间座位">
      {Array.from({ length: room.capacity }, (_, i) => {
        const seat = i + 1;
        const player = room.members.find((m) => m.seat === seat);
        const host = player?.id === room.hostId;
        const mine = player?.id === me.id;
        const talking = player?.online && speakers.includes(seat);
        const status = !player?.online
          ? "离线"
          : player.ready
            ? "已准备"
            : "未准备";
        const label = player
          ? [
              player.name,
              mine && "我",
              host && "房主",
              status,
              talking && "正在说话",
            ]
              .filter(Boolean)
              .join(" · ")
          : room.allowSeats
            ? "换座"
            : "空位";
        return (
          <SeatTile
            key={seat}
            seat={seat}
            name={player?.name}
            vacant={room.allowSeats}
            image={player?.avatar}
            crown={host}
            talking={talking}
            highlight={mine}
            disabled={disabled || !!player || !room.allowSeats}
            aria-label={seat + " 号 " + label}
            title={seat + " 号 · " + label}
            onClick={() => send({ type: "seat", seat })}
            badge={
              player && (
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
              )
            }
          />
        );
      })}
    </SeatGrid>
  );
}

export function RoomScreen({
  voice,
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
  voice: RoomVoiceUI;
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
  const allReady = canStart(room);
  return (
    <main className={s.page} data-large={room.capacity >= 10}>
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
          {voice?.bar}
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
                {allReady
                  ? host
                    ? "全员就绪"
                    : "等待房主开始"
                  : room.allowSeats
                    ? "点击空位换座"
                    : "已禁止换座"}
                　·　已准备 {room.members.filter((m) => m.ready).length}/
                {room.capacity}
              </p>
              <Seats
                {...{ room, me, disabled, send }}
                speakers={voice?.speakers ?? []}
              />
            </>
          )}
          <div className={s.controls} data-launch={host && allReady}>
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
            {host && allReady && (
              <button
                className={s.launch}
                disabled={disabled}
                onClick={() =>
                  send({ type: "start", version: room.configVersion })
                }
              >
                <Icon name="play" />
                开始游戏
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
              <span>退出</span>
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
              <span>大厅</span>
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
