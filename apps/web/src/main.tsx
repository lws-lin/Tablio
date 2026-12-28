import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { io, type Socket } from "socket.io-client";
import type { Command, Events, Requests, Room, Game } from "@tablio/contracts";
import { Lobby, initialName } from "./Lobby";
import { RoomScreen } from "./RoomScreen";
import s from "./app.module.css";

const socket: Socket<Events, Requests> = io({ autoConnect: false });
function destination() {
  const path = location.pathname;
  return path.startsWith("/r/")
    ? path.slice(3).replace(/\/$/, "") || "invalid"
    : "";
}
function App() {
  const [games, setGames] = useState<Game[]>([]);
  const [online, setOnline] = useState(false);
  const [room, setRoom] = useState<Room | null>(null);
  const [id, setId] = useState("");
  const [route, setRoute] = useState(destination);
  const [error, setError] = useState("");
  const [joinError, setJoinError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(!!sessionStorage.getItem("token"));
  const [inviteError, setInviteError] = useState("");
  function navigate(inviteId = "") {
    history.replaceState(null, "", inviteId ? "/r/" + inviteId : "/");
    setRoute(inviteId);
    setError("");
    setJoinError("");
    setInviteError("");
  }
  function clear() {
    sessionStorage.removeItem("token");
    setRoom(null);
    setId("");
    setPending(false);
  }
  function send(data: Command) {
    setBusy(true);
    setError("");
    setJoinError("");
    setInviteError("");
    socket.timeout(5000).emit("command", data, (err, result) => {
      setBusy(false);
      if (err) {
        setError("连接超时，正在重新连接");
        if (socket.connected) socket.disconnect().connect();
        return;
      }
      if (!result.ok) {
        if (data.type === "resume") {
          clear();
          if (destination()) setInviteError(result.error);
          else setError(result.error);
        } else if (data.type === "join") setJoinError(result.error);
        else if (data.type === "invite") setInviteError(result.error);
        else setError(result.error);
        return;
      }
      if (result.session) {
        const { token, id, inviteId } = result.session;
        sessionStorage.setItem("token", token);
        setId(id);
        setPending(false);
        if (data.type !== "resume") navigate(inviteId);
      }
      if (data.type === "leave") {
        clear();
        navigate();
      }
    });
  }
  useEffect(() => {
    function connect() {
      setOnline(true);
      const token = sessionStorage.getItem("token");
      if (token) {
        setPending(true);
        send({ type: "resume", token });
      }
    }
    socket.on("catalog", setGames);
    socket.on("connect", connect);
    socket.on("disconnect", () => setOnline(false));
    socket.on("snapshot", setRoom);
    socket.on("removed", (reason) => {
      clear();
      navigate();
      setError(reason);
    });
    function onPop() {
      setRoute(destination());
      setInviteError("");
    }
    window.addEventListener("popstate", onPop);
    socket.connect();
    return () => {
      window.removeEventListener("popstate", onPop);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, []);
  const me = room?.members.find((m) => m.id === id);
  const disabled = busy || !online || pending;
  function accept() {
    send({
      type: "invite",
      inviteId: route,
      name: me?.name ?? initialName(),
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
  const game = games.find((g) => g.id === room?.gameId);
  if (room && me && route && game)
    return (
      <RoomScreen
        key={room.inviteId}
        {...{ room, me, game, send, disabled, error, online }}
        onBack={() => navigate()}
      />
    );
  return (
    <Lobby
      games={games}
      joinError={joinError}
      clearJoinError={() => setJoinError("")}
      memberName={me?.name}
      onRename={async (name) => {
        setError("");
        setJoinError("");
        if (!me) return;
        try {
          const result = await socket
            .timeout(5000)
            .emitWithAck("command", { type: "rename", name });
          if (!result.ok) return result.error;
        } catch {
          return "连接超时，请重试";
        }
      }}
      online={online}
      disabled={disabled}
      error={error}
      room={room && me ? room : null}
      onReturn={() => navigate(room?.inviteId)}
      send={send}
    />
  );
}
createRoot(document.getElementById("root")!).render(<App />);
