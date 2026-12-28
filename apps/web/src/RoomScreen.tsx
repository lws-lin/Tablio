import { Icon, Logo } from "./Pieces";
import {
  canStart,
  type Game,
  type Member,
  type Room,
  type Command,
} from "@tablio/contracts";
import { RoomTools } from "./RoomTools";
import s from "./app.module.css";
export function RoomScreen({
  online,
  disabled,
  game,
  room,
  me,
  send,
  onBack,
  error,
}: {
  online: boolean;
  disabled: boolean;
  game: Game;
  room: Room;
  me: Member;
  send: (c: Command) => void;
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
        </aside>
        <article>
          <b>房间码 · 分享给好友</b>
          <h2>{room.code}</h2>
          <RoomTools room={room} host={host} disabled={disabled} send={send} />
          {room.phase === "waiting" ? (
            <div className={s.waiting}>
              <Icon name="play" />
              <h3>等待游戏接入</h3>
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
              <div className={s.grid}>
                {Array.from({ length: room.capacity }, (_, i) => {
                  const m = room.members.find((m) => m.seat === i + 1);
                  return (
                    <button
                      key={i}
                      disabled={disabled || !!m || !room.allowSeats}
                      className={m?.id === id ? s.mine : ""}
                      onClick={() => send({ type: "seat", seat: i + 1 })}
                    >
                      <span>{i + 1}</span>
                      {m ? (
                        <b title={m.name}>
                          {m.id === room.hostId && <em>房主</em>}
                          {m.name}
                        </b>
                      ) : (
                        <Icon name="plus" />
                      )}
                      <small>
                        {m
                          ? m.online
                            ? m.ready
                              ? "已准备"
                              : "未准备"
                            : "离线"
                          : room.allowSeats
                            ? "换座"
                            : "空位"}
                      </small>
                    </button>
                  );
                })}
              </div>
              {canStart(room) &&
                (host ? (
                  <button
                    disabled={disabled}
                    onClick={() => send({ type: "start" })}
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
                onClick={() => send({ type: "ready", ready: !me.ready })}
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
          <footer>返回大厅可保留座位 · 试玩暂未开放发牌</footer>
        </article>
      </section>
    </main>
  );
}
