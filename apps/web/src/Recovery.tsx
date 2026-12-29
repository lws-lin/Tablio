import { useEffect, useRef, useState } from "react";
import {
  recoveryCode,
  type Command,
  type Member,
  type PersonalCode,
} from "@tablio/contracts";
import { Icon } from "./Pieces";
import s from "./app.module.css";
import lobby from "./lobby.module.css";

export type Send = (data: Command, done?: (error?: string) => void) => void;
type Props = { send: Send; disabled: boolean };

export function RecoverSeat({
  initialCode,
  disabled,
  send,
}: Props & { initialCode: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [room, setRoom] = useState("");
  const [secret, setSecret] = useState("");
  const [issue, setIssue] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  return (
    <>
      <button
        className={lobby.recover}
        title="找回座位"
        aria-label="找回座位"
        disabled={disabled}
        onClick={() => {
          setRoom(initialCode);
          setIssue("");
          setOpen(true);
        }}
      >
        <Icon name="key" />
        <span>找回座位</span>
      </button>
      {open && (
        <dialog
          ref={dialog}
          aria-labelledby="recover-title"
          onClose={() => {
            setSecret("");
            setOpen(false);
          }}
        >
          <form
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              if (disabled || room.length !== 6) return;
              const parsed = recoveryCode.safeParse(secret);
              if (!parsed.success)
                return setIssue("请输入 12 位恢复码，可省略短横线");
              send(
                { type: "recover", code: room, recoveryCode: parsed.data },
                (message) => {
                  if (message) setIssue(message);
                  else dialog.current?.close();
                },
              );
            }}
          >
            <h3 id="recover-title">找回座位</h3>
            <label>
              房间码
              <input
                inputMode="numeric"
                placeholder="6 位房间码"
                aria-label="找回座位的房间码"
                value={room}
                onChange={(e) => {
                  setRoom(e.target.value.replace(/\D/g, "").slice(0, 6));
                  setIssue("");
                }}
              />
            </label>
            <label>
              个人恢复码
              <input
                type="password"
                autoComplete="off"
                maxLength={32}
                placeholder="12 位字母和数字"
                value={secret}
                onChange={(e) => {
                  setSecret(e.target.value);
                  setIssue("");
                }}
              />
            </label>
            <p>
              开局后，在原设备的「我的恢复码」里查看。找回后，原设备会退出，恢复码会更新。
            </p>
            {issue && <p role="alert">{issue}</p>}
            <div className={lobby.actions}>
              <button
                type="button"
                className={lobby.rules}
                onClick={() => dialog.current?.close()}
              >
                取消
              </button>
              <button
                disabled={disabled || room.length !== 6 || !secret.trim()}
              >
                <Icon name="key" />
                确认找回
              </button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}

export function MyCode({
  matchId,
  roomCode,
  me,
  personal,
  disabled,
  send,
}: Props & {
  matchId: string;
  roomCode: string;
  me: Member;
  personal: PersonalCode | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [feedback, setFeedback] = useState("");
  const formatted = personal?.code.match(/.{4}/g)?.join("-") ?? "";
  useEffect(() => {
    const conceal = () => setShown(false);
    window.addEventListener("blur", conceal);
    document.addEventListener("visibilitychange", conceal);
    return () => {
      window.removeEventListener("blur", conceal);
      document.removeEventListener("visibilitychange", conceal);
    };
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(formatted);
      setFeedback("恢复码已复制，请妥善保管");
    } catch {
      field.current?.select();
      setFeedback("请长按或按快捷键复制上方恢复码");
    }
  }
  return (
    <>
      <button
        disabled={disabled}
        onClick={() => {
          setFeedback("");
          setShown(false);
          setConfirming(false);
          dialog.current?.showModal();
        }}
      >
        <Icon name="key" />
        我的恢复码
      </button>
      <dialog
        ref={dialog}
        className={s.panel}
        aria-labelledby="personal-title"
        onClose={() => setShown(false)}
      >
        <h3 id="personal-title">我的恢复码</h3>
        <b>
          房间 {roomCode} · {me.seat} 号座位
        </b>
        {confirming ? (
          <>
            <p>重新生成后，旧恢复码立即失效。</p>
            <button
              disabled={disabled}
              onClick={() => {
                send({ type: "regenerate", matchId }, (message) => {
                  setConfirming(false);
                  setFeedback(message || "恢复码已更新");
                });
              }}
            >
              确认生成
            </button>
            <button disabled={disabled} onClick={() => setConfirming(false)}>
              取消
            </button>
          </>
        ) : (
          <>
            <p>
              在新设备的大厅点「找回座位」，输入房间码和恢复码。持码人可接管你的座位，请勿分享。
            </p>
            {formatted ? (
              <>
                <input
                  ref={field}
                  className={s.secret}
                  aria-label="个人恢复码"
                  readOnly
                  disabled={!shown}
                  value={shown ? formatted : "•••• •••• ••••"}
                  onFocus={(e) => e.target.select()}
                />
                <button
                  onClick={() => {
                    setShown(!shown);
                    setFeedback("");
                  }}
                >
                  {shown ? "隐藏" : "查看"}
                </button>
                {shown && <button onClick={copy}>复制</button>}
              </>
            ) : (
              <p>此设备未保存恢复码，可重新生成。</p>
            )}
            <button
              disabled={disabled}
              className={s.reissue}
              onClick={() => {
                setShown(false);
                setFeedback("");
                setConfirming(true);
              }}
            >
              重新生成
            </button>
            {feedback && <div role="status">{feedback}</div>}
            <div>
              <button onClick={() => dialog.current?.close()}>关闭</button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
