import { useRef, useState, type ReactNode, type RefObject } from "react";
import type { Command, Member, Room } from "@tablio/contracts";
import { Icon } from "./Pieces";
import { Avatar } from "./Avatar";
import { ModePicker } from "./Hosting";
import { SeatGrid, SeatTile } from "./SeatGrid";
import type { Send } from "./Recovery";
import board from "./board.module.css";
import s from "./roomMenu.module.css";

type Picker = "播报设备" | "成员管理";
type Confirm = { type: "transfer" | "kick"; id: string } | { type: "close" };
type Props = {
  dialog: RefObject<HTMLDialogElement | null>;
  room: Room;
  host: boolean;
  disabled: boolean;
  send: Send;
  privatePhase?: boolean;
  children?: ReactNode;
  footer?: ReactNode;
};

const label = (m: Member) => m.seat + " 号 · " + m.name;

export function RoomMenu({
  dialog,
  room,
  host,
  disabled,
  send,
  privatePhase,
  children,
  footer,
}: Props) {
  const lobby = room.phase === "lobby";
  const match = room.phase === "playing" || room.phase === "result";
  const canChoose =
    host && room.mode === "local" && (lobby || room.phase === "playing");
  const current = room.members.find((m) => m.id === room.narratorId);
  const [picker, setPicker] = useState<Picker>();
  const [id, select] = useState<string>();
  const [confirm, ask] = useState<Confirm>();
  const [error, report] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const device = picker === "播报设备";
  const roster = room.members
    .filter((m) => !privatePhase || m.id === room.hostId)
    .sort((a, b) => a.seat - b.seat);
  // Keep the choice bound to a member even if someone changes seats mid-selection.
  const member = roster.find((m) => m.id === id);
  const single =
    room.members.length === 1 || (privatePhase && room.hostId === current?.id);
  const title = match ? "对局菜单" : "房间设置";

  function change(next?: Picker) {
    report("");
    ask(undefined);
    setPicker(next);
    select(next === "播报设备" ? room.narratorId : undefined);
    heading.current?.focus();
  }
  function back() {
    if (confirm) {
      ask(undefined);
      report("");
    } else if (picker) change();
    else dialog.current?.close();
  }
  function submit(command: Command) {
    report("");
    send(command, (message) => {
      if (message) report(message);
      else if (command.type === "narrator") change();
      else dialog.current?.close();
    });
  }
  const canTransfer = !!member?.online && member.id !== room.hostId;
  const canRemove = member && member.id !== room.hostId;
  const canSwitch = canChoose && member?.online && id !== room.narratorId;
  const invalid =
    confirm?.type === "transfer"
      ? !canTransfer
      : confirm?.type === "kick" && !canRemove;
  return (
    <dialog
      ref={dialog}
      className={board.sheet + " " + s.menu}
      aria-label={title}
      onClose={() => change()}
      onCancel={(e) => {
        if (picker || confirm) {
          e.preventDefault();
          back();
        }
      }}
    >
      <header>
        <h3 ref={heading} tabIndex={-1}>
          {confirm ? "确认操作" : (picker ?? title)}
        </h3>
        {!confirm && (
          <span>
            {picker
              ? roster.length + " 人"
              : match
                ? room.code
                : room.members.length + " / " + room.capacity + " 人"}
          </span>
        )}
        <button
          aria-label={"关闭" + title}
          onClick={() => dialog.current?.close()}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className={s.body} key={confirm?.type ?? picker ?? "menu"}>
        {confirm ? (
          <p className={s.message}>
            {confirm.type === "close"
              ? "解散房间并让所有人返回大厅？"
              : !member
                ? "该玩家已离开房间"
                : confirm.type === "kick"
                  ? "确认移除 " + label(member) + "？"
                  : canTransfer
                    ? "确认将房主转让给 " + label(member) + "？"
                    : "该玩家已离线"}
          </p>
        ) : picker ? (
          <>
            <p className={s.hint}>
              {device
                ? privatePhase
                  ? "看牌和夜间仅可切回房主设备"
                  : "选一台手机播报，全员都能看字幕"
                : "选择一位玩家，转让房主或移出房间"}
            </p>
            <SeatGrid
              count={roster.length}
              className={s.choices}
              label={picker + "列表"}
            >
              {roster.map((m) => {
                const chosen = m.id === id;
                const active = device && m.id === room.narratorId;
                const blocked = device ? !m.online : m.id === room.hostId;
                return (
                  <SeatTile
                    key={m.id}
                    seat={m.seat}
                    name={m.name}
                    image={m.avatar}
                    highlight={chosen}
                    crown={!device && blocked}
                    title={label(m)}
                    aria-label={label(m) + (!m.online ? " · 离线" : "")}
                    aria-pressed={chosen}
                    disabled={disabled || blocked}
                    onClick={() => {
                      select(m.id);
                      report("");
                    }}
                    badge={
                      !m.online ? (
                        <span className={s.offline}>离线</span>
                      ) : active ? (
                        <span title="当前播报设备" className={s.speaker}>
                          <Icon name="voice" />
                        </span>
                      ) : null
                    }
                  />
                );
              })}
            </SeatGrid>
          </>
        ) : (
          <>
            {lobby && room.board && (
              <>
                <ModePicker
                  mode={room.mode ?? "online"}
                  disabled={disabled}
                  change={(mode) => send({ type: "settings", mode })}
                />
                <p className={s.hint}>切换模式后全员需重新准备</p>
              </>
            )}
            {canChoose && current && (
              <button
                className={s.entry}
                disabled={disabled || single}
                data-fixed={single}
                onClick={() => change("播报设备")}
              >
                <Icon name="voice" />
                播报设备
                <Avatar image={current.avatar} size={25} />
                <b>{label(current)}</b>
                {!single && <Icon name="next" />}
              </button>
            )}
            {lobby && (
              <>
                {room.members.length > 1 && (
                  <button
                    className={s.entry}
                    onClick={() => change("成员管理")}
                  >
                    <Icon name="people" />
                    成员管理
                    <b>{room.members.length} 人</b>
                    <Icon name="next" />
                  </button>
                )}
                <label className={board.option}>
                  锁定加入
                  <input
                    type="checkbox"
                    role="switch"
                    checked={room.locked}
                    disabled={disabled}
                    onChange={(e) =>
                      send({ type: "settings", locked: e.target.checked })
                    }
                  />
                </label>
                <label className={board.option}>
                  允许换座
                  <input
                    type="checkbox"
                    role="switch"
                    checked={room.allowSeats}
                    disabled={disabled}
                    onChange={(e) =>
                      send({ type: "settings", allowSeats: e.target.checked })
                    }
                  />
                </label>
              </>
            )}
            {match && <div className={s.match}>{children}</div>}
          </>
        )}
      </div>
      <div className={s.bottom}>
        {error && <p role="alert">{error}</p>}
        {confirm ? (
          <>
            <button onClick={back}>取消</button>
            <button
              className={s.danger}
              disabled={disabled || invalid}
              onClick={() => submit(confirm)}
            >
              确认
            </button>
          </>
        ) : picker ? (
          <>
            <strong aria-live="polite">
              {member
                ? label(member) +
                  (!member.online
                    ? " · 离线"
                    : device && member.id === current?.id
                      ? " · 当前播报"
                      : "")
                : id && !privatePhase
                  ? "该玩家已离开房间"
                  : "请选择玩家"}
            </strong>
            <button className={s.back} onClick={back}>
              <Icon name="back" />
              返回
            </button>
            {device ? (
              <button
                disabled={disabled || !canSwitch}
                onClick={() =>
                  member &&
                  submit({
                    type: "narrator",
                    id: member.id,
                    matchId: room.matchId,
                  })
                }
              >
                <Icon name="voice" />
                确认切换
              </button>
            ) : (
              <>
                <button
                  className={s.danger}
                  disabled={disabled || !canRemove}
                  onClick={() => member && ask({ type: "kick", id: member.id })}
                >
                  移除
                </button>
                <button
                  disabled={disabled || !canTransfer}
                  onClick={() =>
                    member && ask({ type: "transfer", id: member.id })
                  }
                >
                  <Icon name="crown" />
                  转让
                </button>
              </>
            )}
          </>
        ) : (
          <>
            {match ? (
              footer
            ) : (
              <button
                className={s.dissolve}
                disabled={disabled}
                onClick={() => ask({ type: "close" })}
              >
                解散房间
              </button>
            )}
            <button onClick={back}>{match ? "关闭" : "完成"}</button>
          </>
        )}
      </div>
    </dialog>
  );
}
