import { and, eq, sql } from "drizzle-orm";
import type { Room, PersonalCode } from "@tablio/contracts";
import {
  dealCredentials,
  sessionDigest,
  type Credentials,
} from "./credentials";
import { validateBoard } from "@tablio/werewolf";
import {
  boardFromSnapshot,
  createMatch,
  versions,
} from "@tablio/werewolf/engine";
import type { Database, Tx } from "./database";
import { rooms, members, matches, matchEvents, type RoomRow } from "./schema";
import { wakeup, type Clock } from "./clocks";

export async function lockRoom(tx: Tx, roomId: string) {
  const [room] = await tx
    .select()
    .from(rooms)
    .where(eq(rooms.id, roomId))
    .for("update");
  return room;
}
export function getRoster(tx: Tx, room: RoomRow) {
  return tx
    .select()
    .from(members)
    .where(eq(members.roomId, room.id))
    .orderBy(members.seat);
}

// Trusted handoff from the room service. Never accept a roster from a client.
export async function saveLobby(
  db: Database,
  room: Room,
  config: unknown,
  sessions?: ReadonlyMap<string, string>,
) {
  const board = validateBoard(config);
  if (
    !board.ok ||
    room.gameId !== "werewolf" ||
    room.phase !== "lobby" ||
    !/^\d{6}$/.test(room.code) ||
    board.board.size !== room.capacity ||
    room.members.some((p) => p.seat > room.capacity) ||
    !room.members.some((p) => p.id === room.hostId)
  )
    throw Error("无效的准备房");
  return db.transaction(async (tx) => {
    const [saved] = await tx
      .insert(rooms)
      .values({
        gameId: room.gameId,
        code: room.code,
        inviteId: room.inviteId,
        hostId: room.hostId,
        mode: room.mode,
        narratorId: room.narratorId,
        locked: room.locked,
        allowSeats: room.allowSeats,
        config: board.board,
      })
      .returning();
    await tx.insert(members).values(
      room.members.map((p) => ({
        id: p.id,
        roomId: saved.id,
        name: p.name,
        avatar: p.avatar,
        seat: p.seat,
        online: p.online,
        sessionDigest: sessions?.get(p.id)
          ? sessionDigest(sessions.get(p.id)!)
          : null,
        readyVersion: p.ready ? saved.configVersion : null,
      })),
    );
    return saved.id;
  });
}

export type LobbyCommand =
  | { type: "start"; version: number; nextTokens?: ReadonlyMap<string, string> }
  | { type: "configure"; version: number; board: unknown }
  | { type: "ready"; version: number; ready: boolean }
  | { type: "rematch"; matchId: string };
export type Reply =
  | {
      ok: true;
      matchId?: string;
      roomId?: string;
      actionId?: string;
      version?: number;
      connectionVersion?: number;
      personal?: PersonalCode;
      token?: string;
      recoveryVersion?: number;
    }
  | { ok: false; code: string };
export const fail = (code: string): Reply => ({ ok: false, code });
export const ok: Reply = { ok: true };
export type Commit = {
  reply: Reply;
  timer?: ReturnType<typeof wakeup>;
  deliveries?: Credentials[];
};

export async function lobbyCommand(
  tx: Tx,
  room: RoomRow,
  actor: string,
  connectionVersion: number,
  cmd: LobbyCommand,
  clock: Clock,
  now: number,
): Promise<Commit> {
  const roster = await getRoster(tx, room);
  const member = roster.find((p) => p.id === actor);
  if (!member?.online || (cmd.type !== "ready" && room.hostId !== actor))
    return { reply: fail("FORBIDDEN") };
  if (member.connectionVersion !== connectionVersion)
    return { reply: fail("STALE_CONNECTION") };
  if (cmd.type === "rematch") {
    if (room.status !== "result" || cmd.matchId !== room.activeMatchId)
      return { reply: fail("STALE_MATCH") };
    await tx
      .update(rooms)
      .set({
        activeMatchId: null,
        status: "lobby",
        configVersion: sql`${rooms.configVersion}+1`,
      })
      .where(eq(rooms.id, room.id));
    await tx
      .update(members)
      .set({ readyVersion: null })
      .where(eq(members.roomId, room.id));
    return {
      reply: { ok: true, version: room.configVersion + 1 },
      timer: null,
    };
  }
  if (room.status !== "lobby" || room.activeMatchId)
    return { reply: fail("ALREADY_STARTED") };
  if (cmd.version !== room.configVersion)
    return { reply: fail("STALE_CONFIG") };
  if (cmd.type === "configure") {
    const parsed = validateBoard(cmd.board);
    if (!parsed.ok) return { reply: fail(parsed.code) };
    if (roster.some((p) => p.seat > parsed.board.size))
      return { reply: fail("OCCUPIED_SEAT") };
    await tx
      .update(rooms)
      .set({ config: parsed.board, configVersion: cmd.version + 1 })
      .where(eq(rooms.id, room.id));
    await tx
      .update(members)
      .set({ readyVersion: null })
      .where(eq(members.roomId, room.id));
    return { reply: { ok: true, version: cmd.version + 1 } };
  }
  if (cmd.type === "ready") {
    await tx
      .update(members)
      .set({ readyVersion: cmd.ready ? cmd.version : null })
      .where(and(eq(members.id, actor), eq(members.roomId, room.id)));
    return { reply: ok };
  }
  if (
    roster.length !== room.config.size ||
    !roster.every((p) => p.online && p.readyVersion === cmd.version)
  )
    return { reply: fail("NOT_READY") };
  const players = roster.map(({ id: memberId, seat, name }) => ({
    memberId,
    seat,
    name,
  }));
  const start = createMatch(
    { board: boardFromSnapshot(room.config), players, mode: room.mode },
    { now, randomBelow: clock.randomBelow, newMatchId: clock.newMatchId },
  );
  if (!start.ok) return { reply: fail(start.code) };
  const { matchId, phaseId } = start.state;
  const [game] = await tx
    .insert(matches)
    .values({
      id: matchId,
      roomId: room.id,
      ...versions,
      phaseId,
      snapshot: start.state,
      checkpoint: now,
    })
    .returning();
  const deliveries = await dealCredentials(tx, matchId, roster, cmd.nextTokens);
  await tx
    .insert(matchEvents)
    .values({ matchId, seq: 1, event: start.events[0] });
  await tx
    .update(rooms)
    .set({ status: "playing", activeMatchId: matchId })
    .where(eq(rooms.id, room.id));
  return { reply: { ok: true, matchId }, timer: wakeup(game), deliveries };
}
