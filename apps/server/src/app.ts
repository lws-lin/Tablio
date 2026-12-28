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
} from "@tablio/contracts";
import { games } from "./games";

export function createApp(graceMs = 60000, catalog: Game[] = games) {
  const app = Fastify();
  const io = new Server<Requests, Events>(app.server, {
    maxHttpBufferSize: 4096,
  });
  const rooms = new Map<string, Room>();
  const invites = new Map<string, Room>();
  type Session = {
    room: Room;
    member: Member;
    token: string;
    socketId?: string;
    timer?: NodeJS.Timeout;
  };
  const sessions = new Map<string, Session>();
  const byMember = new Map<string, Session>();
  const publish = (room: Room) => io.to(room.code).emit("snapshot", room);
  function elect(room: Room) {
    // 断线保留期内原房主仍占座，保留期结束才转交。
    if (room.members.some((m) => m.id === room.hostId)) return;
    room.hostId =
      room.members.filter((m) => m.online).sort((a, b) => a.seat - b.seat)[0]
        ?.id ?? "";
  }
  function reset(room: Room) {
    room.phase = "lobby";
    for (const m of room.members) m.ready = false;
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
  app.get("/api/health", async () => ({ ok: true }));
  io.on("connection", (socket) => {
    socket.emit("catalog", catalog);
    let token = "";
    socket.on("command", (raw, reply) => {
      if (typeof reply !== "function") return;
      const fail = (error: string) => reply({ ok: false, error });
      const parsed = command.safeParse(raw);
      if (!parsed.success) return fail("请检查昵称、房间码或邀请链接");
      const c = parsed.data;
      const current = sessions.get(token);
      if (
        c.type === "create" ||
        c.type === "join" ||
        c.type === "invite" ||
        c.type === "resume"
      ) {
        if (current && !(c.type === "invite" && c.replace))
          return fail("请先退出当前房间");
        let s: Session;
        if (c.type === "resume") {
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
          session: { token, id: s.member.id, inviteId: s.room.inviteId },
        });
        publish(s.room);
        return;
      }
      if (!current) return fail("请先加入房间");
      const { room, member } = current;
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
      if (!s) return;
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
