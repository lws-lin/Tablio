import { Icon, Logo } from "./Pieces";
import { useRef, useState } from "react";
import type { Room, Game, Member, PlayMode } from "@tablio/contracts";
import { ModePicker } from "./Hosting";
import { NarratorSettings, useVoice } from "./NarratorSettings";
import { Avatar, savedAvatar, saveAvatar, thumbnail } from "./Avatar";
import styles from "./lobby.module.css";
import { RecoverSeat, type Send } from "./Recovery";

type Props = {
  games: Game[];
  joinError: string;
  clearJoinError: () => void;
  member?: Member;
  onSaveProfile: (
    name: string,
    avatar: string | null,
  ) => Promise<string | undefined>;
  online: boolean;
  disabled: boolean;
  error: string;
  room: Room | null;
  onReturn: () => void;
  send: Send;
};

export function initialName() {
  return (
    localStorage.getItem("tablio.nickname") ||
    "玩家" + Math.floor(1000 + Math.random() * 9000)
  );
}

function HostOptions({ mode }: { mode: PlayMode }) {
  const voice = useVoice();
  return (
    <>
      <span className={styles.genre}>
        {mode === "online"
          ? "线上异地"
          : voice.supported
            ? "线下同桌"
            : "线下同桌 · 文字主持"}
      </span>
      {voice.supported && (
        <NarratorSettings
          voice={voice}
          preview
          className={styles.narrator}
          label={"播报设置 · " + voice.preferences.rate + "×"}
        />
      )}
    </>
  );
}

export function Lobby({
  games,
  joinError,
  clearJoinError,
  member,
  onSaveProfile,
  online,
  disabled,
  error,
  room,
  onReturn,
  send,
}: Props) {
  const [selected, setSelected] = useState<Game>();
  const [mode, setMode] = useState<PlayMode>("online");
  const rules = useRef<HTMLDialogElement>(null);
  const [savedName, setName] = useState(initialName);
  const [localAvatar, setLocalAvatar] = useState(savedAvatar);
  const name = member?.name ?? savedName;
  const avatar = member ? (member.avatar ?? null) : localAvatar;
  const fixed = room?.phase === "playing" || room?.phase === "result";
  const editor = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [draftAvatar, setDraftAvatar] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const [issue, setIssue] = useState("");
  async function chooseImage(file: File) {
    setIssue("");
    setReading(true);
    try {
      setDraftAvatar(await thumbnail(file));
    } catch (e) {
      setIssue(e instanceof Error ? e.message : "无法读取图片");
    } finally {
      setReading(false);
    }
  }
  async function saveProfile() {
    const value = draft.trim();
    if (!value || saving || reading || fixed || (room && disabled)) return;
    setSaving(true);
    const message = await onSaveProfile(value, draftAvatar);
    setSaving(false);
    if (message) {
      setIssue(message);
      return;
    }
    try {
      saveAvatar(draftAvatar);
      localStorage.setItem("tablio.nickname", value);
    } catch {
      setIssue("浏览器存储空间不足，无法在本机保存");
      return;
    }
    setName(value);
    setLocalAvatar(draftAvatar);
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
        ? { type, gameId, name: nickname, avatar, mode }
        : { type, code, name: nickname, avatar },
    );
  }
  return (
    <main className={styles.lobby}>
      <header>
        <Logo />
        {!room && (
          <RecoverSeat initialCode={code} send={send} disabled={disabled} />
        )}
        <button
          className={styles.nickname}
          disabled={fixed}
          aria-label={
            fixed ? "本局昵称 " + name : "修改昵称和头像，当前昵称 " + name
          }
          title={name + (fixed ? " · 本局资料已锁定" : " · 修改昵称和头像")}
          onClick={() => {
            setDraft(name);
            setDraftAvatar(avatar);
            setIssue("");
            editor.current?.showModal();
          }}
        >
          <Avatar image={avatar} size={32} />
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
        className={styles.profile}
        aria-labelledby="edit-title"
        onCancel={(e) => {
          if (saving || reading) e.preventDefault();
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveProfile();
          }}
        >
          <h3 id="edit-title">玩家资料</h3>
          <div className={styles.profileRow}>
            <input
              ref={fileInput}
              type="file"
              hidden
              aria-label="选择头像图片"
              accept="image/jpeg,image/png,image/webp"
              disabled={saving || reading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void chooseImage(file);
              }}
            />
            <button
              type="button"
              className={styles.portrait}
              aria-label={
                reading ? "正在处理头像" : draftAvatar ? "更换头像" : "上传头像"
              }
              title={draftAvatar ? "更换头像" : "上传头像"}
              disabled={saving || reading}
              onClick={() => fileInput.current?.click()}
            >
              <Avatar image={draftAvatar} size={68} />
              <span>{reading ? "…" : <Icon name="camera" />}</span>
            </button>
            <label>
              我的昵称
              <span aria-hidden="true">{draft.length}/12</span>
              <input
                type="text"
                maxLength={12}
                value={draft}
                disabled={saving}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setIssue("");
                }}
              />
            </label>
          </div>
          <p>
            {room
              ? "保存后，房间里的好友也能看到更新。"
              : "头像和昵称会保存在这个浏览器里。"}
          </p>
          {issue && <p role="alert">{issue}</p>}
          <div className={styles.actions}>
            {draftAvatar && (
              <button
                type="button"
                className={styles.revert}
                disabled={saving || reading}
                onClick={() => {
                  setDraftAvatar(null);
                  setIssue("");
                }}
              >
                <Icon name="reset" />
                恢复默认
              </button>
            )}
            <button
              type="button"
              disabled={saving || reading}
              className={styles.rules}
              onClick={() => editor.current?.close()}
            >
              取消
            </button>
            <button
              disabled={
                saving ||
                reading ||
                fixed ||
                !draft.trim() ||
                (!!room && disabled)
              }
            >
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
              {import.meta.env.DEV && game.id === "werewolf" && !room && (
                <button
                  className={styles.practice}
                  title="开发版 · 在本机模拟一局狼人杀"
                  onClick={() => location.assign("/simulate?mode=" + mode)}
                >
                  <Icon name="cards" />
                  单人模拟
                </button>
              )}
              <span className={styles.badge}>
                <Icon name="people" />
                {game.formal ? "5–18" : game.capacity} 人
              </span>
              <h3>{game.title}</h3>
              {game.formal && !room ? (
                <HostOptions mode={mode} />
              ) : (
                <span className={styles.genre}>
                  {game.formal
                    ? room?.mode === "local"
                      ? "线下同桌 · 语音主持"
                      : "自动主持 · 进房语音"
                    : game.genre}
                </span>
              )}
            </div>
            <div className={styles.info}>
              {game.formal && !room ? (
                <ModePicker mode={mode} change={setMode} disabled={disabled} />
              ) : (
                <small>
                  {game.formal
                    ? room?.mode === "local"
                      ? "线下同桌"
                      : "线上异地"
                    : "试玩 · 选座与准备"}
                </small>
              )}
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
            {selected?.title} · {selected?.formal ? "5–18" : selected?.capacity}{" "}
            人局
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
