import { Icon, Logo } from "./Pieces";
import { useRef, useState } from "react";
import type { Command, Room, Game } from "@tablio/contracts";
import styles from "./lobby.module.css";

type Props = {
  games: Game[];
  joinError: string;
  clearJoinError: () => void;
  memberName?: string;
  onRename: (name: string) => Promise<string | undefined>;
  online: boolean;
  disabled: boolean;
  error: string;
  room: Room | null;
  onReturn: () => void;
  send: (command: Extract<Command, { type: "create" | "join" }>) => void;
};

export function initialName() {
  return (
    localStorage.getItem("tablio.nickname") ||
    "玩家" + Math.floor(1000 + Math.random() * 9000)
  );
}

export function Lobby({
  games,
  joinError,
  clearJoinError,
  memberName,
  onRename,
  online,
  disabled,
  error,
  room,
  onReturn,
  send,
}: Props) {
  const [selected, setSelected] = useState<Game>();
  const rules = useRef<HTMLDialogElement>(null);
  const [savedName, setName] = useState(initialName);
  const name = memberName ?? savedName;
  const editor = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [issue, setIssue] = useState("");
  async function saveName() {
    const value = draft.trim();
    if (!value || saving) return;
    setSaving(true);
    const message = await onRename(value);
    setSaving(false);
    if (message) {
      setIssue(message);
      return;
    }
    setName(value);
    localStorage.setItem("tablio.nickname", value);
    editor.current?.close();
  }
  const [code, setCode] = useState("");
  const canEnter = !disabled && !!name.trim() && !room;
  function enter(type: "create" | "join", gameId?: string) {
    if (!canEnter || (type === "join" && code.length !== 6)) return;
    const nickname = name.trim();
    localStorage.setItem("tablio.nickname", nickname);
    send(
      type === "create"
        ? { type, gameId, name: nickname }
        : { type, code, name: nickname },
    );
  }
  return (
    <main className={styles.lobby}>
      <header>
        <Logo />
        <button
          className={styles.nickname}
          aria-label={"修改昵称，当前昵称 " + name}
          title={name + " · 修改昵称"}
          onClick={() => {
            setDraft(name);
            setIssue("");
            editor.current?.showModal();
            editor.current?.querySelector("input")?.select();
          }}
        >
          <span aria-hidden="true">{Array.from(name)[0]}</span>
          <b>{name}</b>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M4 16 17 3l4 4-13 13-5 1zM14 6l4 4" />
          </svg>
        </button>
      </header>
      <dialog
        ref={editor}
        aria-labelledby="edit-title"
        onCancel={(e) => {
          if (saving) e.preventDefault();
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveName();
          }}
        >
          <h3 id="edit-title">修改昵称</h3>
          <label>
            我的昵称
            <input
              maxLength={12}
              value={draft}
              disabled={saving}
              onChange={(e) => {
                setDraft(e.target.value);
                setIssue("");
              }}
            />
          </label>
          <p>
            {room
              ? "保存后，房间里的好友也会看到新昵称。"
              : "最多 12 个字符，保存在此浏览器。"}
          </p>
          {issue && <p role="alert">{issue}</p>}
          <div className={styles.actions}>
            <button
              type="button"
              disabled={saving}
              className={styles.rules}
              onClick={() => editor.current?.close()}
            >
              取消
            </button>
            <button disabled={saving || !draft.trim() || (!!room && disabled)}>
              保存
            </button>
          </div>
        </form>
      </dialog>
      <div className={styles.hero}>
        <h1>游戏大厅</h1>
        {room ? (
          <button onClick={onReturn}>
            返回{games.find((g) => g.id === room.gameId)?.title}房间 ·{" "}
            {room.members.length}/{room.capacity}
          </button>
        ) : (
          <div className={styles.join}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                enter("join");
              }}
            >
              <input
                value={code}
                readOnly={disabled && online}
                aria-invalid={!!joinError}
                aria-describedby={joinError ? "join-error" : undefined}
                onChange={(e) => {
                  clearJoinError();
                  setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                }}
                inputMode="numeric"
                aria-label="房间码"
                placeholder="6 位房间码"
              />
              <button
                disabled={!canEnter || code.length !== 6}
                aria-label="加入房间"
                title="加入房间"
              >
                <Icon name="enter" />
                加入
              </button>
            </form>
            {joinError && (
              <p id="join-error" role="alert">
                {joinError}
              </p>
            )}
          </div>
        )}
      </div>
      {!online && <p role="status">正在连接服务器…</p>}
      {error && <p role="alert">{error}</p>}

      <div
        className={styles.games}
        role="region"
        aria-label="游戏列表"
        tabIndex={0}
      >
        {games.map((game) => (
          <article key={game.id} data-game={game.id}>
            <div className={styles.cover}>
              <span className={styles.badge}>
                <Icon name="people" />
                {game.capacity} 人
              </span>
              <h3>{game.title}</h3>
              <span className={styles.genre}>{game.genre}</span>
            </div>
            <div className={styles.info}>
              <small>试玩 · 选座与准备</small>
              <button
                className={styles.book}
                aria-label="查看规则"
                title="查看规则"
                onClick={() => {
                  setSelected(game);
                  rules.current?.showModal();
                }}
              >
                <Icon name="book" />
              </button>
              <button
                className={styles.play}
                aria-label={room ? "返回房间" : "创建房间"}
                disabled={room ? game.id !== room.gameId : !canEnter}
                onClick={() => (room ? onReturn() : enter("create", game.id))}
              >
                <Icon name="play" />
                {room
                  ? game.id === room.gameId
                    ? "返回"
                    : "已在房间"
                  : "建房"}
              </button>
            </div>
          </article>
        ))}
        <dialog ref={rules} aria-labelledby="rules-title">
          <h3 id="rules-title">
            {selected?.title} · {selected?.capacity} 人局
          </h3>
          {selected?.rules.map((line) => (
            <p key={line}>{line}</p>
          ))}
          <form method="dialog">
            <button>知道了</button>
          </form>
        </dialog>
      </div>
    </main>
  );
}
