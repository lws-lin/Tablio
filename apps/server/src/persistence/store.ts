import { and, eq, lte, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { MatchView } from "@tablio/contracts";
import { actionEnvelope } from "@tablio/contracts/werewolf";
import {
  actionDigest,
  applyAction,
  boardFromSnapshot,
  narrationEnded,
  viewFor,
} from "@tablio/werewolf/engine";
import {
  rooms,
  matches,
  matchPlayers,
  matchEvents,
  members,
  receipts,
  type MemberRow,
  type GameRow,
} from "./schema";
import type { Database, Tx } from "./database";
import {
  rotateCode,
  sessionDigest,
  type CredentialCommand,
} from "./credentials";
import {
  applyDue,
  setPaused,
  rejectPoll,
  POLL_MS,
  compatible,
  elect,
  EMPTY_MS,
  rebase,
  syncSpeaker,
  RETENTION_MS,
  wakeup,
  type Frame,
  type Clock,
  type Wakeup,
} from "./clocks";
import {
  fail,
  ok,
  getRoster,
  lobbyCommand,
  lockRoom,
  type LobbyCommand,
  type Commit,
  type Reply,
} from "./lobby";

type PlayerCommand = { connectionVersion: number } & (
  | { type: "act"; memberId: string; raw: unknown }
  | { type: "narrated"; memberId: string; matchId: string; phaseId: number }
  | { type: "abort"; memberId: string; matchId: string }
  | {
      type: "ballot";
      memberId: string;
      matchId: string;
      pollId: string;
      agree: boolean;
    }
  | { type: "pause"; memberId: string; matchId: string; paused: boolean }
);
type SystemCommand =
  | { type: "restore"; matchId: string }
  | { type: "tick"; key: Wakeup }
  | { type: "presence"; memberId: string; online: true; token: string }
  | {
      type: "presence";
      memberId: string;
      online: false;
      connectionVersion: number;
    };
export type Command =
  | PlayerCommand
  | SystemCommand
  | CredentialCommand
  | {
      type: "lobby";
      memberId: string;
      connectionVersion: number;
      cmd: LobbyCommand;
    };

// The row in action_receipts is itself the successful acknowledgement.
// Neither the original command nor its private data belong in this table.
async function act(
  tx: Tx,
  f: Frame,
  member: MemberRow,
  raw: unknown,
  clock: Clock,
  now: number,
): Promise<{ reply: Reply; applied?: true }> {
  const { game } = f;
  const parsed = actionEnvelope.safeParse(raw);
  if (!parsed.success) return { reply: fail("INVALID_ACTION") };
  const cmd = parsed.data;
  if (cmd.matchId !== game.id) return { reply: fail("STALE_MATCH") };
  const { actionId, matchId } = cmd;
  const digest = actionDigest(cmd);
  const [prior] = await tx
    .select({ digest: receipts.digest })
    .from(receipts)
    .where(
      and(
        eq(receipts.matchId, game.id),
        eq(receipts.memberId, member.id),
        eq(receipts.actionId, actionId),
      ),
    );
  const reply: Reply = { ok: true, actionId };
  if (prior)
    return { reply: prior.digest === digest ? reply : fail("CONFLICT") };
  if (game.endedAt || game.snapshot.outcome) return { reply: fail("FINISHED") };
  if (game.pausedMs !== null) return { reply: fail("PAUSED") };
  const result = applyAction(game.snapshot, member.id, cmd, {
    now,
    randomBelow: clock.randomBelow,
  });
  if (!result.ok) return { reply: fail(result.code) };
  await tx
    .insert(receipts)
    .values({ matchId, memberId: member.id, actionId, digest });
  game.snapshot = result.state;
  // SQL owns the receipt history. Keep snapshots bounded when players edit drafts.
  game.snapshot.receipts = {};
  return { reply, applied: true };
}

async function presence(
  tx: Tx,
  member: MemberRow,
  cmd: Extract<SystemCommand, { type: "presence" }>,
  clock: Clock,
): Promise<Reply> {
  if (!cmd.online && member.connectionVersion !== cmd.connectionVersion)
    return fail("STALE_CONNECTION");
  if (
    cmd.online &&
    (member.online ||
      !member.sessionDigest ||
      member.sessionDigest !== sessionDigest(cmd.token))
  )
    return fail("INVALID_SESSION");
  member.online = cmd.online;
  member.connectionVersion++;
  await tx
    .update(members)
    .set({
      online: cmd.online,
      connectionVersion: member.connectionVersion,
      offlineAt: cmd.online ? null : clock.wall(),
      ...(!cmd.online ? { readyVersion: null } : {}),
    })
    .where(eq(members.id, member.id));
  return { ok: true, connectionVersion: member.connectionVersion };
}

async function persist(
  tx: Tx,
  f: Frame,
  historyLength: number,
  clock: Clock,
  now: number,
) {
  const { room, game } = f;
  const { snapshot } = game;
  game.checkpoint = now;
  game.revision++;
  game.generation++;
  syncSpeaker(f, now);
  game.phaseId = snapshot.phaseId;
  if (snapshot.outcome) {
    room.status = "result";
    game.outcome = snapshot.outcome;
    game.endedAt = clock.wall();
    game.expiresAt = new Date(game.endedAt.getTime() + RETENTION_MS);
    game.hostDeadline = null;
    game.emptyDeadline = null;
    await tx
      .update(matchPlayers)
      .set({ recoveryDigest: null })
      .where(eq(matchPlayers.matchId, game.id));
  }
  await tx
    .update(rooms)
    .set({ hostId: room.hostId, status: room.status })
    .where(eq(rooms.id, room.id));
  await tx
    .update(matches)
    .set({
      revision: game.revision,
      generation: game.generation,
      phaseId: game.phaseId,
      snapshot,
      checkpoint: game.checkpoint,
      pausedMs: game.pausedMs,
      abortPoll: game.abortPoll,
      cooldownUntil: game.cooldownUntil,
      speakerDeadline: game.speakerDeadline,
      pausedSpeakerMs: game.pausedSpeakerMs,
      hostDeadline: game.hostDeadline,
      emptyDeadline: game.emptyDeadline,
      outcome: game.outcome,
      endedAt: game.endedAt,
      expiresAt: game.expiresAt,
    })
    .where(eq(matches.id, game.id));
  const events = snapshot.history.slice(historyLength);
  if (events.length)
    await tx.insert(matchEvents).values(
      events.map((event, i) => ({
        matchId: game.id,
        seq: historyLength + i + 2,
        event,
      })),
    );
}

async function abortRoom(tx: Tx, f: Frame) {
  // An abandoned game has no result and must never be available for replay.
  await tx
    .update(rooms)
    .set({ status: "closed", activeMatchId: null })
    .where(eq(rooms.id, f.room.id));
  await tx.delete(matches).where(eq(matches.id, f.game.id));
  await tx.delete(members).where(eq(members.roomId, f.room.id));
}

function pause(
  f: Frame,
  cmd: Extract<PlayerCommand, { type: "pause" }>,
  now: number,
): Reply {
  const { game, room } = f;
  if (game.id !== cmd.matchId) return fail("STALE_MATCH");
  if (room.hostId !== cmd.memberId) return fail("FORBIDDEN");
  if (game.snapshot.outcome) return fail("FINISHED");
  if (game.abortPoll) return fail("POLL_ACTIVE");
  setPaused(game, cmd.paused, now);
  return ok;
}

function poll(
  f: Frame,
  seat: number,
  cmd: Extract<PlayerCommand, { type: "abort" | "ballot" }>,
  now: number,
): Reply | "close" {
  const { game, room } = f;
  if (game.id !== cmd.matchId || game.snapshot.outcome)
    return fail("STALE_MATCH");
  const current = game.abortPoll;
  if (cmd.type === "abort") {
    if (room.hostId !== cmd.memberId) return fail("FORBIDDEN");
    if (current) return fail("POLL_ACTIVE");
    if (game.cooldownUntil !== null && now < game.cooldownUntil)
      return fail("COOLDOWN");
    game.abortPoll = {
      id: randomUUID(),
      deadline: now + POLL_MS,
      wasPaused: game.pausedMs !== null,
      electorate: game.snapshot.players
        .filter((p) => p.alive)
        .map((p) => p.seat),
      votes: {},
    };
    game.cooldownUntil = null;
    setPaused(game, true, now);
    return ok;
  }
  if (!current || current.id !== cmd.pollId) return fail("STALE_POLL");
  if (!current.electorate.includes(seat)) return fail("FORBIDDEN");
  if (Object.hasOwn(current.votes, seat))
    return current.votes[seat] === cmd.agree ? ok : fail("ALREADY_VOTED");
  current.votes[seat] = cmd.agree;
  const votes = Object.values(current.votes);
  if (votes.filter(Boolean).length > current.electorate.length / 2)
    return "close";
  if (votes.length === current.electorate.length) rejectPoll(game, now);
  return ok;
}

// This transaction returns a new schedule only when durable state changed.
// A failed write rejects the whole command and leaves the previous timer intact.
export async function execute(
  db: Database,
  roomId: string,
  cmd: Command,
  clock: Clock,
  now: number,
): Promise<Commit> {
  return db.transaction(async (tx): Promise<Commit> => {
    const room = await lockRoom(tx, roomId);
    if (!room || room.status === "closed")
      return { reply: fail("ROOM_CLOSED") };
    if (cmd.type === "lobby")
      return lobbyCommand(
        tx,
        room,
        cmd.memberId,
        cmd.connectionVersion,
        cmd.cmd,
        clock,
        now,
      );
    if (!room.activeMatchId) {
      if (cmd.type !== "presence") return { reply: fail("STALE_MATCH") };
      const p = (await getRoster(tx, room)).find((p) => p.id === cmd.memberId);
      return {
        reply: p ? await presence(tx, p, cmd, clock) : fail("FORBIDDEN"),
      };
    }
    const [game] = await tx
      .select()
      .from(matches)
      .where(
        and(eq(matches.id, room.activeMatchId), eq(matches.roomId, roomId)),
      )
      .for("update");
    if (cmd.type === "restore") {
      if (room.activeMatchId !== cmd.matchId || room.status !== "playing")
        return { reply: fail("STALE_MATCH") };
      // No socket from the previous process survives, including in frozen rooms.
      await tx
        .update(members)
        .set({
          online: false,
          offlineAt: sql`coalesce(${members.offlineAt},now())`,
          connectionVersion: sql`${members.connectionVersion}+1`,
        })
        .where(eq(members.roomId, roomId));
    }
    if (!game || !compatible(game))
      return { reply: fail("INCOMPATIBLE_SNAPSHOT") };
    // Existing snapshots keep their current turn and adopt the room mode at next nightfall.
    game.snapshot.mode ??= room.mode;
    game.snapshot.board = boardFromSnapshot(game.snapshot.board);
    const roster = await getRoster(tx, room);
    const f = { room, game, roster };
    const historyLength = game.snapshot.history.length;
    if (cmd.type === "restore") {
      rebase(game, now);
      await persist(tx, f, historyLength, clock, now);
      return { reply: ok, timer: wakeup(game) };
    }

    if (cmd.type === "tick") {
      const current = wakeup(game);
      const k = cmd.key;
      if (
        !current ||
        k.roomId !== roomId ||
        k.matchId !== game.id ||
        k.phaseId !== current.phaseId ||
        k.revision !== current.revision ||
        k.generation !== current.generation ||
        k.kind !== current.kind ||
        k.due !== current.due
      )
        // The connection may have dropped after COMMIT but before its reply.
        // Recover the actual schedule without applying the old task again.
        return { reply: fail("STALE_TIMER"), timer: current };
      if (now < k.due) return { reply: fail("NOT_DUE") };
    }
    const due = game.endedAt ? "idle" : applyDue(f, now, clock);
    if (due === "abort") {
      await abortRoom(tx, f);
      return {
        reply: cmd.type === "tick" ? ok : fail("ROOM_CLOSED"),
        timer: null,
      };
    }

    let changed = due === "changed";
    let reply: Reply = ok;
    if (cmd.type === "claim" || cmd.type === "regenerate") {
      const rotated =
        room.status === "playing" &&
        !game.snapshot.outcome &&
        game.id === cmd.matchId
          ? await rotateCode(tx, cmd, roster)
          : null;
      if (!rotated) reply = fail("INVALID_RECOVERY");
      else {
        reply = { ok: true, matchId: game.id, ...rotated };
        if (cmd.type === "claim") {
          game.emptyDeadline = null;
          elect(f, now);
          changed = true;
        }
      }
    } else if (cmd.type !== "tick") {
      const member = roster.find((p) => p.id === cmd.memberId);
      if (!member) reply = fail("FORBIDDEN");
      else if (cmd.type === "presence") {
        reply = await presence(tx, member, cmd, clock);
        if (reply.ok && !game.endedAt) {
          if (cmd.online && !game.snapshot.outcome) {
            const [player] = await tx
              .select({ version: matchPlayers.credentialVersion })
              .from(matchPlayers)
              .where(
                and(
                  eq(matchPlayers.matchId, game.id),
                  eq(matchPlayers.memberId, member.id),
                ),
              );
            reply.recoveryVersion = player?.version;
          }
          game.emptyDeadline = roster.some((p) => p.online)
            ? null
            : (game.emptyDeadline ?? now + EMPTY_MS);
          elect(f, now);
          changed = true;
        }
      } else if (!member.online) reply = fail("FORBIDDEN");
      else if (member.connectionVersion !== cmd.connectionVersion)
        reply = fail("STALE_CONNECTION");
      else if (cmd.type === "narrated") {
        if (
          room.mode !== "local" ||
          member.id !== (room.narratorId ?? room.hostId)
        )
          reply = fail("FORBIDDEN");
        else if (cmd.matchId !== game.id) reply = fail("STALE_MATCH");
        else if (cmd.phaseId !== game.snapshot.phaseId)
          reply = fail("STALE_PHASE");
        else if (game.pausedMs !== null) reply = fail("PAUSED");
        else if (narrationEnded(game.snapshot, now)) changed = true;
      } else if (cmd.type === "abort" || cmd.type === "ballot") {
        const result = poll(f, member.seat, cmd, now);
        if (result === "close") {
          await abortRoom(tx, f);
          return { reply: ok, timer: null };
        }
        reply = result;
        changed ||= reply.ok;
      } else if (cmd.type === "pause") {
        const previous = game.pausedMs;
        reply = pause(f, cmd, now);
        changed ||= previous !== game.pausedMs;
      } else {
        const result = await act(tx, f, member, cmd.raw, clock, now);
        reply = result.reply;
        changed ||= !!result.applied;
      }
    }
    if (!changed) return { reply };
    await persist(tx, f, historyLength, clock, now);
    return { reply, timer: wakeup(game) };
  });
}

// The engine's allowlist is the only player projection. No raw events, receipts,
// other members' credentials or internal timer generations are returned.
export async function readView(
  db: Database,
  matchId: string,
  memberId: string,
  connectionVersion: number,
  clock: Clock,
) {
  const [row] = await db
    .select({ game: matches, hostId: rooms.hostId })
    .from(matches)
    .innerJoin(matchPlayers, eq(matches.id, matchPlayers.matchId))
    .innerJoin(rooms, eq(matches.roomId, rooms.id))
    .innerJoin(
      members,
      and(
        eq(members.roomId, rooms.id),
        eq(members.id, matchPlayers.memberId),
        eq(members.online, true),
        eq(members.connectionVersion, connectionVersion),
      ),
    )
    .where(and(eq(matches.id, matchId), eq(matchPlayers.memberId, memberId)));
  if (
    !row ||
    !compatible(row.game) ||
    (row.game.expiresAt && row.game.expiresAt <= clock.wall())
  )
    return null;
  return projectView(row.game, row.hostId, memberId, clock);
}

export function projectView(
  game: GameRow,
  hostId: string,
  memberId: string,
  clock: Clock,
): MatchView | null {
  const view = viewFor(game.snapshot, memberId);
  if (!view) return null;
  const paused = game.pausedMs !== null;
  if (view.deadlineAt !== null && game.speakerDeadline !== null)
    view.deadlineAt = Math.min(view.deadlineAt, game.speakerDeadline);
  const p = game.abortPoll;
  const seat = view.self.seat;
  return {
    ...view,
    ...(paused ? { actions: [] } : {}),
    paused,
    remainingMs:
      game.pausedMs !== null && game.pausedSpeakerMs !== null
        ? Math.min(game.pausedMs, game.pausedSpeakerMs)
        : game.pausedMs,
    serverNow: clock.now(),
    hostId: game.endedAt ? null : hostId,
    ...(p
      ? {
          poll: {
            id: p.id,
            deadline: p.deadline,
            required: Math.floor(p.electorate.length / 2) + 1,
            yes: Object.values(p.votes).filter(Boolean).length,
            canVote: p.electorate.includes(seat),
            vote: p.votes[seat],
          },
        }
      : {}),
    ...(game.cooldownUntil !== null && memberId === hostId
      ? { cooldownUntil: game.cooldownUntil }
      : {}),
  };
}

// One guarded update per batch. Delayed checkpoints cannot rewind the clock
// or overwrite a newer action, a different phase, a pause or a recovered match.
export async function checkpoint(db: Database, keys: Wakeup[], now: number) {
  if (!keys.length) return;
  const values = keys.map(
    (k) =>
      sql`(${k.matchId}::uuid,${k.revision}::integer,${k.generation}::integer)`,
  );
  await db.execute(sql`
    update matches as m set checkpoint_ms=greatest(m.checkpoint_ms,${now}::bigint)
    from (values ${sql.join(values, sql`,`)}) as t(id,rev,gen)
    where m.match_id=t.id and m.revision=t.rev and m.timer_generation=t.gen and m.ended_at is null`);
}

export async function cleanExpired(db: Database, now: Date) {
  const expired = await db
    .select({ id: matches.id, roomId: matches.roomId })
    .from(matches)
    .where(lte(matches.expiresAt, now));
  for (const item of expired) {
    await db.transaction(async (tx) => {
      const room = await lockRoom(tx, item.roomId);
      if (room?.status === "result" && room.activeMatchId === item.id) {
        await tx
          .update(rooms)
          .set({ status: "closed", activeMatchId: null })
          .where(eq(rooms.id, item.roomId));
        await tx.delete(members).where(eq(members.roomId, item.roomId));
      }
      await tx
        .delete(matches)
        .where(and(eq(matches.id, item.id), lte(matches.expiresAt, now)));
    });
  }
}
