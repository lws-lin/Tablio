import { randomInt, randomUUID } from "node:crypto";
import { and, eq, ne, lte, inArray, sql } from "drizzle-orm";
import type { Command, PlayMode, Room } from "@tablio/contracts";
import { defaultBoard } from "@tablio/werewolf";
import { boardFromSnapshot } from "@tablio/werewolf/engine";
import type { Database, Tx } from "./database";
import { sessionDigest } from "./credentials";
import {
  matches,
  members,
  rooms,
  type MemberRow,
  type RoomRow,
} from "./schema";
import { getRoster, lockRoom, saveLobby } from "./lobby";

export type Identity = {
  roomId: string;
  memberId: string;
  connectionVersion: number;
};
export class RoomError extends Error {}

export async function createRoom(
  db: Database,
  name: string,
  avatar?: string | null,
  mode: PlayMode = "online",
) {
  const id = randomUUID(),
    token = randomUUID(),
    inviteId = randomUUID();
  const board = defaultBoard(6);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const roomId = await saveLobby(
        db,
        {
          code: String(randomInt(100000, 1000000)),
          gameId: "werewolf",
          capacity: board.size,
          inviteId,
          hostId: id,
          mode,
          locked: false,
          allowSeats: true,
          phase: "lobby",
          members: [{ id, seat: 1, name, avatar, ready: false, online: true }],
        },
        board,
        new Map([[id, token]]),
      );
      return { memberId: id, connectionVersion: 0, roomId, token, inviteId };
    } catch (error) {
      if ((error as { cause?: { code?: string } }).cause?.code !== "23505")
        throw error;
    }
  }
  throw new RoomError("建房失败，请重试");
}

function owner(roster: MemberRow[], who: Identity) {
  const actor = roster.find((p) => p.id === who.memberId);
  if (!actor?.online || actor.connectionVersion !== who.connectionVersion)
    throw new RoomError("此连接已失效");
  return actor;
}
async function remove(
  tx: Tx,
  room: RoomRow,
  roster: MemberRow[],
  ids: string[],
) {
  await tx
    .delete(members)
    .where(and(eq(members.roomId, room.id), inArray(members.id, ids)));
  const left = roster.filter((p) => !ids.includes(p.id));
  if (!left.length)
    await tx
      .update(rooms)
      .set({ status: "closed" })
      .where(eq(rooms.id, room.id));
  else if (
    ids.includes(room.hostId) ||
    (room.narratorId && ids.includes(room.narratorId))
  )
    await tx
      .update(rooms)
      .set({
        hostId: ids.includes(room.hostId)
          ? (left.find((p) => p.online) ?? left[0]).id
          : room.hostId,
        narratorId:
          room.narratorId && ids.includes(room.narratorId)
            ? null
            : room.narratorId,
      })
      .where(eq(rooms.id, room.id));
}

export async function joinRoom(
  db: Database,
  c: Extract<Command, { type: "join" | "invite" }>,
  prior?: Identity,
) {
  return db.transaction(async (tx) => {
    const [target] = await tx
      .select({ id: rooms.id })
      .from(rooms)
      .where(
        and(
          ne(rooms.status, "closed"),
          c.type === "join"
            ? eq(rooms.code, c.code)
            : eq(rooms.inviteId, c.inviteId),
        ),
      );
    if (!target)
      throw new RoomError(
        c.type === "invite"
          ? "房间已关闭或邀请已失效"
          : "房间不存在，请检查房间码",
      );
    if (prior?.roomId === target.id) throw new RoomError("你已在此房间");
    // Acquire both rooms in a stable order. A failed switch never releases the old seat.
    const locked = new Map<string, RoomRow>();
    for (const id of (prior ? [prior.roomId, target.id] : [target.id]).sort())
      locked.set(id, await lockRoom(tx, id));
    const room = locked.get(target.id)!;
    if (room.status !== "lobby") throw new RoomError("房间已关闭或游戏已开始");
    if (room.locked) throw new RoomError("房主已锁定房间");
    const roster = await getRoster(tx, room);
    if (roster.length >= room.config.size) throw new RoomError("房间已满");
    let seat = 1;
    while (roster.some((p) => p.seat === seat)) seat++;
    let name = c.name,
      suffix = seat;
    while (roster.some((p) => p.name === name)) {
      if (c.type === "join") throw new RoomError("昵称已被使用");
      name = "玩家" + suffix++;
    }
    if (prior) {
      const old = locked.get(prior.roomId)!;
      if (old.status !== "lobby") throw new RoomError("对局中无法切换房间");
      const previous = await getRoster(tx, old);
      owner(previous, prior);
      await remove(tx, old, previous, [prior.memberId]);
    }
    const memberId = randomUUID(),
      token = randomUUID();
    await tx.insert(members).values({
      roomId: room.id,
      id: memberId,
      name,
      avatar: c.avatar,
      seat,
      online: true,
      sessionDigest: sessionDigest(token),
    });
    return {
      memberId,
      token,
      inviteId: room.inviteId,
      roomId: room.id,
      connectionVersion: 0,
    };
  });
}

