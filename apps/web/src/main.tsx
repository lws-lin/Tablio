import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { io, type Socket } from "socket.io-client";
import {
  personalCode,
  type Command,
  type Events,
  type Requests,
  type Room,
  type Game,
  type PersonalCode,
  type MatchView,
} from "@tablio/contracts";
import { Lobby, initialName } from "./Lobby";
import { savedAvatar } from "./Avatar";
import { RoomScreen } from "./RoomScreen";
import { MatchScreen } from "./MatchScreen";
import { useMatchBack } from "./useMatchBack";
import { useRoomVoice } from "./OnlineVoice";
import s from "./app.module.css";

const socket: Socket<Events, Requests> = io({ autoConnect: false });
const personalKey = "tablio.personalCode";
const standbyKey = "tablio.nextSession";
function savedCode(): PersonalCode | null {
  try {
    const raw = sessionStorage.getItem(personalKey);
    if (!raw) return null;
    return personalCode.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}
function destination() {
  const path = location.pathname;
  return path.startsWith("/r/")
    ? path.slice(3).replace(/\/$/, "") || "invalid"
    : "";
}
function App() {
  const [games, setGames] = useState<Game[]>([]);
  const [online, setOnline] = useState(false);
  const [snapshot, setRoom] = useState<Room | null>(null);
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const room = useMemo(
    () =>
      snapshot && {
        ...snapshot,
        members: snapshot.members.map((m) => ({
          ...m,
          avatar: avatars[m.id] ?? null,
        })),
      },
    [snapshot, avatars],
  );
  const [match, setMatch] = useState<MatchView | null>(null);
  const [parked, setParked] = useState(false);
  const [id, setId] = useState("");
  const [personal, setPersonal] = useState(savedCode);
  function remember(value: PersonalCode | null) {
    if (value) sessionStorage.setItem(personalKey, JSON.stringify(value));
    else sessionStorage.removeItem(personalKey);
    setPersonal(value);
  }
  const [route, setRoute] = useState(destination);
  const [error, setError] = useState("");
  const [joinError, setJoinError] = useState("");
  const [busy, setBusy] = useState(false);
  const moving = useRef(false);
  const [pending, setPending] = useState(!!sessionStorage.getItem("token"));
  const [inviteError, setInviteError] = useState("");
  useMatchBack(
    room?.phase === "playing" && room.inviteId === route,
    "room",
    () => {
      setRoute(destination());
      setInviteError("");
    },
  );
  function navigate(inviteId = "") {
    const returning = !inviteId && history.state?.tablioMatch;
    history.replaceState(null, "", inviteId ? "/r/" + inviteId : "/");
    // In-app exits already chose the lobby. Consume the matching Back entry.
    if (returning) history.back();
    setRoute(inviteId);
    setError("");
    setJoinError("");
    setInviteError("");
  }
  function clear() {
    sessionStorage.removeItem("token");
    sessionStorage.removeItem(standbyKey);
    remember(null);
    setRoom(null);
    setAvatars({});
    setMatch(null);
    setParked(false);
    setId("");
    setPending(false);
  }
  function send(data: Command, done?: (error?: string) => void, retry = true) {
    // An optional playback receipt must never block player input or queue
    // itself for a reconnect. The server owns the fallback timer.
    if (data.type === "match.narrated") {
      if (socket.connected)
        socket.timeout(5000).emit("command", data, () => {});
      return;
    }
    // The room server processes commands in order. Only throttle more moves
    // while waiting for a seat, so the whole room doesn't blink or lose focus.
    if (data.type === "seat") {
      if (moving.current) return;
      moving.current = true;
    } else setBusy(true);
    setError("");
    setJoinError("");
    setInviteError("");
    socket.timeout(5000).emit("command", data, (err, result) => {
      if (data.type === "seat") moving.current = false;
      else setBusy(false);
      if (err) {
        if (retry && data.type === "match.action" && socket.connected) {
          send(data, done, false);
          return;
        }
        const message = "连接超时，正在重新连接";
        if (done) done(message);
        else setError(message);
        if (socket.connected) socket.disconnect().connect();
        return;
      }
      if (!result.ok) {
        if (
          data.type === "resume" &&
          result.code === "INVALID_SESSION" &&
          retry
        ) {
          const token = sessionStorage.getItem(standbyKey);
          if (token && token !== data.token) {
            send({ type: "resume", token }, done, false);
            return;
          }
        }
        if (done) done(result.error);
        else if (data.type === "resume") {
          clear();
          if (destination()) setInviteError(result.error);
          else setError(result.error);
        } else if (data.type === "join") setJoinError(result.error);
        else if (data.type === "invite") setInviteError(result.error);
        else setError(result.error);
        return;
      }
      if (result.session) {
        const { token, id, inviteId, recoveryVersion, standbyToken } =
          result.session;
        if (standbyToken) sessionStorage.setItem(standbyKey, standbyToken);
        else sessionStorage.removeItem(standbyKey);
        const saved = savedCode();
        if (
          !recoveryVersion ||
          saved?.version !== recoveryVersion ||
          saved.memberId !== id
        )
          remember(null);
        sessionStorage.setItem("token", token);
        setId(id);
        setParked(false);
        setPending(false);
        if (data.type !== "resume") navigate(inviteId);
      }
      if (data.type === "leave") {
        if (result.parked) {
          setParked(true);
          setMatch(null);
        } else clear();
        navigate();
      }
      done?.();
    });
  }
  useEffect(() => {
    let sequence = 0;
    let inGame = false;
    function connect() {
      sequence = 0;
      setOnline(true);
      const token = sessionStorage.getItem("token");
      if (token) {
        setPending(true);
        send({ type: "resume", token });
      }
    }
    socket.on("catalog", setGames);
    socket.on("avatars", setAvatars);
    socket.on("connect", connect);
    socket.on("disconnect", () => {
      setOnline(false);
      setMatch(null);
      inGame = false;
    });
    socket.on("match.deal", ({ token, personal, standbyToken }) => {
      sessionStorage.setItem("token", token);
      sessionStorage.setItem(standbyKey, standbyToken);
      remember(personal);
    });
    socket.on(
      "match.view",
      ({ sequence: next, connection, view, code, inviteId }) => {
        if (connection !== socket.id || next <= sequence) return;
        sequence = next;
        inGame = true;
        if (view.phase === "result" || savedCode()?.matchId !== view.matchId)
          remember(null);
        setRoom({
          gameId: "werewolf",
          mode: view.mode,
          narratorId: view.narratorId,
          code,
          inviteId,
          matchId: view.matchId,
          phase: view.phase === "result" ? "result" : "playing",
          capacity: view.board.size,
          hostId: view.hostId ?? "",
          locked: true,
          allowSeats: false,
          members: view.players.map((p) => ({
            id: p.memberId,
            name: p.name,
            seat: p.seat,
            online: !view.offline?.includes(p.seat),
            ready: false,
          })),
        });
        setMatch(view);
        setError("");
      },
    );
    function resync() {
      if (inGame && socket.connected && document.visibilityState === "visible")
        socket.timeout(5000).emit("command", { type: "match.sync" }, () => {});
    }
    document.addEventListener("visibilitychange", resync);
    socket.on("personalCode", remember);
    socket.on("snapshot", (next) => {
      setMatch(null);
      inGame = false;
      sequence = 0;
      if (!next?.matchId || savedCode()?.matchId !== next.matchId)
        remember(null);
      setRoom(next);
    });
    socket.on("removed", (reason) => {
      inGame = false;
      sequence = 0;
      clear();
      navigate();
      setError(reason);
    });
    socket.connect();
    return () => {
      document.removeEventListener("visibilitychange", resync);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, []);
  const me = room?.members.find((m) => m.id === id);
  const game = games.find((g) => g.id === room?.gameId);
  const voice = useRoomVoice(
    socket,
    online &&
      !pending &&
      me &&
      game?.formal &&
      room?.mode === "online" &&
      room.inviteId === route
      ? route
      : undefined,
    match ? match.voice : room?.voice,
    match,
    me?.seat,
  );
  const disabled = busy || !online || pending;
  function accept() {
    send({
      type: "invite",
      inviteId: route,
      name: me?.name ?? initialName(),
      avatar: me ? me.avatar : savedAvatar(),
      replace: !!me,
    });
  }
  // 先恢复已有座位。链接预览和后台预加载不应加入房间。
  useEffect(() => {
    if (
      !route ||
      disabled ||
      inviteError ||
      room ||
      id ||
      sessionStorage.getItem("token")
    )
      return;
    const joinVisible = () => {
      if (document.visibilityState === "visible") accept();
    };
    if (document.visibilityState === "visible") {
      accept();
      return;
    }
    document.addEventListener("visibilitychange", joinVisible);
    return () => document.removeEventListener("visibilitychange", joinVisible);
  }, [route, disabled, inviteError, room, id]);
  if (route && (!room || room.inviteId !== route || !me)) {
    const switching = room && me && route !== room.inviteId;
    return (
      <main className={s.notice}>
        <h1>
          {inviteError
            ? "暂时无法加入"
            : switching
              ? "切换房间？"
              : "正在加入房间…"}
        </h1>
        <p role="status">
          {inviteError ||
            error ||
            (switching
              ? "加入新房间后会离开当前房间。"
              : online
                ? "正在确认座位"
                : "正在连接服务器…")}
        </p>
        {(inviteError || switching) && (
          <button disabled={disabled} onClick={accept}>
            {inviteError ? "重试" : "确认切换"}
          </button>
        )}
        <button disabled={busy} onClick={() => navigate(room?.inviteId)}>
          {room ? "返回原房间" : "返回大厅"}
        </button>
      </main>
    );
  }
  if (
    room &&
    me &&
    route &&
    (room.phase === "playing" || room.phase === "result")
  ) {
    if (!match || !online || pending)
      return (
        <main className={s.notice} role="status">
          正在恢复对局…
        </main>
      );
    return (
      <MatchScreen
        key={match.matchId}
        {...{ me, room, send, disabled, error, voice }}
        view={match}
        personal={
          personal?.memberId === id && personal.matchId === match.matchId
            ? personal
            : null
        }
        onBack={() => navigate()}
      />
    );
  }
  if (room && me && route && game)
    return (
      <RoomScreen
        key={room.inviteId}
        {...{ room, me, game, send, disabled, error, online, voice }}
        personal={
          online &&
          !pending &&
          personal?.memberId === id &&
          personal.matchId === room.matchId
            ? personal
            : null
        }
        onBack={() => navigate()}
      />
    );
  return (
    <Lobby
      games={games}
      joinError={joinError}
      clearJoinError={() => setJoinError("")}
      member={me}
      onSaveProfile={async (name, avatar) => {
        setError("");
        setJoinError("");
        if (!me) return;
        try {
          const result = await socket
            .timeout(5000)
            .emitWithAck("command", { type: "rename", name, avatar });
          if (!result.ok) return result.error;
        } catch {
          return "连接超时，请重试";
        }
      }}
      online={online}
      disabled={disabled}
      error={error}
      room={room && me ? room : null}
      onReturn={() => {
        if (parked) {
          const token = sessionStorage.getItem("token");
          if (token)
            send({ type: "resume", token }, (message) => {
              if (message) {
                clear();
                setError(message);
              } else navigate(room?.inviteId);
            });
        } else navigate(room?.inviteId);
      }}
      send={send}
    />
  );
}
const Simulator =
  import.meta.env.DEV && location.pathname === "/simulate"
    ? lazy(() => import("./SimulationScreen"))
    : null;
createRoot(document.getElementById("root")!).render(
  Simulator ? (
    <Suspense fallback={<p>正在准备牌桌…</p>}>
      <Simulator />
    </Suspense>
  ) : (
    <App />
  ),
);
