import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import type { Server, Socket } from "socket.io";
import { eq } from "drizzle-orm";
import {
  command,
  type Command,
  type Events,
  type Requests,
  type Reply,
  type Game,
} from "@tablio/contracts";
import { MatchRuntime } from "./persistence/runtime";
import type { Database } from "./persistence/database";
import { productionClock, compatible } from "./persistence/clocks";
import { rooms, members, matches } from "./persistence/schema";
import { syncAvatars } from "./avatars";
import { rights, VoiceLink, VoiceRoom } from "./voice";
import { getRoster, lockRoom, type Reply as Result } from "./persistence/lobby";
import { sessionDigest } from "./persistence/credentials";
import {
  createRoom,
  joinRoom,
  editRoom,
  publicLobby,
  RoomError,
  sweepLobbies,
  type Identity,
} from "./persistence/rooms";
import { projectView } from "./persistence/store";

const messages: Record<string, string> = {
  INVALID_RECOVERY: "房间码或恢复码有误，或本局已结束",
  RATE_LIMIT: "操作太频繁，请稍后再试",
  INVALID_SESSION: "座位已失效或正在使用",
  FORBIDDEN: "当前无法执行此操作",
  OCCUPIED_SEAT: "请先让高号位玩家换座，再减少人数",
  STALE_CONFIG: "板子已更新，请重新确认",
  NOT_READY: "请等待所有玩家就绪",
  ALREADY_STARTED: "本局已开始",
  STALE_PHASE: "阶段已变化，请重新选择",
  STALE_MATCH: "本局已结束或已切换",
  CONFLICT: "请重新提交选择",
  PAUSED: "对局已暂停",
  INVALID_TARGET: "请选择其他有效目标",
  DEADLINE: "本轮已截止",
  FINISHED: "本局已结束",
  STALE_CONNECTION: "连接已失效",
  POLL_ACTIVE: "正在进行中止投票",
  STALE_POLL: "本次中止投票已结束",
  COOLDOWN: "请稍后再发起中止投票",
  ALREADY_VOTED: "已投票，无法改票",
  ROOM_CLOSED: "房间已关闭",
  INCOMPATIBLE_SNAPSHOT: "对局暂时冻结，请联系管理员",
};
function error(code: string): Reply {
  return {
    ok: false,
    code,
    error: messages[code] ?? "操作未生效，请检查当前规则",
  };
}
function response(result: Result): Reply {
  if (!result.ok) return error(result.code);
  return result.actionId
    ? { ok: true, actionId: result.actionId }
    : { ok: true };
}

