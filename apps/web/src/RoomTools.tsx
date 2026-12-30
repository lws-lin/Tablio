import { useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import type { Room } from "@tablio/contracts";
import { Icon } from "./Pieces";
import { RoomMenu } from "./RoomMenu";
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
      <div className={s.roomStrip}>
        <div className={s.roomCode}>
          <b>房间码</b>
          <h2>{room.code}</h2>
        </div>
        <div className={s.tools}>
          {children}
          {inLobby &&
            (room.locked ? (
              <small>房间已锁定</small>
            ) : (
              <button
                aria-label="邀请好友"
                title="邀请好友"
                onClick={() => {
                  setFeedback("");
                  invite.current?.showModal();
                }}
              >
                <Icon name="people" />
                <span>
                  邀请<span className={s.moreText}>好友</span>
                </span>
              </button>
            ))}
          {host && (
            <button
              className={s.settings}
              title="房间设置"
              aria-label="房间设置"
              onClick={() => settings.current?.showModal()}
            >
              <Icon name="settings" />
              <span>房间设置</span>
            </button>
          )}
        </div>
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
        <RoomMenu dialog={settings} {...{ room, host, disabled, send }} />
      )}
    </>
  );
}
