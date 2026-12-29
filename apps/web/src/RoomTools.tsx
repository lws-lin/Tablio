import { useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import type { Room, Command } from "@tablio/contracts";
import { Icon } from "./Pieces";
import { Avatar } from "./Avatar";
import { DevicePicker, ModePicker } from "./Hosting";
import type { Send } from "./Recovery";
import s from "./app.module.css";

function inviteAddress(id: string) {
  const url = new URL("/r/" + id, location.origin);
  const configured = import.meta.env.VITE_PUBLIC_ORIGIN;
  if (configured) {
    try {
      const base = new URL(configured);
      if (["https:", "http:"].includes(base.protocol))
        return new URL(url.pathname, base.origin);
    } catch {
      return null;
    }
    return null;
  }
  if (["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(url.hostname)) {
    if (!import.meta.env.TABLIO_LAN_IP) return null;
    url.hostname = import.meta.env.TABLIO_LAN_IP;
  }
  return url;
}

export function RoomTools({
  room,
  host,
  disabled,
  send,
  children,
}: {
  room: Room;
  host: boolean;
  disabled: boolean;
  send: Send;
  children?: React.ReactNode;
}) {
  const invite = useRef<HTMLDialogElement>(null);
  const settings = useRef<HTMLDialogElement>(null);
  const link = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState("");
  const [confirm, setConfirm] = useState<{
    label: string;
    command: Command;
  } | null>(null);
  const url = inviteAddress(room.inviteId);
  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url.href);
      setFeedback("链接已复制");
    } catch {
      link.current?.select();
      setFeedback("请长按或按快捷键复制上方链接");
    }
  }
  const inLobby = room.phase === "lobby";
  return (
    <>
      <div className={s.tools}>
        {children}
        {inLobby &&
          (room.locked ? (
            <small>房间已锁定</small>
          ) : (
            <button
              onClick={() => {
                setFeedback("");
                invite.current?.showModal();
              }}
            >
              <Icon name="people" />
              邀请好友
            </button>
          ))}
        {host && (
          <button
            onClick={() => {
              setConfirm(null);
              settings.current?.showModal();
            }}
          >
            <Icon name="settings" />
            房间设置
          </button>
        )}
      </div>
      {inLobby && !room.locked && (
        <dialog className={s.panel} ref={invite} aria-label="邀请好友">
          <h3>邀请好友</h3>
          <p>房间码　{room.code}</p>
          {url ? (
            <>
              <QRCodeSVG
                value={url.href}
                size={204}
                marginSize={4}
                title="房间邀请二维码"
              />
              <p>扫码或打开链接直接入座</p>
              <input
                aria-label="邀请链接"
                ref={link}
                readOnly
                value={url.href}
                onFocus={(e) => e.target.select()}
              />
              <div role="status">{feedback}</div>
              <button onClick={copy}>复制链接</button>
            </>
          ) : (
            <p>
              当前没有可分享的地址。请用 pnpm dev:lan 启动，再通过终端的 Network
              地址打开大厅。同一 Wi-Fi 下的好友即可扫码加入。
            </p>
          )}
          <button onClick={() => invite.current?.close()}>关闭</button>
        </dialog>
      )}
      {host && (
        <dialog className={s.panel} ref={settings} aria-label="房间设置">
          <h3>房间设置</h3>
          {confirm ? (
            <>
              <p>确认{confirm.label}？</p>
              <button onClick={() => setConfirm(null)}>取消</button>
              <button
                disabled={disabled}
                onClick={() => {
                  settings.current?.close();
                  send(confirm.command);
                }}
              >
                确认
              </button>
            </>
          ) : (
            <>
              {inLobby && (
                <>
                  {room.board && (
                    <>
                      <ModePicker
                        mode={room.mode ?? "online"}
                        disabled={disabled}
                        change={(mode) => send({ type: "settings", mode })}
                      />
                      <p>切换模式后全员需重新准备</p>
                      <DevicePicker {...{ room, send, disabled }} />
                    </>
                  )}
                  <label>
                    锁定加入
                    <input
                      type="checkbox"
                      checked={room.locked}
                      disabled={disabled}
                      onChange={(e) =>
                        send({ type: "settings", locked: e.target.checked })
                      }
                    />
                  </label>
                  <label>
                    允许换座
                    <input
                      type="checkbox"
                      checked={room.allowSeats}
                      disabled={disabled}
                      onChange={(e) =>
                        send({ type: "settings", allowSeats: e.target.checked })
                      }
                    />
                  </label>
                  {room.members
                    .filter((m) => m.id !== room.hostId)
                    .sort((a, b) => a.seat - b.seat)
                    .map((m) => (
                      <div className={s.player} key={m.id}>
                        <Avatar image={m.avatar} size={28} />
                        <span>
                          {m.seat} · {m.name}
                          {!m.online && "（离线）"}
                        </span>
                        <button
                          disabled={disabled || !m.online}
                          onClick={() =>
                            setConfirm({
                              label: "将房主转让给 " + m.name,
                              command: { type: "transfer", id: m.id },
                            })
                          }
                        >
                          转让
                        </button>
                        <button
                          disabled={disabled}
                          onClick={() =>
                            setConfirm({
                              label: "移除 " + m.name,
                              command: { type: "kick", id: m.id },
                            })
                          }
                        >
                          移除
                        </button>
                      </div>
                    ))}
                </>
              )}
              <button
                className={s.danger}
                disabled={disabled}
                onClick={() =>
                  setConfirm({
                    label: "解散房间并让所有人返回大厅",
                    command: { type: "close" },
                  })
                }
              >
                解散房间
              </button>
              <button onClick={() => settings.current?.close()}>完成</button>
            </>
          )}
        </dialog>
      )}
    </>
  );
}