type Peer = Socket<Requests, Events>;
type Connection = Identity & {
  peer: Peer;
  voice: VoiceLink;
  last?: string;
  standbyToken: string;
};
export function attachFormal(
  app: FastifyInstance,
  io: Server<Requests, Events>,
  db: Database,
  catalog: Game[],
  graceMs: number,
) {
  const active = new Map<string, Connection>();
  const bySocket = new Map<string, Connection>();
  const calls = new Map<string, VoiceRoom>();
  const sequences = new WeakMap<Peer, number>();
  const updates = new Map<string, Promise<void>>();
  const pending = new Set<Promise<void>>();
  let stopping = false;
  function detach(s: Connection, reason?: string) {
    if (active.get(s.memberId) !== s) return;
    s.voice.close();
    if (!calls.get(s.roomId)?.members.size) calls.delete(s.roomId);
    active.delete(s.memberId);
    bySocket.delete(s.peer.id);
    if (reason) s.peer.emit("removed", reason);
  }

  // Read one committed frame per room. Match snapshots and member rows never
  // leave the server. Compare each projection before stamping the send time.
  async function publish(roomId: string) {
    const peers = Array.from(active.values()).filter(
      (p) => p.roomId === roomId,
    );
    if (!peers.length) return;
    const frame = await db.transaction(async (tx) => {
      const room = await lockRoom(tx, roomId);
      if (!room || room.status === "closed") return null;
      const roster = await getRoster(tx, room);
      const game = room.activeMatchId
        ? (
            await tx
              .select()
              .from(matches)
              .where(eq(matches.id, room.activeMatchId))
          )[0]
        : null;
      return { room, roster, game };
    });
    for (const s of peers) {
      if (!s.peer.connected || active.get(s.memberId) !== s) continue;
      if (!frame) {
        detach(s, "对局已中止，无胜负，不生成复盘");
        continue;
      }
      const { room, roster, game } = frame;
      const me = roster.find((p) => p.id === s.memberId);
      if (!me?.online || me.connectionVersion !== s.connectionVersion) {
        s.voice.update("", 0);
        continue;
      }
      syncAvatars(s.peer, roster);
      if (room.status === "lobby") {
        const snapshot = publicLobby(room, roster);
        snapshot.voice = s.voice.update(
          "lobby",
          me.seat,
          room.mode === "online" ? rights() : undefined,
        );
        const key = JSON.stringify(snapshot);
        if (key !== s.last) s.peer.emit("snapshot", snapshot);
        s.last = key;
        continue;
      }
      if (
        !game ||
        game.roomId !== roomId ||
        !compatible(game) ||
        (game.expiresAt && game.expiresAt <= new Date())
      ) {
        s.voice.update("", 0);
        continue;
      }
      const view = projectView(game, room.hostId, s.memberId, productionClock);
      if (!view) {
        s.voice.update("", 0);
        continue;
      }
      const privatePhase = ["night", "witch", "deal"].includes(view.phase);
      view.mode = room.mode;
      view.voice = s.voice.update(
        game.id + "/" + view.phaseId,
        me.seat,
        rights(view),
        view.deadlineAt,
      );
      const narrator = room.narratorId ?? room.hostId;
      if (
        room.mode === "local" &&
        (!privatePhase || narrator === s.memberId || room.hostId === s.memberId)
      )
        view.narratorId = narrator;
      if (privatePhase) {
        if (room.hostId !== s.memberId) view.hostId = null;
      } else {
        view.offline = roster.filter((p) => !p.online).map((p) => p.seat);
        view.hostId = room.hostId;
      }
      const key = JSON.stringify({ ...view, serverNow: 0 });
      if (key === s.last) continue;
      s.last = key;
      const sequence = (sequences.get(s.peer) ?? 0) + 1;
      sequences.set(s.peer, sequence);
      s.peer.emit("match.view", {
        connection: s.peer.id,
        sequence,
        code: room.code,
        inviteId: room.inviteId,
        view,
      });
    }
  }
  function refresh(roomId: string) {
    if (stopping) return;
    const previous = updates.get(roomId) ?? Promise.resolve();
    const next = previous
      .then(() => publish(roomId))
      .catch(() => {
        for (const link of calls.get(roomId)?.members ?? []) link.update("", 0);
        console.error("对局视图刷新失败");
      });
    updates.set(roomId, next);
    void next.then(() => {
      if (updates.get(roomId) === next) updates.delete(roomId);
    });
  }
  const runtime = new MatchRuntime(db, {
    onCommit: refresh,
    onDeal: (roomId, { personal, token, connectionVersion }) => {
      const s = active.get(personal.memberId);
      if (s?.roomId === roomId && s.connectionVersion === connectionVersion) {
        s.standbyToken = randomUUID();
        s.peer.emit("match.deal", {
          personal,
          token,
          standbyToken: s.standbyToken,
        });
      }
    },
    onReplaced: (roomId, id, version) => {
      const old = active.get(id);
      if (old?.roomId === roomId && old.connectionVersion < version)
        detach(old, "座位已在另一台设备上恢复");
    },
  });
  function bind(
    peer: Peer,
    value: Identity & {
      token: string;
      inviteId: string;
      recoveryVersion?: number;
    },
  ): Reply {
    const {
      roomId,
      memberId,
      connectionVersion,
      token,
      inviteId,
      recoveryVersion,
    } = value;
    const old = bySocket.get(peer.id);
    if (old) {
      detach(old);
      refresh(old.roomId);
    }
    const replaced = active.get(memberId);
    if (replaced) detach(replaced, "座位已在另一台设备上恢复");
    const call = calls.get(roomId) ?? new VoiceRoom();
    const voice = new VoiceLink(
      call,
      (slot) => {
        if (peer.connected) peer.emit("voice.slot", slot);
      },
      (id, seat, pcm) => {
        if (peer.connected) peer.volatile.emit("voice.down", id, seat, pcm);
      },
    );
    calls.set(roomId, call);
    const s = {
      voice,
      roomId,
      memberId,
      connectionVersion,
      peer,
      standbyToken: randomUUID(),
    };
    active.set(memberId, s);
    bySocket.set(peer.id, s);
    refresh(roomId);
    return {
      ok: true,
      session: {
        id: memberId,
        token,
        inviteId,
        recoveryVersion,
        standbyToken: s.standbyToken,
      },
    };
  }
  async function offline(s: Connection) {
    const { memberId, roomId, connectionVersion } = s;
    const result = await runtime.send(roomId, {
      memberId,
      type: "presence",
      online: false,
      connectionVersion,
    });
    if (result.ok) {
      detach(s);
      refresh(roomId);
    }
    return result;
  }
  async function handle(peer: Peer, c: Command): Promise<Reply> {
    const current = bySocket.get(peer.id);
    if (c.type === "invite" || c.type === "join") {
      if (current && !(c.type === "invite" && c.replace))
        throw new RoomError("请先退出当前房间");
      return bind(peer, await joinRoom(db, c, current));
    }
    if (c.type === "create" || c.type === "recover" || c.type === "resume") {
      if (current) throw new RoomError("请先退出当前房间");
      if (c.type === "create") {
        if (c.gameId && c.gameId !== "werewolf")
          throw new RoomError("游戏尚未开放");
        return bind(peer, await createRoom(db, c.name, c.avatar, c.mode));
      }
      if (c.type === "recover") {
        const result = await runtime.recover(
          c.code,
          c.recoveryCode,
          peer.handshake.address,
        );
        if (!result.ok) return error(result.code);
        const { roomId, token, connectionVersion, personal } = result;
        const [room] = await db
          .select({ inviteId: rooms.inviteId })
          .from(rooms)
          .where(eq(rooms.id, roomId!));
        const ack = bind(peer, {
          roomId: roomId!,
          memberId: personal!.memberId,
          connectionVersion: connectionVersion!,
          token: token!,
          inviteId: room.inviteId,
          recoveryVersion: personal!.version,
        });
        peer.emit("personalCode", personal!);
        return ack;
      }
      const [saved] = await db
        .select({
          roomId: rooms.id,
          memberId: members.id,
          inviteId: rooms.inviteId,
        })
        .from(members)
        .innerJoin(rooms, eq(members.roomId, rooms.id))
        .where(eq(members.sessionDigest, sessionDigest(c.token)));
      if (!saved) return error("INVALID_SESSION");
      const result = await runtime.send(saved.roomId, {
        type: "presence",
        memberId: saved.memberId,
        online: true,
        token: c.token,
      });
      if (!result.ok) return error(result.code);
      return bind(peer, {
        ...saved,
        token: c.token,
        connectionVersion: result.connectionVersion!,
        recoveryVersion: result.recoveryVersion,
      });
    }
    if (!current) throw new RoomError("请先加入房间");
    const { memberId, roomId, connectionVersion } = current;
    const actor = { memberId, connectionVersion };
    switch (c.type) {
      case "match.narrated":
        return response(
          await runtime.send(roomId, {
            ...actor,
            type: "narrated",
            matchId: c.matchId,
            phaseId: c.phaseId,
          }),
        );
      case "match.action":
        return response(
          await runtime.send(roomId, { ...actor, type: "act", raw: c }),
        );
      case "match.sync":
        current.last = undefined;
        refresh(roomId);
        return { ok: true };
      case "match.pause":
        return response(
          await runtime.send(roomId, {
            ...actor,
            type: "pause",
            matchId: c.matchId,
            paused: c.paused,
          }),
        );
      case "match.abort":
        return response(
          await runtime.send(roomId, {
            ...actor,
            type: "abort",
            matchId: c.matchId,
          }),
        );
      case "match.ballot":
        return response(
          await runtime.send(roomId, {
            ...actor,
            type: "ballot",
            matchId: c.matchId,
            pollId: c.pollId,
            agree: c.agree,
          }),
        );
      case "match.rematch":
        return response(
          await runtime.send(roomId, {
            ...actor,
            type: "lobby",
            cmd: { type: "rematch", matchId: c.matchId },
          }),
        );
      case "regenerate": {
        const result = await runtime.send(roomId, {
          ...actor,
          type: "regenerate",
          matchId: c.matchId,
        });
        if (result.ok && result.personal && active.get(memberId) === current)
          peer.emit("personalCode", result.personal);
        return response(result);
      }
      case "configure":
      case "start":
      case "ready": {
        if (!c.version) return error("STALE_CONFIG");
        // Reserve the next session on each authenticated device before dealing.
        // A lost deal packet then leaves a usable credential on that device.
        const cmd =
          c.type === "start"
            ? {
                type: c.type,
                version: c.version,
                nextTokens: new Map(
                  Array.from(active.values())
                    .filter((p) => p.roomId === roomId)
                    .map((p) => [p.memberId, p.standbyToken]),
                ),
              }
            : { ...c, version: c.version };
        const result = await runtime.send(roomId, {
          ...actor,
          type: "lobby",
          cmd,
        });
        if (result.ok && c.type !== "start") refresh(roomId);
        return response(result);
      }
      case "leave": {
        const [room] = await db
          .select({ status: rooms.status })
          .from(rooms)
          .where(eq(rooms.id, roomId));
        if (room?.status === "playing" || room?.status === "result") {
          const result = await offline(current);
          return result.ok
            ? { ok: true, parked: room.status === "playing" }
            : response(result);
        }
        break;
      }
    }
    await editRoom(db, current, c);
    if (c.type === "leave") detach(current);
    if (c.type === "kick") {
      const target = active.get(c.id);
      if (target?.roomId === roomId) detach(target, "房主已将你移出房间");
    }
    if (c.type === "close") {
      for (const s of active.values())
        if (s.roomId === roomId) detach(s, "房间已解散");
    }
    refresh(roomId);
    return { ok: true };
  }

  // Queue disconnect behind the last in-flight command on this socket.
  io.on("connection", (peer) => {
    peer.emit("catalog", catalog);
    peer.on("voice.listen", (id, enabled, request) =>
      bySocket.get(peer.id)?.voice.listen(id, enabled, request),
    );
    peer.on("voice.up", (id, pcm) => {
      const current = bySocket.get(peer.id);
      // Fail closed while the latest committed permissions are being read.
      if (!current || stopping || updates.has(current.roomId)) return;
      current.voice.send(id, pcm, productionClock.now());
    });
    let tail = Promise.resolve();
    const windows = new Map<string, number[]>();
    function enqueue(work: () => Promise<void>) {
      const run = tail.then(work).catch(() => console.error("连接处理失败"));
      pending.add(run);
      void run.then(() => pending.delete(run));
      tail = run;
    }
    peer.on("command", (raw, ack) => {
      if (typeof ack !== "function" || stopping) return;
      const parsed = command.safeParse(raw);
      if (!parsed.success) return ack(error("INVALID_COMMAND"));
      const c = parsed.data;
      const channel =
        c.type === "match.action"
          ? c.action.kind === "wolfChat"
            ? "chat"
            : "play"
          : "room";
      const now = Date.now();
      const recent = (windows.get(channel) ?? []).filter((t) => t > now - 5000);
      if (recent.length >= (channel === "chat" ? 6 : 32))
        return ack(error("RATE_LIMIT"));
      windows.set(channel, [...recent, now]);
      enqueue(async () => {
        try {
          ack(await handle(peer, c));
        } catch (e) {
          ack({
            ok: false,
            error: e instanceof RoomError ? e.message : "操作未完成，请重试",
          });
        }
      });
    });
    peer.on("disconnect", () => {
      bySocket.get(peer.id)?.voice.close();
      enqueue(async () => {
        const current = bySocket.get(peer.id);
        if (current) await offline(current);
      });
    });
  });

  let sweep: NodeJS.Timeout | undefined;
  let sweeping: Promise<void> | undefined;
  app.addHook("onReady", async () => {
    // Check the migrated columns before touching presence or resuming timers.
    try {
      await db.select().from(matches).limit(0);
      await db.select().from(rooms).limit(0);
      await db.select().from(members).limit(0);
      await runtime.start();
    } catch {
      throw Error(
        "正式对局启动失败，请检查 DATABASE_URL 并运行 pnpm db:migrate",
      );
    }
    sweep = setInterval(
      () => {
        sweeping ??= sweepLobbies(db, new Date(Date.now() - graceMs), refresh)
          .catch(() => console.error("座位清理失败"))
          .finally(() => {
            sweeping = undefined;
          });
      },
      Math.max(50, Math.min(graceMs, 1000)),
    ).unref();
  });
  app.addHook("preClose", async () => {
    stopping = true;
    clearInterval(sweep);
    io.disconnectSockets(true);
    await Promise.all([...pending, ...updates.values(), sweeping]);
    io.engine.close();
    await runtime.stop();
  });
}
