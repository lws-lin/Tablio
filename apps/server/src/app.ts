import Fastify from "fastify";
import { Server } from "socket.io";
import { randomInt, randomUUID } from "node:crypto";
import {
  command,
  canStart,
  type Events,
  type Requests,
  type Room,
  type Member,
  type Game,
  type PersonalCode,
} from "@tablio/contracts";
import { games } from "./games";
import { syncAvatars } from "./avatars";
import { attachFormal } from "./formal";
import type { Database } from "./persistence/database";
import { issueCode, recoveryDigest, RecoveryLimits } from "./recovery";

export function createApp(
  graceMs = 60000,
  catalog: Game[] = games,
  db?: Database,
) {
  const app = Fastify();
  const io = new Server<Requests, Events>(app.server, {
    maxHttpBufferSize: 16 * 1024,
  });
  app.get("/api/health", async () => ({
    ok: true,
    mode: db ? "formal" : "preview",
  }));
  if (db) {
    attachFormal(
      app,
      io,
      db,
      catalog.map((g) => ({
        ...g,
        formal: true,
        rules: [
          "支持 5～18 人。房主选择人数和角色，所有玩家确认本局板子后准备。",
          "夜间按身份行动，白天发言、投票放逐。10 人起默认开启警长竞选，房主可调整。",
          "所有人数默认屠边。狼人淘汰全部神职或全部平民即可获胜。房主可调整胜负条件和阶段时长。",
          "掉线保留座位，换设备可在大厅用房间码和个人恢复码找回。",
        ],
      })),
      graceMs,
    );
    return app;
  }
  const rooms = new Map<string, Room>();
  const invites = new Map<string, Room>();
  const limits = new RecoveryLimits();
  type Session = {
    room: Room;
    member: Member;
    token: string;
    socketId?: string;
    timer?: NodeJS.Timeout;
    recovery?: { digest: string; version: number };
  };
  const sessions = new Map<string, Session>();
  const byMember = new Map<string, Session>();
  function publish(room: Room) {
    for (const { id } of room.members) {
      const socketId = byMember.get(id)?.socketId;
      const peer = socketId && io.sockets.sockets.get(socketId);
      if (peer) syncAvatars(peer, room.members);
    }
    io.to(room.code).emit("snapshot", {
      ...room,
      members: room.members.map(({ avatar, ...member }) => member),
    });
  }
  function rotate(s: Session) {
    const used = new Set<string>();
    for (const player of s.room.members) {
      const digest = byMember.get(player.id)?.recovery?.digest;
      if (digest) used.add(digest);
    }
    const { personal, digest } = issueCode(
      s.room.matchId!,
      s.member.id,
      (s.recovery?.version ?? 0) + 1,
      used,
    );
    s.recovery = { digest, version: personal.version };
    return personal;
  }
  function elect(room: Room) {
    // 断线保留期内原房主仍占座，保留期结束才转交。
    if (room.members.some((m) => m.id === room.hostId)) return;
    room.hostId =
      room.members.filter((m) => m.online).sort((a, b) => a.seat - b.seat)[0]
        ?.id ?? "";
  }
  function reset(room: Room) {
    room.phase = "lobby";
    delete room.matchId;
    for (const m of room.members) {
      m.ready = false;
      delete byMember.get(m.id)!.recovery;
    }
  }
  function remove(s: Session, reason?: string, closing = false) {
    const { room, member } = s;
    clearTimeout(s.timer);
    sessions.delete(s.token);
    byMember.delete(member.id);
    const peer = s.socketId ? io.sockets.sockets.get(s.socketId) : undefined;
    peer?.leave(room.code);
    if (reason) peer?.emit("removed", reason);
    room.members = room.members.filter((m) => m !== member);
    if (!room.members.length) {
      rooms.delete(room.code);
      invites.delete(room.inviteId);
    } else if (!closing) {
      if (room.phase === "waiting") reset(room);
      elect(room);
      publish(room);
    }
  }
  io.on("connection", (socket) => {
    socket.emit("catalog", catalog);
    let token = "";
    socket.on("command", (raw, reply) => {
      if (typeof reply !== "function") return;
      const fail = (error: string) => reply({ ok: false, error });
      const parsed = command.safeParse(raw);
      if (!parsed.success) return fail("请检查昵称、房间码或邀请链接");
      const c = parsed.data;
      if (
        c.type === "narrator" ||
        ((c.type === "create" || c.type === "settings") && c.mode === "local")
      )
        return fail("线下语音主持需要正式对局");
      const current = sessions.get(token);
      if (
        c.type === "create" ||
        c.type === "join" ||
        c.type === "invite" ||
        c.type === "recover" ||
        c.type === "resume"
      ) {
        if (current && !(c.type === "invite" && c.replace))
          return fail("请先退出当前房间");
        let s: Session;
        let personal: PersonalCode | undefined;
        if (c.type === "recover") {
          const release = limits.reserve(socket.handshake.address, c.code);
          if (!release) return fail("尝试次数过多，请稍后再试");
          const room = rooms.get(c.code);
          const invalid = "房间码或恢复码有误，或本局已结束";
          if (!room?.matchId || room.phase !== "waiting") return fail(invalid);
          const digest = recoveryDigest(room.matchId, c.recoveryCode);
          const saved = room.members
            .map((m) => byMember.get(m.id))
            .find((p) => p?.recovery?.digest === digest);
          if (!saved) return fail(invalid);
          release();
          const old = saved.socketId
            ? io.sockets.sockets.get(saved.socketId)
            : undefined;
          clearTimeout(saved.timer);
          sessions.delete(saved.token);
          saved.token = randomUUID();
          sessions.set(saved.token, saved);
          personal = rotate(saved);
          old?.leave(room.code);
          old?.emit("removed", "座位已在另一台设备上恢复");
          saved.member.online = true;
          s = saved;
        } else if (c.type === "resume") {
          const saved = sessions.get(c.token);
          if (!saved || saved.member.online)
            return fail("座位已失效或正在使用");
          clearTimeout(saved.timer);
          saved.member.online = true;
          s = saved;
        } else {
          let room: Room;
          if (c.type === "create") {
            const game = catalog.find(
              (g) => g.id === (c.gameId ?? catalog[0]?.id),
            );
            if (!game) return fail("游戏尚未开放");
            if (rooms.size >= 1000) return fail("房间数量已达上限");
            let code: string;
            do {
              code = String(randomInt(100000, 1000000));
            } while (rooms.has(code));
            room = {
              code,
              gameId: game.id,
              inviteId: randomUUID(),
              capacity: game.capacity,
              hostId: "",
              locked: false,
              allowSeats: true,
              phase: "lobby",
              members: [],
            };
            rooms.set(code, room);
            invites.set(room.inviteId, room);
          } else {
            const found =
              c.type === "invite" ? invites.get(c.inviteId) : rooms.get(c.code);
            if (!found)
              return fail(
                c.type === "invite"
                  ? "房间已关闭或邀请已失效"
                  : "房间不存在，请检查房间码",
              );
            room = found;
            if (room === current?.room) return fail("你已在此房间");
            if (room.phase !== "lobby") return fail("游戏已开始");
            if (room.locked) return fail("房主已锁定房间");
            if (room.members.length >= room.capacity) return fail("房间已满");
          }
          let seat = 1;
          while (room.members.some((m) => m.seat === seat)) seat++;
          let name = c.name;
          if (room.members.some((m) => m.name === name)) {
            if (c.type !== "invite") return fail("昵称已被使用");
            let n = seat;
            do {
              name = "玩家" + n++;
            } while (room.members.some((m) => m.name === name));
          }
          // 目标房间通过全部校验后才释放原座位。
          if (current) remove(current);
          const member = {
            id: randomUUID(),
            name,
            avatar: c.avatar,
            seat,
            ready: false,
            online: true,
          };
          room.members.push(member);
          s = { room, member, token: randomUUID() };
          sessions.set(s.token, s);
          byMember.set(member.id, s);
        }
        token = s.token;
        s.socketId = socket.id;
        elect(s.room);
        socket.join(s.room.code);
        reply({
          ok: true,
          session: {
            token,
            id: s.member.id,
            inviteId: s.room.inviteId,
            recoveryVersion: s.recovery?.version,
          },
        });
        if (personal) socket.emit("personalCode", personal);
        publish(s.room);
        return;
      }
      if (!current) return fail("请先加入房间");
      if (
        c.type === "configure" ||
        c.type === "match.action" ||
        c.type === "match.narrated" ||
        c.type === "match.pause" ||
        c.type === "match.abort" ||
        c.type === "match.ballot" ||
        c.type === "match.rematch" ||
        c.type === "match.sync"
      )
        return fail("当前为体验房");
      const { room, member } = current;
      if (c.type === "regenerate") {
        if (room.matchId !== c.matchId || room.phase !== "waiting")
          return fail("本局已结束");
        socket.emit("personalCode", rotate(current));
        reply({ ok: true });
        return;
      }
      if (c.type === "leave") {
        remove(current);
        socket.emit("snapshot", null);
        reply({ ok: true });
        return;
      }
      if (c.type === "rename") {
        if (room.members.some((m) => m !== member && m.name === c.name))
          return fail("昵称已被使用");
        member.name = c.name;
        if (c.avatar !== undefined) member.avatar = c.avatar;
      } else if (c.type === "seat" || c.type === "ready") {
        if (room.phase !== "lobby") return fail("请先返回准备房");
        if (c.type === "seat") {
          if (!room.allowSeats) return fail("房主已禁止换座");
          if (
            c.seat > room.capacity ||
            room.members.some((m) => m.seat === c.seat)
          )
            return fail("该座位不可用");
          member.seat = c.seat;
          member.ready = false;
        } else member.ready = c.ready;
      } else {
        if (member.id !== room.hostId) return fail("仅房主可操作");
        if (c.type === "close") {
          reply({ ok: true });
          for (const m of room.members)
            remove(byMember.get(m.id)!, "房间已解散", true);
          return;
        }
        if (c.type === "reset") {
          if (room.phase !== "waiting") return fail("已在准备房");
          reset(room);
        } else {
          if (room.phase !== "lobby") return fail("请先返回准备房");
          if (c.type === "start") {
            if (!canStart(room)) return fail("请等待所有玩家就绪");
            room.phase = "waiting";
            if (room.gameId === "werewolf") {
              room.matchId = randomUUID();
              for (const m of room.members) {
                const owner = byMember.get(m.id)!;
                io.sockets.sockets
                  .get(owner.socketId!)
                  ?.emit("personalCode", rotate(owner));
              }
            }
          } else if (c.type === "settings") {
            room.locked = c.locked ?? room.locked;
            room.allowSeats = c.allowSeats ?? room.allowSeats;
          } else {
            const target = byMember.get(c.id);
            if (!target || target.room !== room || target === current)
              return fail("玩家不可用");
            if (c.type === "transfer") {
              if (!target.member.online) return fail("玩家已离线");
              room.hostId = c.id;
            } else {
              remove(target, "房主已将你移出房间");
              reply({ ok: true });
              return;
            }
          }
        }
      }
      reply({ ok: true });
      publish(room);
    });
    socket.on("disconnect", () => {
      const s = sessions.get(token);
      if (!s || s.socketId !== socket.id) return;
      s.socketId = undefined;
      s.member.online = false;
      s.member.ready = false;
      publish(s.room);
      s.timer = setTimeout(() => remove(s), graceMs).unref();
    });
  });
  app.addHook("preClose", async () => {
    io.disconnectSockets(true);
    for (const s of sessions.values()) clearTimeout(s.timer);
    io.engine.close();
  });
  return app;
}