export async function editRoom(db: Database, who: Identity, c: Command) {
  return db.transaction(async (tx) => {
    const room = await lockRoom(tx, who.roomId);
    if (!room) throw new RoomError("房间已关闭");
    if (c.type === "narrator") {
      if (
        room.mode !== "local" ||
        (room.status === "lobby"
          ? c.matchId !== undefined
          : room.status !== "playing" || room.activeMatchId !== c.matchId)
      )
        throw new RoomError("当前无法切换播报设备");
      const roster = await getRoster(tx, room);
      const actor = owner(roster, who);
      if (room.hostId !== actor.id) throw new RoomError("仅房主可操作");
      // Reject before looking up the target's online status during private phases.
      if (room.activeMatchId && c.id !== actor.id) {
        const [game] = await tx
          .select({ phase: sql<string>`${matches.snapshot}->>'phase'` })
          .from(matches)
          .where(eq(matches.id, room.activeMatchId));
        if (!game || ["deal", "night", "witch"].includes(game.phase))
          throw new RoomError("看牌和夜间只能切回房主设备");
      }
      if (!roster.some((p) => p.id === c.id && p.online))
        throw new RoomError("请选择在线玩家");
      await tx
        .update(rooms)
        .set({ narratorId: c.id === room.hostId ? null : c.id })
        .where(eq(rooms.id, room.id));
      return;
    }
    if (room.status !== "lobby") throw new RoomError("对局中无法修改准备房");
    const roster = await getRoster(tx, room);
    const actor = owner(roster, who);
    if (c.type === "leave") return remove(tx, room, roster, [actor.id]);
    if (c.type === "rename") {
      if (roster.some((p) => p.id !== actor.id && p.name === c.name))
        throw new RoomError("昵称已被使用");
      await tx
        .update(members)
        .set({ name: c.name, avatar: c.avatar })
        .where(eq(members.id, actor.id));
      return;
    }
    if (c.type === "seat") {
      if (!room.allowSeats) throw new RoomError("房主已禁止换座");
      if (c.seat > room.config.size || roster.some((p) => p.seat === c.seat))
        throw new RoomError("该座位不可用");
      await tx
        .update(members)
        .set({ seat: c.seat, readyVersion: null })
        .where(eq(members.id, actor.id));
      return;
    }
    if (actor.id !== room.hostId) throw new RoomError("仅房主可操作");
    if (c.type === "settings") {
      const mode = c.mode ?? room.mode;
      await tx
        .update(rooms)
        .set({
          mode,
          narratorId: mode === "online" ? null : room.narratorId,
          configVersion: room.configVersion + Number(mode !== room.mode),
          locked: c.locked ?? room.locked,
          allowSeats: c.allowSeats ?? room.allowSeats,
        })
        .where(eq(rooms.id, room.id));
    } else if (c.type === "close") {
      await remove(
        tx,
        room,
        roster,
        roster.map((p) => p.id),
      );
    } else if (c.type === "transfer" || c.type === "kick") {
      const target = roster.find((p) => p.id === c.id && p.id !== actor.id);
      if (!target) throw new RoomError("玩家不可用");
      if (c.type === "kick") return remove(tx, room, roster, [target.id]);
      if (!target.online) throw new RoomError("玩家已离线");
      await tx
        .update(rooms)
        .set({ hostId: target.id })
        .where(eq(rooms.id, room.id));
    } else throw new RoomError("此操作不可用");
  });
}

export function publicLobby(room: RoomRow, roster: MemberRow[]): Room {
  return {
    code: room.code,
    gameId: room.gameId,
    inviteId: room.inviteId,
    phase: "lobby",
    capacity: room.config.size,
    board: boardFromSnapshot(room.config),
    configVersion: room.configVersion,
    locked: room.locked,
    allowSeats: room.allowSeats,
    hostId: room.hostId,
    mode: room.mode,
    narratorId:
      room.mode === "local" ? (room.narratorId ?? room.hostId) : undefined,
    members: roster.map((p) => ({
      id: p.id,
      name: p.name,
      seat: p.seat,
      online: p.online,
      ready: p.readyVersion === room.configVersion,
    })),
  };
}

// Only a preparation room may lose seats. At results transfer the host so
// another online player can request the next game, keeping the replay roster.
export async function sweepLobbies(
  db: Database,
  before: Date,
  notify: (id: string) => void,
) {
  const stale = await db
    .selectDistinct({ id: rooms.id })
    .from(rooms)
    .innerJoin(members, eq(rooms.id, members.roomId))
    .where(
      and(
        inArray(rooms.status, ["lobby", "result"]),
        eq(members.online, false),
        lte(members.offlineAt, before),
      ),
    );
  for (const { id } of stale) {
    const changed = await db.transaction(async (tx) => {
      const room = await lockRoom(tx, id);
      if (!room || room.status === "playing" || room.status === "closed")
        return false;
      const roster = await getRoster(tx, room);
      const ids = roster
        .filter((p) => !p.online && p.offlineAt && p.offlineAt <= before)
        .map((p) => p.id);
      if (!ids.length) return false;
      if (room.status === "lobby") await remove(tx, room, roster, ids);
      else {
        const next = roster.find((p) => p.online);
        if (!next || !ids.includes(room.hostId)) return false;
        await tx.update(rooms).set({ hostId: next.id }).where(eq(rooms.id, id));
      }
      return true;
    });
    if (changed) notify(id);
  }
}
